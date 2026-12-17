#!/usr/bin/env node
// Runs the lights: people in over UDP (JSON), Art-Net out.
//
//   node server/index.js                       listen for the tracker and send Art-Net to the address in the config
//   node server/index.js --sim-people 12       walk 12 simulated people around instead (no cameras needed)
//   node server/index.js --dry                 do not send anything, only print what would happen
//   node server/index.js --mode auto           follow | show | auto (show while the floor is empty). --scene wave: one scene, see src/core/show.js
//   node server/index.js --config my.json      another venue file
//   node server/index.js --host 192.168.1.50   send Art-Net to one node instead of broadcasting
//
// Input: one UDP datagram per update, for example
//   {"people":[{"id":3,"x":-2.1,"y":4.0,"vx":0.4,"vy":0}, ...]}      positions in metres on the floor, see config/venue.json
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
import { Engine } from '../src/core/engine.js';
import { renderUniverses } from '../src/core/fixture.js';
import { artDmxPacket } from '../src/core/artnet.js';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i < 0 ? def : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const cfgPath = opt('config', new URL('../config/venue.json', import.meta.url).pathname);
const venue = JSON.parse(readFileSync(cfgPath, 'utf8'));
if (opt('host', false)) venue.artnet.host = opt('host');
if (opt('port', false)) venue.artnet.port = Number(opt('port'));
if (opt('input-port', false)) venue.input.udpPort = Number(opt('input-port'));
const dry = !!opt('dry', false), simN = Number(opt('sim-people', 0));
const duration = Number(opt('seconds', 0));                    // stop by itself after this many seconds (for tests)

if (opt('mode', false)) venue.show.mode = opt('mode');
if (opt('scene', false)) venue.show.scene = opt('scene');
const engine = new Engine(venue);
const fx = venue.fixture, fps = venue.artnet.fps || 40;

// people: from the network, or walking around
let people = [], lastInput = 0;
function parse(msg) {
  try {
    const j = JSON.parse(msg.toString());
    if (!Array.isArray(j.people)) return;
    people = j.people.filter(p => Number.isFinite(p.id) && Number.isFinite(p.x) && Number.isFinite(p.y))
      .map(p => ({ id: p.id, x: p.x, y: p.y, vx: p.vx || 0, vy: p.vy || 0 }));
    lastInput = Date.now();
  } catch (e) { /* ignore a broken datagram */ }
}
const input = dgram.createSocket('udp4');
input.on('message', parse);
input.on('error', e => console.error('input socket:', e.message));
if (!simN) input.bind(venue.input.udpPort, () => console.log(`listening for people on udp ${venue.input.udpPort}`));

const walkers = [];
const fl = venue.floor, rnd = (a, b) => a + Math.random() * (b - a);
for (let i = 0; i < simN; i++) walkers.push({ id: i + 1, x: rnd(fl.minX, fl.maxX), y: rnd(fl.minY, fl.maxY), wx: 0, wy: 0, v: rnd(0.5, 1.3), vx: 0, vy: 0, pause: 0 });
function walk(dt) {
  for (const w of walkers) {
    if (w.pause > 0) { w.pause -= dt; w.vx = w.vy = 0; continue; }
    const dx = w.wx - w.x, dy = w.wy - w.y, d = Math.hypot(dx, dy);
    if (d < 0.2) { w.wx = rnd(fl.minX + 0.5, fl.maxX - 0.5); w.wy = rnd(fl.minY + 0.5, fl.maxY - 0.5); w.v = rnd(0.5, 1.3); if (Math.random() < 0.4) w.pause = rnd(0.5, 4); continue; }
    w.vx = dx / d * w.v; w.vy = dy / d * w.v; w.x += w.vx * dt; w.y += w.vy * dt;
  }
  people = walkers.map(w => ({ id: w.id, x: w.x, y: w.y, vx: w.vx, vy: w.vy }));
}

// output
const out = dry ? null : dgram.createSocket('udp4');
if (out) out.bind(() => { out.setBroadcast(true); });
const seq = new Map();
function send(universes) {
  for (const [u, buf] of universes) {
    const n = ((seq.get(u) || 0) % 255) + 1; seq.set(u, n);
    const pkt = artDmxPacket(u, n, buf);
    if (out) out.send(pkt, venue.artnet.port, venue.artnet.host);
  }
}

let last = performance.now(), n = 0, lastStatus = 0, started = Date.now();
const timer = setInterval(() => {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (simN) walk(dt);
  else if (Date.now() - lastInput > venue.input.timeoutMs) people = [];          // the tracker went quiet: everything to ambient
  engine.step(dt, people);
  const universes = renderUniverses(engine.heads, engine.state, fx);
  send(universes); n++;
  if (Date.now() - lastStatus > 2000) {
    lastStatus = Date.now();
    const st = engine.state, c = m => st.filter(s => s.mode === m).length;
    console.log(`people ${people.length} | heads: locked ${c('locked')}, shared ${c('spread')}, nearest ${c('nearest')}, parked ${c('parked') + c('ambient')}, show ${c('show')} | frames ${n}${dry ? ' (dry run)' : ''}`);
  }
  if (duration && Date.now() - started > duration * 1000) stop();
}, 1000 / fps);

function stop() {
  clearInterval(timer);
  // blackout: dimmers to zero, pan and tilt stay where they are
  const dark = engine.state.map(s => ({ ...s, dimmer: 0 }));
  send(renderUniverses(engine.heads, dark, fx));
  setTimeout(() => { input.close(); if (out) out.close(); process.exit(0); }, 100);
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
console.log(`${engine.heads.length} heads, ${seq.size || [...new Set(engine.heads.map(h => h.universe))].length} universe(s), ${dry ? 'dry run' : `Art-Net to ${venue.artnet.host}:${venue.artnet.port}`}${simN ? `, ${simN} simulated people` : ''}`);
