// The whole chain for one frame: people on the floor -> who is lit by which head -> where the beam goes
// -> pan and tilt within what the fixture can do -> dimmer and colour.
import { Allocator } from './allocator.js';
import { buildHeads } from './fixture.js';
import { aimAngles, beamDirection, clamp, DEG } from './geometry.js';
import { showFrame, showLayout } from './show.js';

function hsv(h, s, v) {
  const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6), p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
}
// Moves an angle towards a goal with a limited speed and a limited acceleration: starts soft, brakes in time, never overshoots.
function glide(cur, want, v, vmax, amax, dt) {
  const err = want - cur;
  let vt = Math.sign(err) * Math.min(vmax, Math.sqrt(2 * amax * 0.6 * Math.abs(err)), Math.abs(err) / dt);
  v += clamp(vt - v, -amax * dt, amax * dt);
  return [cur + v * dt, v];
}

// Colours of the people: 30 strong colours. The order matters: the first 10 are 36 degrees apart on the colour wheel, the next 10 sit
// in between, the last 10 fill the rest (a little darker). Somebody gets the colour that is used least among the people who are there
// now, so everybody on the floor looks different for as long as possible, and with more than 30 people colours are used twice.
// A person keeps their colour while they are there, and a colour is free again 2 s after its person left.
const PALETTE = [];   // [hue 0..1, saturation, value]
for (const [off, val] of [[0, 1], [12, 1], [24, 0.8]]) for (let k = 0; k < 10; k++) PALETTE.push([((off + 36 * k) % 360) / 360, 0.95, val]);
let hueShift = 0;     // all colours turn round the colour wheel together, so they stay as far apart as before
export function setHueShift(deg) { hueShift = (((deg % 360) + 360) % 360) / 360; }
const book = new Map();                       // person id -> { slot, seen }
let bookClock = 0;
export function personColour(id) {
  let e = book.get(id);
  if (!e) {
    const use = new Array(PALETTE.length).fill(0); for (const v of book.values()) use[v.slot]++;
    let best = 0; for (let k = 1; k < PALETTE.length; k++) if (use[k] < use[best]) best = k;
    e = { slot: best, seen: bookClock }; book.set(id, e);
  }
  const [h, sat, v] = PALETTE[e.slot]; return hsv((h + hueShift) % 1, sat, v);
}
export function releaseColours(activeIds, now) {
  bookClock = now;
  for (const [id, e] of book) { if (activeIds.has(id)) e.seen = now; else if (now - e.seen > 2) book.delete(id); }
}
export const PERSON_COLOURS = PALETTE.length;

export class Engine {
  constructor(venue) {
    this.venue = venue;
    this.fx = venue.fixture;
    this.heads = buildHeads(venue);
    this.allocator = new Allocator(this.heads, venue.zone, venue.allocation);
    this.time = 0; book.clear(); bookClock = 0;
    const fx = this.fx;
    this.state = this.heads.map((h, i) => {
      const aim = [h.pos[0], h.pos[1], 0];
      const idle = venue.idle || {};
      const a = idle.mode === 'dim' ? aimAngles(h.pos, aim, fx, { pan: fx.panZero, tilt: fx.tiltZero }) : { pan: idle.parkPan ?? fx.panZero, tilt: clamp(fx.tiltZero + fx.tiltDir * (idle.parkNadir ?? 120), 0, fx.tiltRange) };
      return { id: h.id, pos: h.pos, target: null, mode: 'parked', aim, pan: a.pan, tilt: a.tilt, dir: beamDirection(a.pan, a.tilt, fx), dimmer: 0, rgb: [1, 0.85, 0.6] };
    });
    this.home = this.state.map(s => ({ pan: s.pan, tilt: s.tilt }));   // where a head goes back to if its numbers ever break
    this.persons = [];
    this.show = { ...(venue.show || {}) };                     // mode, scene, speed: change them while it runs
    this.show.mode = this.show.mode || 'follow'; this.show.speed = this.show.speed || 1;
    this.showTime = 0; this.emptyFor = 0; this.scene = null;
    this.layout = showLayout(this.heads);
  }

  /** True when the heads play the show and not the people. */
  get showing() { return this.show.mode === 'show' || (this.show.mode === 'auto' && this.emptyFor >= (this.show.autoDelay ?? 2)); }

