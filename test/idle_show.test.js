import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { SCENES, showFrame } from '../src/core/show.js';
import { Tracker, TrackingPipeline, fuse, makeCamera, inView, footprint } from '../src/core/tracker.js';
import { venue, run } from './helpers.js';

test('with nobody in reach a head goes dark and tilts up', () => {
  const e = new Engine(venue());
  run(e, [{ id: 1, x: -8, y: -5 }], 6);
  const far = e.state.filter(s => s.mode === 'parked');
  assert.ok(far.length > 5);
  for (const s of far) { assert.equal(s.dimmer, 0); assert.ok(s.dir[2] > 0.3, `beam points up: ${s.dir[2]}`); }
});

test('an empty floor parks every head, and the first person wakes the ones that reach them without a lit swing', () => {
  const e = new Engine(venue());
  run(e, [], 5);
  assert.ok(e.state.every(s => s.mode === 'parked' && s.dimmer === 0));
  const p = [{ id: 1, x: 0, y: 0 }];
  let lit = 0, worst = 0;
  for (let i = 0; i < 40 * 4; i++) {
    e.step(1 / 40, p);
    for (const s of e.state) if (s.target === 1) {
      const hit = s.dir[2] < -0.05;                                // the beam is below the horizon
      if (!hit) worst = Math.max(worst, s.dimmer);                 // a beam that still points up must be (nearly) dark
    }
  }
  assert.ok(worst < 0.1, `lit while pointing up: ${worst}`);
  lit = e.state.filter(s => s.target === 1 && s.dimmer > 0.9).length;
  assert.equal(lit, 4, `${lit} heads on the person`);
});

test('the old dim sweep is still there as an option', () => {
  const v = venue(); v.idle.mode = 'dim';
  const e = new Engine(v);
  run(e, [], 4);
  for (const s of e.state) { assert.equal(s.mode, 'ambient'); assert.ok(s.dimmer > 0.1); assert.ok(s.dir[2] < 0); }
});

test('every show scene lights the heads, stays in reach of the fixture and within its speed', () => {
  const fx = venue().fixture;
  for (const scene of SCENES) {
    const v = venue(); v.show.mode = 'show'; v.show.scene = scene;
    const e = new Engine(v);
    let maxDim = 0, maxPanStep = 0, prev = e.state.map(s => ({ pan: s.pan, tilt: s.tilt }));
    for (let i = 0; i < 40 * 20; i++) {
      e.step(1 / 40, []);
      e.state.forEach((s, k) => {
        assert.ok(s.pan >= -1e-6 && s.pan <= fx.panRange + 1e-6 && s.tilt >= -1e-6 && s.tilt <= fx.tiltRange + 1e-6, `${scene}: pan ${s.pan} tilt ${s.tilt}`);
        assert.ok(Number.isFinite(s.dir[0] + s.dir[1] + s.dir[2]));
        maxPanStep = Math.max(maxPanStep, Math.abs(s.pan - prev[k].pan) * 40);
        prev[k] = { pan: s.pan, tilt: s.tilt }; maxDim = Math.max(maxDim, s.dimmer);
      });
    }
    assert.ok(maxDim > 0.6, `${scene} stays dark`);
    assert.ok(maxPanStep <= fx.panSpeed + 1e-6, `${scene}: pan speed ${maxPanStep}`);
    assert.ok(e.state.every(s => s.mode === 'show'));
  }
});

test('the playlist goes through all scenes and dips to black between two', () => {
  const heads = new Engine(venue()).heads, v = venue();
  const seen = new Set(); let dark = 0;
  for (let t = 0; t < 16 * SCENES.length; t += 0.25) { const f = showFrame(t, heads, v.show); seen.add(f[0].scene); if (f[0].dimmer < 0.05) dark++; }
  assert.equal(seen.size, SCENES.length);
  assert.ok(dark >= SCENES.length - 1);
});

test('auto mode plays the show while the floor is empty and follows people as soon as somebody comes in', () => {
  const v = venue(); v.show.mode = 'auto';
  const e = new Engine(v);
  run(e, [], 4);
  assert.ok(e.state.every(s => s.mode === 'show'));
  e.step(1 / 40, [{ id: 1, x: 0, y: 0 }]);
  assert.ok(e.state.every(s => s.mode !== 'show'));
  run(e, [{ id: 1, x: 0, y: 0 }], 4);
  assert.equal(e.state.filter(s => s.target === 1).length, 4);
  assert.equal(e.persons[0].beams, e.state.filter(s => s.target === 1).length);
});

test('show mode ignores people', () => {
  const v = venue(); v.show.mode = 'show';
  const e = new Engine(v);
  run(e, [{ id: 1, x: 0, y: 0 }], 3);
  assert.ok(e.state.every(s => s.target === null && s.mode === 'show'));
  assert.equal(e.persons[0].beams, 0);
});

