// Which person does each head light?
//
// The rule, per head: look at the people within the radius R around the head (measured on the floor).
//   exactly one person  -> the head locks on that person. Because several heads reach the same person,
//                          a person who is alone gets several beams, but never more than maxPerPerson (default 4):
//                          the nearest heads keep them, the others are free and go dark.
//   two or more people  -> the head shares its attention: the heads that see several people are divided
//                          over those people as evenly as possible, nearest first, so everybody gets light.
//   nobody              -> ambient (or the nearest person, see config.allocation.fallback).
//
// To keep it calm there is hysteresis on the radius (a person only leaves a zone at R * leaveFactor),
// and a head keeps its person for at least minDwell seconds when that is still possible.
import { hungarian } from './hungarian.js';

const BIG = 1e6;

export class Allocator {
  constructor(heads, zone, cfg) {
    this.heads = heads; this.zone = zone; this.cfg = cfg;
    this.members = heads.map(() => new Set());                // ids of people inside each head's radius
    this.prev = heads.map(() => null);                        // target of the last update
    this.since = heads.map(() => 0);                          // since when it has that target
    this.lastServed = new Map();                              // person id -> time somebody last had a beam on them
  }

  /** people: [{ id, x, y }]. Returns one entry per head: { personId, mode: 'locked' | 'spread' | 'nearest' | 'ambient' }. */
  update(people, t) {
    const { heads, zone, cfg } = this, R = zone.radius, Rl = R * zone.leaveFactor;
    const byId = new Map(people.map(p => [p.id, p]));
    for (const p of people) if (!this.lastServed.has(p.id)) this.lastServed.set(p.id, t);
    for (const id of [...this.lastServed.keys()]) if (!byId.has(id)) this.lastServed.delete(id);

    // 1. who is inside which radius, with hysteresis
    const dist = heads.map(h => people.map(p => Math.hypot(p.x - h.pos[0], p.y - h.pos[1])));
    this.members = heads.map((h, i) => {
      const was = this.members[i], now = new Set();
      people.forEach((p, k) => { const d = dist[i][k]; if (d <= R || (was.has(p.id) && d <= Rl)) now.add(p.id); });
      return now;
    });

    const result = heads.map(() => ({ personId: null, mode: 'ambient' }));
    const load = new Map();                                   // heads per person so far
    const add = id => load.set(id, (load.get(id) || 0) + 1);

    // 2. heads with one person in reach lock on that person (at most maxPerPerson per person, the best placed ones);
    //    heads with nobody in reach follow the fallback
    const cap = cfg.maxPerPerson > 0 ? cfg.maxPerPerson : Infinity;
    const idxOf = new Map(people.map((p, k) => [p.id, k]));
    const lockers = new Map();                                // person id -> heads that could lock on them
    const flexible = [];
    heads.forEach((h, i) => {
      const m = this.members[i];
      if (m.size === 1) { const id = [...m][0]; if (!lockers.has(id)) lockers.set(id, []); lockers.get(id).push(i); }
      else if (m.size >= 2) flexible.push(i);
      else if (cfg.fallback === 'nearest' && people.length) {
        let bi = 0; for (let k = 1; k < people.length; k++) if (dist[i][k] < dist[i][bi]) bi = k;
        result[i] = { personId: people[bi].id, mode: 'nearest' }; add(people[bi].id);
      }
    });
    for (const [id, list] of lockers) {
      const k = idxOf.get(id);
      const score = i => dist[i][k] / R - (this.prev[i] === id ? cfg.stickiness * (t - this.since[i] < cfg.minDwell ? 6 : 1) : 0);
      list.sort((a, b) => score(a) - score(b));
      list.slice(0, cap).forEach(i => { result[i] = { personId: id, mode: 'locked' }; add(id); });
    }

    // 3. heads with several people in reach: divide them as evenly as possible (convex load cost, solved exactly)
    if (flexible.length) {
      const idx = new Map(people.map((p, k) => [p.id, k]));
      const reach = new Map();                                // how many flexible heads can reach each person
      for (const i of flexible) for (const id of this.members[i]) reach.set(id, (reach.get(id) || 0) + 1);
      const cols = [];
      for (const [id, c] of reach) for (let j = 0; j < Math.min(c, cap - (load.get(id) || 0)); j++) cols.push({ id, j });
      for (let j = 0; j < flexible.length; j++) cols.push({ id: null, j });   // a head that is not needed: free, dark
      const PARK = 20;
      const cost = flexible.map(i => cols.map(col => {
        if (col.id === null) return PARK;
        if (!this.members[i].has(col.id)) return BIG;
        const d = dist[i][idx.get(col.id)] / R;
        let c = cfg.distanceWeight * d + cfg.loadWeight * ((load.get(col.id) || 0) + col.j);
        if (col.j === 0) c -= cfg.fairness * Math.min(10, t - this.lastServed.get(col.id));
        if (this.prev[i] === col.id) c -= cfg.stickiness * (t - this.since[i] < cfg.minDwell ? 6 : 1);
        return c;
      }));
      const pick = hungarian(cost);
      flexible.forEach((i, r) => { const id = cols[pick[r]].id; if (id !== null) result[i] = { personId: id, mode: 'spread' }; });
    }

    // 4. bookkeeping for stickiness and fairness
    heads.forEach((h, i) => {
      const id = result[i].personId;
      if (id !== this.prev[i]) { this.prev[i] = id; this.since[i] = t; }
      if (id !== null) this.lastServed.set(id, t);
    });
    return result;
  }
}