  /** One step. people: [{ id, x, y, vx?, vy? }]. Returns the state of every head. */
  step(dt, people) {
    if (!(dt > 0)) return this.state;                              // no time has passed (two frames with the same clock): nothing to do, and no division by zero
    dt = Math.min(dt, 0.25);
    const { venue, fx } = this, al = venue.allocation, zone = venue.zone;
    this.time += dt; const t = this.time;
    people = people.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    releaseColours(new Set(people.map(q => q.id)), t);
    const lead = al.lead || 0;
    const pts = people.map(p => ({ id: p.id, x: p.x + (p.vx || 0) * lead, y: p.y + (p.vy || 0) * lead }));
    const calm = clamp(venue.motion.calm ?? 0, 0, 1);               // 0: as fast as the fixture can, 1: slow and soft
    this.allocator.cfg = { ...al, minDwell: al.minDwell * (1 + 2 * calm), stickiness: al.stickiness * (1 + 5 * calm) };
    const res = this.allocator.update(pts, t);
    const byId = new Map(pts.map(p => [p.id, p]));

    // heads that share a person stand in a small crown around that person's aim point
    const groups = new Map();
    res.forEach((r, i) => { if (r.personId !== null) { if (!groups.has(r.personId)) groups.set(r.personId, []); groups.get(r.personId).push(i); } });

    this.emptyFor = people.length ? 0 : this.emptyFor + dt;
    const showing = this.showing, idle = venue.idle || { mode: 'dim' };
    let frames = null;
    if (showing) { this.showTime += dt * (this.show.speed || 1); frames = showFrame(this.showTime, this.heads, this.show, this.layout); this.scene = frames[0].scene; } else this.scene = null;
    const kAim = 1 - Math.exp(-dt / (venue.motion.aimTau * (1 + 2.5 * calm)));
    const vFrac = 1 - 0.5 * calm, accel = 2400 - 2160 * calm;
    this.state.forEach((s, i) => {
      const h = this.heads[i], r = res[i], was = s.mode, prevTarget = s.target;
      let goal = null, dimGoal, colGoal, park = false, mode = r.mode;
      if (showing) {
        const f = frames[i]; goal = f.aim; dimGoal = f.dimmer; colGoal = f.rgb; mode = 'show';
      } else if (r.personId !== null) {
        const p = byId.get(r.personId), g = groups.get(r.personId), n = g.length, k = g.indexOf(i);
        const a = 2 * Math.PI * k / n + r.personId * 1.3, rad = n > 1 ? al.convergeSpread : 0;
        goal = [p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad, zone.aimHeight];
        dimGoal = 1; colGoal = personColour(r.personId);
      } else if (idle.mode === 'park') {                       // nobody in reach: light off, head tilted up
        park = true; mode = 'parked'; dimGoal = 0; colGoal = s.rgb;
      } else {                                                 // 'dim': a slow sweep around the spot under the head
        const ph = i * 1.7;
        goal = [h.pos[0] + 1.8 * Math.sin(0.3 * t + ph), h.pos[1] + 1.8 * Math.cos(0.23 * t + ph * 0.6), 0];
        dimGoal = 0.2; colGoal = [1, 0.85, 0.6];
      }
      s.target = showing ? null : r.personId; s.mode = mode;
      let wantPan, wantTilt;
      if (park) {
        s.aim[0] = h.pos[0]; s.aim[1] = h.pos[1]; s.aim[2] = 0;    // so the head wakes up from straight below it
        wantPan = idle.parkPan ?? s.pan; wantTilt = clamp(fx.tiltZero + fx.tiltDir * (idle.parkNadir ?? 120), 0, fx.tiltRange);
        if (s.dimmer > 0.08) wantTilt = s.tilt;                // first dark, then move
      } else {
        for (let c = 0; c < 3; c++) s.aim[c] += (goal[c] - s.aim[c]) * kAim;
        const want = aimAngles(h.pos, s.aim, fx, { pan: s.pan, tilt: s.tilt });
        wantPan = want.pan; wantTilt = want.tilt;
        if (was === 'parked' || (calm > 0 && !showing && r.personId !== null && prevTarget !== null && r.personId !== prevTarget)) s.waking = true;   // out of park, or on to somebody else: the light dips while the head swings
        if (s.waking) {
          const w = beamDirection(wantPan, wantTilt, fx), d = s.dir;
          const err = Math.acos(clamp(w[0] * d[0] + w[1] * d[1] + w[2] * d[2], -1, 1)) / DEG;
          if (err < 8) s.waking = false; else dimGoal *= clamp(1 - (err - 8) / (40 - 20 * calm), 0, 1);
        }
      }
      [s.pan, s.vpan] = glide(s.pan, wantPan, s.vpan || 0, fx.panSpeed * vFrac, accel, dt);
      [s.tilt, s.vtilt] = glide(s.tilt, wantTilt, s.vtilt || 0, fx.tiltSpeed * vFrac, accel * 0.7, dt);
      s.dir = beamDirection(s.pan, s.tilt, fx);
      const kd = 1 - Math.exp(-dt / (dimGoal > s.dimmer ? 0.12 : 0.35));
      s.dimmer += (dimGoal - s.dimmer) * kd;
      if (park && s.dimmer < 0.004) s.dimmer = 0;
      const kc = 1 - Math.exp(-dt / 0.25);
      for (let c = 0; c < 3; c++) s.rgb[c] += (colGoal[c] - s.rgb[c]) * kc;
    });

    // a head whose numbers broke (NaN or infinite) must never stay broken: back to its home pose, dark
    this.state.forEach((s, i) => {
      if ([s.pan, s.tilt, s.dimmer, s.vpan || 0, s.vtilt || 0, ...s.dir, ...s.rgb].every(Number.isFinite)) return;
      const hm = this.home[i]; s.pan = hm.pan; s.tilt = hm.tilt; s.vpan = s.vtilt = 0; s.dir = beamDirection(s.pan, s.tilt, fx); s.dimmer = 0; s.rgb = [1, 0.85, 0.6]; s.mode = 'parked'; s.target = null; s.waking = false;
    });

    // summary per person: how many beams, and whether somebody is alone
    this.persons = pts.map(p => {
      const g = (this.showing ? null : groups.get(p.id)) || [];
      return { id: p.id, x: p.x, y: p.y, beams: g.length, locked: g.filter(i => res[i].mode === 'locked').length,
        colour: personColour(p.id) };
    });
    return this.state;
  }
}