function lcg(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

test('cameras at the corners see the whole floor between them, with at least two cameras on most of it', () => {
  const v = venue(), cams = v.cameras.map(makeCamera);
  let two = 0, any = 0, n = 0;
  for (let x = v.floor.minX; x <= v.floor.maxX; x += 1) for (let y = v.floor.minY; y <= v.floor.maxY; y += 1) {
    const c = cams.filter(cam => inView(cam, x, y)).length; n++; if (c >= 1) any++; if (c >= 2) two++;
  }
  assert.equal(any, n, 'every spot is seen');
  assert.ok(two / n > 0.8, `two cameras on ${(two / n * 100).toFixed(0)}%`);
  assert.equal(footprint(cams[0]).length, 4);
});

test('the tracker keeps people and ids while they walk, with noise, misses and delay', () => {
  const v = venue(), rng = lcg(5), pipe = new TrackingPipeline(v, rng);
  const walkers = [0, 1, 2, 3, 4, 5].map(i => ({ id: i + 1, x: -7 + i * 2.6, y: (i % 3 - 1) * 3, vx: (i % 2 ? 1 : -1) * (0.5 + 0.15 * i), vy: (i % 3 - 1) * 0.35 }));
  const dt = 1 / 40; let errs = [], miss = 0, samples = 0, switches = 0; const last = new Map();
  for (let step = 0; step < 40 * 40; step++) {
    for (const w of walkers) {
      w.x += w.vx * dt; w.y += w.vy * dt;
      if (Math.abs(w.x) > 8.5) w.vx *= -1; if (Math.abs(w.y) > 5.5) w.vy *= -1;
    }
    const tracked = pipe.step(dt, walkers);
    if (step < 40 * 3) continue;
    for (const w of walkers) {
      let best = null, bd = 0.8;
      for (const t of tracked) { const d = Math.hypot(t.x - w.x, t.y - w.y); if (d < bd) { bd = d; best = t; } }
      samples++;
      if (!best) { miss++; continue; }
      errs.push(bd);
      const crowded = walkers.some(o => o !== w && Math.hypot(o.x - w.x, o.y - w.y) < 1.5);   // people who walk past each other may swap numbers
      if (last.has(w.id) && last.get(w.id) !== best.id && !crowded) switches++;
      last.set(w.id, best.id);
    }
  }
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  assert.ok(mean < 0.35, `mean error ${mean}`);
  assert.ok(miss / samples < 0.05, `${(miss / samples * 100).toFixed(1)}% of the time somebody has no track`);
  assert.ok(switches <= 2, `${switches} id switches of people who walk alone`);
});

test('fuse merges cameras and keeps two people of one camera apart', () => {
  const out = fuse([{ x: 1, y: 1, w: 1, cam: 'A' }, { x: 1.2, y: 1.1, w: 1, cam: 'B' }, { x: 1.3, y: 1, w: 1, cam: 'A' }], 0.7);
  assert.equal(out.length, 2);
});

test('a track that is not seen for long enough is forgotten', () => {
  const tr = new Tracker({}); for (let i = 0; i < 10; i++) tr.update([{ x: 1, y: 1 }], 0.04);
  assert.equal(tr.update([{ x: 1, y: 1 }], 0.04).length, 1);
  let out; for (let i = 0; i < 40; i++) out = tr.update([], 0.04);
  assert.equal(out.length, 0);
});

function lcg2(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function crowdRun(calm, seconds = 60) {
  const v = venue(); v.motion.calm = calm;
  const e = new Engine(v), rng = lcg2(11), dt = 1 / 40;
  const w = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, x: (rng() - 0.5) * 16, y: (rng() - 0.5) * 10, tx: (rng() - 0.5) * 16, ty: (rng() - 0.5) * 10, v: 0.6 + rng() * 0.8 }));
  let switches = 0, maxAcc = 0, maxSpeed = 0, litFast = 0, litSamples = 0;
  const prevT = e.state.map(() => null), prevPan = e.state.map(s => s.pan), prevV = e.state.map(() => 0);
  for (let k = 0; k < seconds / dt; k++) {
    for (const p of w) {
      const d = Math.hypot(p.tx - p.x, p.ty - p.y);
      if (d < 0.3) { p.tx = (rng() - 0.5) * 16; p.ty = (rng() - 0.5) * 10; } else { p.x += (p.tx - p.x) / d * p.v * dt; p.y += (p.ty - p.y) / d * p.v * dt; }
    }
    e.step(dt, w.map(p => ({ id: p.id, x: p.x, y: p.y })));
    e.state.forEach((s, i) => {
      if (k > 200 && prevT[i] !== null && s.target !== null && s.target !== prevT[i] && e.allocator.members[i].has(prevT[i])) switches++;   // a head that drops somebody who is still in its radius
      if (s.target !== null) prevT[i] = s.target; else if (s.mode === 'parked') prevT[i] = null;
      const vel = (s.pan - prevPan[i]) / dt; maxSpeed = Math.max(maxSpeed, Math.abs(vel)); maxAcc = Math.max(maxAcc, Math.abs(vel - prevV[i]) / dt);
      prevPan[i] = s.pan; prevV[i] = vel;
      if (s.waking) { litSamples++; if (s.dimmer > 0.5) litFast++; }   // a head that swings to somebody else should be dim meanwhile
    });
  }
  return { switches, maxAcc, maxSpeed, litFast, litSamples };
}

test('calm movement: heads hold on to a person longer instead of hopping, move softer and slower, and are dark while they swing far', () => {
  const fast = crowdRun(0), calm = crowdRun(0.7);
  assert.ok(calm.switches < fast.switches * 0.5, `needless switches: ${calm.switches} calm against ${fast.switches} fast`);
  assert.ok(calm.maxSpeed <= venue().fixture.panSpeed * 0.7, `top speed ${calm.maxSpeed}`);
  assert.ok(calm.maxAcc < fast.maxAcc, `acceleration ${calm.maxAcc} against ${fast.maxAcc}`);
  assert.ok(calm.maxAcc <= 2400 - 2160 * 0.7 + 60, `acceleration ${calm.maxAcc}`);
  assert.ok(calm.litSamples > 200, `${calm.litSamples} swing samples`);
  assert.ok(calm.litFast / calm.litSamples < 0.3, `still bright during a swing: ${calm.litFast} of ${calm.litSamples}`);
});
