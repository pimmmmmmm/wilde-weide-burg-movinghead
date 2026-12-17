import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';

test('the server sends Art-Net frames at the right rate, with the heads lit when somebody is there', async () => {
  const rx = dgram.createSocket('udp4'), packets = [];
  await new Promise(r => rx.bind(0, '127.0.0.1', r));
  const port = rx.address().port;
  rx.on('message', m => packets.push(m));
  const child = spawn(process.execPath, ['server/index.js', '--sim-people', '3', '--host', '127.0.0.1', '--port', String(port), '--seconds', '3'], { cwd: new URL('..', import.meta.url).pathname });
  await new Promise(r => child.on('exit', r));
  rx.close();
  assert.ok(packets.length > 80 && packets.length < 140, `got ${packets.length} packets in 3 s at 40 fps`);
  const lit = packets.slice(0, -1).filter(p => { for (let h = 0; h < 30; h++) if (p[18 + h * 16 + 5] > 0) return true; return false; });   // any dimmer open
  assert.ok(lit.length > 30, `${lit.length} frames with light`);
  const last = packets[packets.length - 1];
  for (let h = 0; h < 30; h++) assert.equal(last[18 + h * 16 + 5], 0, `head ${h + 1} is dark after the blackout`);
  assert.equal(packets[0].toString('latin1', 0, 7), 'Art-Net');
});

test('people sent over UDP end up as beams on them', async () => {
  const rx = dgram.createSocket('udp4'), packets = [];
  await new Promise(r => rx.bind(0, '127.0.0.1', r));
  rx.on('message', m => packets.push(m));
  const inPort = 17700 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ['server/index.js', '--host', '127.0.0.1', '--port', String(rx.address().port), '--input-port', String(inPort), '--seconds', '3'], { cwd: new URL('..', import.meta.url).pathname });
  await new Promise(r => setTimeout(r, 700));
  const tx = dgram.createSocket('udp4');
  const t0 = Date.now();
  while (Date.now() - t0 < 1800) { tx.send(JSON.stringify({ people: [{ id: 1, x: 0, y: 0 }] }), inPort, '127.0.0.1'); await new Promise(r => setTimeout(r, 30)); }
  tx.close();
  await new Promise(r => child.on('exit', r)); rx.close();
  const mid = packets[Math.floor(packets.length * 0.55)];
  const bright = []; for (let h = 0; h < 30; h++) bright.push(mid[18 + h * 16 + 5]);
  const lit = bright.filter(v => v > 200).length;
  assert.ok(lit >= 8, `only ${lit} heads at full light: ${bright.join(' ')}`);       // the heads that reach the lone person
});
