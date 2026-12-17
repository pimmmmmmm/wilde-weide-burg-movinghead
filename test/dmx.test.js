import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeads, renderUniverses } from '../src/core/fixture.js';
import { artDmxPacket } from '../src/core/artnet.js';
import { venue } from './helpers.js';

test('30 heads on 5 truss lines at the right place and with their own DMX address', () => {
  const v = venue(), heads = buildHeads(v);
  assert.equal(heads.length, 30);
  assert.deepEqual(heads[0].pos, [-7.5, -6, 6.5]);
  assert.deepEqual(heads[29].pos, [7.5, 6, 6.5]);
  const used = new Set();
  for (const h of heads) { assert.ok(h.offset + 16 <= 512); const key = h.universe * 512 + h.offset; assert.ok(!used.has(key)); used.add(key); }
  assert.equal(heads[1].address, 17);                          // 16 channels per head
  assert.equal(new Set(heads.map(h => h.universe)).size, 1);   // 30 * 16 = 480 channels fits in one universe
});

test('a head state ends up in the right channels, with 16 bit pan and tilt', () => {
  const v = venue(), heads = buildHeads(v), fx = v.fixture;
  const states = heads.map(() => ({ pan: 270, tilt: 135, dimmer: 1, rgb: [1, 0.5, 0] }));
  states[1] = { pan: 540, tilt: 0, dimmer: 0.5, rgb: [0, 0, 1] };
  const u = renderUniverses(heads, states, fx).get(0);
  assert.equal(u[0], 128); assert.equal(u[1], 0);               // pan 270 of 540 = 0x8000
  assert.equal(u[5], 255);                                      // dimmer
  assert.equal(u[7], 255); assert.equal(u[8], 128);             // red, green
  assert.equal(u[6], 255);                                      // shutter open (fixed)
  assert.equal(u[16 + 0], 255); assert.equal(u[16 + 1], 255);   // second head pan full
  assert.equal(u[16 + 2], 0);   assert.equal(u[16 + 3], 0);     // tilt zero
  assert.equal(u[16 + 5], 128);                                 // dimmer 0.5
  assert.equal(u[16 + 9], 255);                                 // blue
});

test('the Art-Net packet is an ArtDmx packet', () => {
  const data = new Uint8Array(512); data[0] = 7; data[511] = 9;
  const p = artDmxPacket(3, 5, data);
  assert.equal(p.toString('latin1', 0, 8), 'Art-Net\0');
  assert.equal(p.readUInt16LE(8), 0x5000);
  assert.equal(p.readUInt16BE(10), 14);
  assert.equal(p[12], 5); assert.equal(p[14], 3); assert.equal(p[15], 0);
  assert.equal(p.readUInt16BE(16), 512);
  assert.equal(p.length, 18 + 512);
  assert.equal(p[18], 7); assert.equal(p[18 + 511], 9);
});
