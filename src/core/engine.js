// The whole chain for one frame: people on the floor -> who is lit by which head -> where the beam goes
// -> pan and tilt within what the fixture can do -> dimmer and colour.
import { Allocator } from './allocator.js';
import { buildHeads } from './fixture.js';
import { aimAngles, beamDirection, clamp } from './geometry.js';

function hsv(h, s, v) {
  const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6), p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
}
export function personColour(id) { return hsv((id * 0.61803398875) % 1, 0.55, 1); }

export class Engine {
  constructor(venue) {
    this.venue = venue;
    this.fx = venue.fixture;
    this.heads = buildHeads(venue);
    this.allocator = new Allocator(this.heads, venue.zone, venue.allocation);
    this.time = 0;
    const fx = this.fx;
    this.state = this.heads.map((h, i) => {
      const aim = [h.pos[0], h.pos[1], 0];
      const a = aimAngles(h.pos, aim, fx, { pan: fx.panZero, tilt: fx.tiltZero });
      return { id: h.id, pos: h.pos, target: null, mode: 'ambient', aim, pan: a.pan, tilt: a.tilt, dir: beamDirection(a.pan, a.tilt, fx), dimmer: 0, rgb: [1, 0.85, 0.6] };
    });
    this.persons = [];
  }

  /** One step. people: [{ id, x, y, vx?, vy? }]. Returns the state of every head. */
  step(dt, people) {
    const { venue, fx } = this, al = venue.allocation, zone = venue.zone;
    this.time += dt; const t = this.time;
    const lead = al.lead || 0;
    const pts = people.map(p => ({ id: p.id, x: p.x + (p.vx || 0) * lead, y: p.y + (p.vy || 0) * lead }));
    const res = this.allocator.update(pts, t);
    const byId = new Map(pts.map(p => [p.id, p]));

    // heads that share a person stand in a small crown around that person's aim point
    const groups = new Map();
    res.forEach((r, i) => { if (r.personId !== null) { if (!groups.has(r.personId)) groups.set(r.personId, []); groups.get(r.personId).push(i); } });

    const kAim = 1 - Math.exp(-dt / venue.motion.aimTau);
    this.state.forEach((s, i) => {
      const h = this.heads[i], r = res[i];
      let goal, dimGoal, colGoal;
      if (r.personId !== null) {
        const p = byId.get(r.personId), g = groups.get(r.personId), n = g.length, k = g.indexOf(i);
        const a = 2 * Math.PI * k / n + r.personId * 1.3, rad = n > 1 ? al.convergeSpread : 0;
        goal = [p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad, zone.aimHeight];
        dimGoal = 1; colGoal = personColour(r.personId);
      } else {                                                 // ambient: a slow sweep around the spot under the head
        const ph = i * 1.7;
        goal = [h.pos[0] + 1.8 * Math.sin(0.3 * t + ph), h.pos[1] + 1.8 * Math.cos(0.23 * t + ph * 0.6), 0];
        dimGoal = 0.2; colGoal = [1, 0.85, 0.6];
      }
      s.target = r.personId; s.mode = r.mode;
      for (let c = 0; c < 3; c++) s.aim[c] += (goal[c] - s.aim[c]) * kAim;
      const want = aimAngles(h.pos, s.aim, fx, { pan: s.pan, tilt: s.tilt });
      s.pan += clamp(want.pan - s.pan, -fx.panSpeed * dt, fx.panSpeed * dt);
      s.tilt += clamp(want.tilt - s.tilt, -fx.tiltSpeed * dt, fx.tiltSpeed * dt);
      s.dir = beamDirection(s.pan, s.tilt, fx);
      const kd = 1 - Math.exp(-dt / (dimGoal > s.dimmer ? 0.12 : 0.5));
      s.dimmer += (dimGoal - s.dimmer) * kd;
      const kc = 1 - Math.exp(-dt / 0.25);
      for (let c = 0; c < 3; c++) s.rgb[c] += (colGoal[c] - s.rgb[c]) * kc;
    });

    // summary per person: how many beams, and whether somebody is alone
    this.persons = pts.map(p => {
      const g = groups.get(p.id) || [];
      return { id: p.id, x: p.x, y: p.y, beams: g.length, locked: g.filter(i => res[i].mode === 'locked').length,
        colour: personColour(p.id) };
    });
    return this.state;
  }
}
