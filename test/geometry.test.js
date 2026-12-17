import test from 'node:test';
import assert from 'node:assert/strict';
import { aimAngles, beamDirection, floorHit } from '../src/core/geometry.js';
import { venue } from './helpers.js';

const fx = venue().fixture;

test('aim then forward gives a beam that hits the target', () => {
  const head = [1.5, -3, 6.5];
  for (let k = 0; k < 400; k++) {
    const target = [Math.random() * 20 - 10, Math.random() * 14 - 7, 1.0];
    const cur = { pan: Math.random() * fx.panRange, tilt: Math.random() * fx.tiltRange };
    const a = aimAngles(head, target, fx, cur);
    assert.ok(a.ok);
    const dir = beamDirection(a.pan, a.tilt, fx);
    // the beam passes the target: distance from the target to the beam line is tiny
    const v = [target[0] - head[0], target[1] - head[1], target[2] - head[2]];
    const along = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
    const off = Math.hypot(v[0] - dir[0] * along, v[1] - dir[1] * along, v[2] - dir[2] * along);
    assert.ok(off < 1e-6 && along > 0, `off ${off} along ${along}`);
  }
});

test('straight below is reached without moving the pan', () => {
  const a = aimAngles([0, 0, 6], [0, 0, 0], fx, { pan: 123, tilt: 60 });
  assert.equal(a.pan, 123);
  assert.ok(Math.abs(fx.tiltDir * (a.tilt - fx.tiltZero)) < 1e-9);
});

test('the pan takes the short way round, using the 540 degree range and the flipped solution', () => {
  const head = [0, 0, 6];
  const west = aimAngles(head, [-5, 0.01, 0], fx, { pan: fx.panZero + 170, tilt: 100 });
  const west2 = aimAngles(head, [-5, -0.01, 0], fx, { pan: fx.panZero + 170, tilt: 100 });
  // the two sides of the 180 degree line are neighbours in the world, so they have to be neighbours in pan as well
  assert.ok(Math.abs(west.pan - west2.pan) < 5, `${west.pan} ${west2.pan}`);
});

test('floorHit lands where the beam goes', () => {
  const a = aimAngles([2, 1, 6.5], [4, 3, 1], fx, { pan: 270, tilt: 135 });
  const hit = floorHit([2, 1, 6.5], beamDirection(a.pan, a.tilt, fx));
  assert.ok(hit);
  // on the way to z = 1 it is on the line, so extend it to the floor
  const t = 6.5 / 5.5;
  assert.ok(Math.abs(hit[0] - (2 + 2 * t)) < 1e-6 && Math.abs(hit[1] - (1 + 2 * t)) < 1e-6);
});
