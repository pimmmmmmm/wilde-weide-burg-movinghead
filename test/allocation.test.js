import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { run, venue } from './helpers.js';

const count = (engine, id) => engine.state.filter(s => s.target === id).length;

test('one person alone gets at most 4 heads, the nearest ones, and they all point at them', () => {
  const e = new Engine(venue());
  run(e, [{ id: 1, x: 0, y: 0 }]);
  const reaching = e.heads.filter(h => Math.hypot(h.pos[0], h.pos[1]) <= e.venue.zone.radius);
  assert.ok(reaching.length >= 8);
  assert.equal(count(e, 1), 4);
  for (const s of e.state) if (s.target === 1) assert.equal(s.mode, 'locked');
  const lit = e.heads.filter((h, i) => e.state[i].target === 1).map(h => Math.hypot(h.pos[0], h.pos[1]));
  const dark = reaching.filter((h, i) => true).map(h => Math.hypot(h.pos[0], h.pos[1])).sort((a, b) => a - b);
  assert.ok(Math.max(...lit) <= dark[5] + 1e-9, 'the four lit heads are among the nearest');
  for (let i = 0; i < e.state.length; i++) if (e.state[i].target !== 1) assert.equal(e.state[i].mode, 'parked');    // the other heads in reach are free: dark
});

test('with the cap switched off a lone person gets every head that reaches them', () => {
  const v = venue(); v.allocation.maxPerPerson = null;
  const e = new Engine(v);
  run(e, [{ id: 1, x: 0, y: 0 }]);
  const reaching = e.heads.filter(h => Math.hypot(h.pos[0], h.pos[1]) <= v.zone.radius).length;
  assert.equal(count(e, 1), reaching);
});

test('nobody ever gets more heads than the cap, however the people stand', () => {
  for (const cap of [1, 2, 4]) {
    const v = venue(); v.allocation.maxPerPerson = cap;
    for (const people of [[{ id: 1, x: 0, y: 0 }], [{ id: 1, x: -1, y: 0 }, { id: 2, x: 1, y: 0.5 }], [{ id: 1, x: 0, y: 0 }, { id: 2, x: 0.5, y: 0.5 }, { id: 3, x: -0.5, y: 1 }]]) {
      const e = new Engine(v); run(e, people, 5);
      for (const p of people) assert.ok(count(e, p.id) <= cap, `cap ${cap}: person ${p.id} has ${count(e, p.id)}`);
      assert.ok(people.every(p => count(e, p.id) >= 1), 'and everybody still has a beam');
    }
  }
});

test('heads out of reach of the only person do not follow them (they park)', () => {
  const e = new Engine(venue());
  run(e, [{ id: 1, x: -8, y: -5 }]);
  const far = e.state.filter(s => s.target === null);
  assert.ok(far.length > 5);
  for (const s of far) assert.equal(s.mode, 'parked');
});

test('two people in the middle share the heads evenly', () => {
  const e = new Engine(venue());
  run(e, [{ id: 1, x: -0.8, y: 0 }, { id: 2, x: 0.8, y: 0 }]);
  const a = count(e, 1), b = count(e, 2);
  assert.equal(a, 4); assert.equal(b, 4);                      // 4 each is the most they can get
  assert.ok(Math.abs(a - b) <= 1, `${a} against ${b}`);
});

test('a lone person far from a group stays lit while the group is shared', () => {
  const e = new Engine(venue());
  const people = [{ id: 1, x: -8, y: 0 }, { id: 2, x: 6, y: 0 }, { id: 3, x: 7, y: 1 }, { id: 4, x: 7.5, y: -1 }];
  run(e, people);
  assert.ok(count(e, 1) >= 3, 'the loner has several beams');
  const g = [2, 3, 4].map(id => count(e, id));
  assert.ok(Math.max(...g) - Math.min(...g) <= 1, g.join(' '));
});

test('everybody is lit when there are fewer people than heads, in a big crowd nobody hogs the heads', () => {
  const e = new Engine(venue());
  const people = []; for (let i = 0; i < 12; i++) people.push({ id: i + 1, x: -4 + (i % 4) * 2.5, y: -3 + Math.floor(i / 4) * 3 });
  run(e, people);
  for (const p of people) assert.ok(count(e, p.id) >= 1, `person ${p.id} has no beam`);
  const counts = people.map(p => count(e, p.id));
  assert.ok(Math.max(...counts) <= 5, counts.join(' '));
});

test('with more people than heads the attention rotates so everybody gets light now and then', () => {
  const e = new Engine(venue());
  const people = []; for (let i = 0; i < 45; i++) people.push({ id: i + 1, x: -8 + (i % 9) * 2, y: -5 + Math.floor(i / 9) * 2.5 });
  const seen = new Set();
  for (let s = 0; s < 40 * 70; s++) { e.step(1 / 40, people); if (s % 10 === 0) for (const h of e.state) if (h.target) seen.add(h.target); }
  assert.ok(seen.size >= 40, `only ${seen.size} of 45 people were ever lit`);
});

test('a person walking at the edge of a radius does not make a head flicker', () => {
  const e = new Engine(venue());
  let switches = 0, prev = null;
  for (let s = 0; s < 40 * 20; s++) {
    const x = 6 + 0.5 * Math.sin(s / 40 * 2);                 // walks back and forth across the radius of the heads
    e.step(1 / 40, [{ id: 1, x, y: 0 }, { id: 2, x: -6, y: 4 }]);
    const t = e.state[29].target; if (t !== prev) { switches++; prev = t; }
  }
  assert.ok(switches <= 4, `${switches} switches`);
});

test('moving heads never turn faster than the fixture can', () => {
  const e = new Engine(venue()), fx = e.fx;
  const before = e.state.map(s => [s.pan, s.tilt]);
  for (let s = 0; s < 200; s++) {
    const t = s / 40;
    e.step(1 / 40, [{ id: 1, x: 8 * Math.sin(t * 3), y: 5 * Math.cos(t * 2.3) }]);
    e.state.forEach((st, i) => {
      assert.ok(Math.abs(st.pan - before[i][0]) <= fx.panSpeed / 40 + 1e-9);
      assert.ok(Math.abs(st.tilt - before[i][1]) <= fx.tiltSpeed / 40 + 1e-9);
      before[i] = [st.pan, st.tilt];
    });
  }
});

test('the beams of heads that lock on a person end on that person', () => {
  const e = new Engine(venue());
  run(e, [{ id: 1, x: 2, y: -1 }], 8);
  for (const s of e.state) if (s.target === 1) {
    const t = (s.pos[2] - 1.0) / -s.dir[2];                    // to the aim height
    const x = s.pos[0] + s.dir[0] * t, y = s.pos[1] + s.dir[1] * t;
    assert.ok(Math.hypot(x - 2, y + 1) < 0.5, `${x} ${y}`);
  }
});
