/* global THREE, __VENUE__ */
import { Engine, personColour, setHueShift } from '../src/core/engine.js';
import { floorHit } from '../src/core/geometry.js';
import { renderUniverses } from '../src/core/fixture.js';
import { SCENES, SCENE_NAMES } from '../src/core/show.js';
import { TrackingPipeline, makeCamera, inView, footprint } from '../src/core/tracker.js';

const $ = id => document.getElementById(id);
const venue = JSON.parse(JSON.stringify(__VENUE__));
const engine = new Engine(venue);
const fx = venue.fixture, floor = venue.floor;
const W = (x, y, z) => new THREE.Vector3(x, z, -y);            // world (z up) to three.js (y up)
const tanH = Math.tan(fx.beamAngle / 2 * Math.PI / 180);

/* ---------- renderer and scene ---------- */
const canvas = $('gl'), sheet = $('sheet');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0x05070d, 1);
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x05070d, 25, 70);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
const ambient = new THREE.AmbientLight(0x8090b0, 0.9); scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffffff, 0.35); sun.position.set(-4, 12, 6); scene.add(sun);

// floor
const fw = floor.maxX - floor.minX, fd = floor.maxY - floor.minY;
const GROUND_SIZE = Math.max(fw, fd) + 120, TILE = 7;   // a big field, so the horizon is ground and not sky
const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE), new THREE.MeshBasicMaterial({ color: 0x0b1018 }));
floorMesh.rotation.x = -Math.PI / 2; scene.add(floorMesh);
function noiseTexture(draw) {          // a seamless 512 px tile, drawn once per ground type
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); draw(g, 512);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(GROUND_SIZE / TILE, GROUND_SIZE / TILE);
  t.anisotropy = 4; return t;
}
function wrapDot(g, N, x, y, w, h) { for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) g.fillRect(x + dx, y + dy, w, h); }
let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const GROUNDS = {
  grass: { night: 0x2a4a3a, tex: noiseTexture((g, N) => {
    g.fillStyle = '#4f7f35'; g.fillRect(0, 0, N, N);
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(${40 + rand() * 40 | 0},${90 + rand() * 40 | 0},${30 + rand() * 20 | 0},0.18)`; const r = 20 + rand() * 50; g.beginPath(); g.arc(rand() * N, rand() * N, r, 0, 7); g.fill(); }
    for (let i = 0; i < 9000; i++) { const l = 55 + rand() * 80; g.fillStyle = `hsl(${85 + rand() * 30},${45 + rand() * 25}%,${l * 0.42}%)`; wrapDot(g, N, rand() * N, rand() * N, 1.2, 2 + rand() * 4); }
    for (let i = 0; i < 140; i++) { g.fillStyle = rand() < 0.5 ? 'rgba(235,225,150,.8)' : 'rgba(255,255,255,.75)'; wrapDot(g, N, rand() * N, rand() * N, 2, 2); }   // a few wild flowers
  }) },
  sand: { night: 0x7a7260, tex: noiseTexture((g, N) => {
    // a height field of soft wind ripples on slow dunes plus fine grain, lit from one side: that gives sand that looks sculpted
    const TAU = 6.2831853, H = new Float32Array(N * N), img = g.createImageData(N, N), d = img.data;
    const grain = new Float32Array(N * N); for (let i = 0; i < grain.length; i++) grain[i] = rand();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const w1 = 0.6 * Math.sin(TAU * (u + 2 * v) + 1.3) + 0.4 * Math.sin(TAU * (2 * u - 3 * v) + 0.2);
      const w2 = Math.sin(TAU * (3 * u + v) + 2.1);
      const dune = 0.9 * Math.sin(TAU * (u + v) + 0.6) + 0.6 * Math.sin(TAU * (2 * u - v) + 2.4) + 0.4 * Math.sin(TAU * (v * 3 + 1) + 0.9);
      const rip = Math.sin(TAU * (2 * u + 9 * v) + 2.6 * w1) + 0.45 * Math.sin(TAU * (-3 * u + 13 * v) + 2.2 * w2);
      H[y * N + x] = dune * 7 + rip * 1.5 + (grain[y * N + x] - 0.5) * 0.55;
    }
    const at = (x, y) => H[((y + N) % N) * N + ((x + N) % N)];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const sh = Math.max(-1, Math.min(1, ((at(x - 1, y - 1) - at(x + 1, y + 1)) * 0.5) * 0.9));         // light from the top left
      const gr = grain[y * N + x], k = 0.5 + 0.5 * sh;
      let r = 205 + 45 * k, gg = 182 + 42 * k, bl = 138 + 38 * k;                                           // from shaded to lit sand
      const sp = gr > 0.985 ? 1.18 : gr < 0.012 ? 0.7 : 1;                                                  // a few light and dark grains
      const i = (y * N + x) * 4; d[i] = Math.min(255, r * sp); d[i + 1] = Math.min(255, gg * sp); d[i + 2] = Math.min(255, bl * sp); d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 40; i++) {                                                                          // a few small stones, each with a soft shadow
      const x = rand() * N, y = rand() * N, rx = 1.3 + rand() * 2.2, ry = rx * (0.65 + rand() * 0.25), c = rand() < 0.5 ? 'rgba(240,232,214,.9)' : 'rgba(168,148,112,.9)';
      for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) { g.fillStyle = 'rgba(90,68,36,.30)'; g.beginPath(); g.ellipse(x + dx + 1.3, y + dy + 1.3, rx, ry, 0.4, 0, 7); g.fill(); g.fillStyle = c; g.beginPath(); g.ellipse(x + dx, y + dy, rx, ry, 0.4, 0, 7); g.fill(); }
    }
  }) },
  dark: { night: 0xffffff, tex: null },
};
let ground = 'sand';
function setGround(k) { ground = k; floorMesh.material.map = GROUNDS[k].tex; floorMesh.material.needsUpdate = true; setDay(day); }
const grid = new THREE.GridHelper(Math.max(fw, fd) + 8, Math.round(Math.max(fw, fd) + 8), 0x1d2a3c, 0x121a26); grid.position.y = 0.005; scene.add(grid);
{ // the edge of the floor area
  const g = new THREE.BufferGeometry().setFromPoints([W(floor.minX, floor.minY, 0.01), W(floor.maxX, floor.minY, 0.01), W(floor.maxX, floor.maxY, 0.01), W(floor.minX, floor.maxY, 0.01), W(floor.minX, floor.minY, 0.01)]);
  scene.add(new THREE.Line(g, edgeMat));
}

const trussMat = new THREE.LineBasicMaterial({ color: 0x6d7a8f }), edgeMat = new THREE.LineBasicMaterial({ color: 0x3a4d6b });
// truss: lines along x through the heads, two cross trusses at the ends, four legs
{
  const xs = engine.heads.map(h => h.pos[0]), ys = engine.heads.map(h => h.pos[1]);
  const x0 = Math.min(...xs) - 1.5, x1 = Math.max(...xs) + 1.5, y0 = Math.min(...ys) - 1, y1 = Math.max(...ys) + 1, z = venue.truss.height + 0.35;
  const mat = trussMat;
  const bar = (a, b) => {
    const len = a.distanceTo(b), mid = a.clone().add(b).multiplyScalar(0.5);
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(len, 0.28, 0.28));
    const m = new THREE.LineSegments(geo, mat); m.position.copy(mid);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize()); scene.add(m);
  };
  const lines = [...new Set(ys.map(y => y.toFixed(3)))].map(Number);
  for (const y of lines) bar(W(x0, y, z), W(x1, y, z));
  bar(W(x0, y0 + 1, z), W(x0, y1 - 1, z)); bar(W(x1, y0 + 1, z), W(x1, y1 - 1, z));
  for (const [x, y] of [[x0, y0 + 1], [x1, y0 + 1], [x0, y1 - 1], [x1, y1 - 1]]) bar(W(x, y, 0), W(x, y, z));
}

// the heads: a small body, a lens, a beam and a spot on the floor
const beamGeo = new THREE.ConeGeometry(1, 1, 32, 1, true); beamGeo.translate(0, -0.5, 0);
const beamMaterial = () => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color() }, uHaze: { value: 0.55 } },
  vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vT; void main(){ vT = -position.y; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
  // soft edges (fresnel), brighter at the lens, and more visible with more haze
  fragmentShader: 'uniform vec3 uColor; uniform float uHaze; varying vec3 vN; varying vec3 vV; varying float vT; void main(){ float f = abs(dot(normalize(vN), normalize(vV))); float a = pow(f, 1.6) * mix(1.0, 0.28, vT) * (0.05 + 0.55 * uHaze); gl_FragColor = vec4(uColor * a, 1.0); }',
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.55)'); g.addColorStop(0.6, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const DOWN = new THREE.Vector3(0, -1, 0);
let danceShare = 0.6;                   // share of the stops that are a dance
let day = 0;                            // 0 night, 1 day
let haze = 0.5;                         // fixed: no control in the page
const rigs = engine.heads.map(h => {
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.42, 14), new THREE.MeshLambertMaterial({ color: 0x5a6578, emissive: 0x1c222c }));
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.36), new THREE.MeshLambertMaterial({ color: 0x5a6578, emissive: 0x1c222c }));
  base.position.copy(W(h.pos[0], h.pos[1], h.pos[2] + 0.2));
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), new THREE.MeshBasicMaterial({ color: 0xcfe0f5 })); led.position.copy(W(h.pos[0], h.pos[1], h.pos[2] + 0.3)); scene.add(led);   // a small light on every head, so even a dark or parked head can be seen
  const beam = new THREE.Mesh(beamGeo, beamMaterial());
  const spot = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: glowTex, color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  spot.rotation.x = -Math.PI / 2;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(base, body, lens, beam, spot, halo);
  return { body, lens, beam, spot, halo };
});

// the rings that show the radius of a head
const ringPts = []; for (let i = 0; i <= 64; i++) ringPts.push(new THREE.Vector3(Math.cos(i / 64 * 6.2832), 0, Math.sin(i / 64 * 6.2832)));
const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
const rings = engine.heads.map(h => {
  const l = new THREE.Line(ringGeo, new THREE.LineBasicMaterial({ color: 0x4a78c8, transparent: true, opacity: 0.35 }));
  l.position.copy(W(h.pos[0], h.pos[1], 0.02)); l.visible = false; scene.add(l); return l;
});

// the cameras: a small body, and the part of the floor they see
const CAMCOL = [0xe6a23c, 0x4aa3df, 0x7bc67b, 0xc678dd, 0xe06c75, 0x56b6c2];
const pipe = new TrackingPipeline(venue);
const camGroup = new THREE.Group(); scene.add(camGroup);
pipe.cams.forEach((c, k) => {
  const col = CAMCOL[k % CAMCOL.length];
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.5), new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.35 }));
  body.position.copy(W(...c.pos)); body.lookAt(W(c.pos[0] + c.f[0], c.pos[1] + c.f[1], c.pos[2] + c.f[2]));
  const fp = footprint(c, 16).map(q => [Math.max(floor.minX - 0.5, Math.min(floor.maxX + 0.5, q[0])), Math.max(floor.minY - 0.5, Math.min(floor.maxY + 0.5, q[1]))]), pts = [];
  fp.forEach(q => { pts.push(W(...c.pos), W(q[0], q[1], 0.02)); });
  for (let i = 0; i < 4; i++) { pts.push(W(fp[i][0], fp[i][1], 0.02), W(fp[(i + 1) % 4][0], fp[(i + 1) % 4][1], 0.02)); }
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.2 }));
  camGroup.add(body, lines);
});

/* ---------- people ---------- */
let people = [], nextId = 1, selected = null;
const personMeshes = new Map(); let personT = performance.now();
const bounds = { x0: floor.minX + 0.5, x1: floor.maxX - 0.5, y0: floor.minY + 0.5, y1: floor.maxY - 0.5 };
const rnd = (a, b) => a + Math.random() * (b - a);
function drawLabel(c, txt) {
  const x = c.getContext('2d'); x.clearRect(0, 0, 64, 64);
  x.fillStyle = 'rgba(0,0,0,0.55)'; x.beginPath(); x.arc(32, 32, 24, 0, 6.2832); x.fill();
  x.fillStyle = '#fff'; x.font = 'bold 28px Helvetica,Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(txt), 32, 34);
}
function textSprite(txt) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; drawLabel(c, txt);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false })); s.scale.set(0.6, 0.6, 1); s.userData = { c, txt }; return s;
}
function addPerson(x, y, id) {
  const p = { id: id ?? nextId++, x: x ?? rnd(bounds.x0, bounds.x1), y: y ?? rnd(bounds.y0, bounds.y1), vx: 0, vy: 0, wx: 0, wy: 0, speed: rnd(0.5, 1.3), pause: 0, roll: Math.random() };
  p.wx = rnd(bounds.x0, bounds.x1); p.wy = rnd(bounds.y0, bounds.y1);   // everybody sets off straight away
  if (x === undefined && p.roll < danceShare) p.danceIn = rnd(1, 5);   // somebody who is placed at random may start dancing soon
  nextId = Math.max(nextId, p.id + 1);
  const col = new THREE.Color().setRGB(0.35, 0.37, 0.4);                  // grey until the tracker has given the person a number and a colour
  const mat = new THREE.MeshLambertMaterial({ color: col.clone().multiplyScalar(0.55), emissive: 0x000000 });       // clothes: the colour of the track
  const SKIN = [0xf1c9a5, 0xe0ac86, 0xc68642, 0x8d5524, 0xffdbb4, 0xa86f48], HAIR = [0x1c1410, 0x3b2314, 0x6a4a2a, 0xb8894a, 0x8a8f94, 0x2a2a2e];
  const h = (p.id * 2654435761) >>> 0, pick = (arr, k) => arr[(h >>> k) % arr.length];
  const skin = new THREE.MeshLambertMaterial({ color: pick(SKIN, 3) }), hair = new THREE.MeshLambertMaterial({ color: pick(HAIR, 9) }), legsM = new THREE.MeshLambertMaterial({ color: 0x23272e }), shoeM = new THREE.MeshLambertMaterial({ color: 0x101114 });
  const body = new THREE.Group(); body.scale.setScalar(0.93 + ((h >>> 15) % 16) / 100);                              // a little different in height
  const limb = (mt, r, len, x, y, drop) => { const piv = new THREE.Group(); piv.position.set(x, y, 0); const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mt); m.position.y = -drop; piv.add(m); body.add(piv); return piv; };
  const legL = limb(legsM, 0.075, 0.6, -0.1, 0.9, 0.38), legR = limb(legsM, 0.075, 0.6, 0.1, 0.9, 0.38);
  for (const l of [legL, legR]) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.24), shoeM); f.position.set(0, -0.75, 0.05); l.add(f); }
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.3, 6, 14), mat); torso.scale.set(1.18, 1, 0.72); torso.position.y = 1.2; body.add(torso);
  const armL = limb(mat, 0.05, 0.5, -0.26, 1.4, 0.3), armR = limb(mat, 0.05, 0.5, 0.26, 1.4, 0.3);
  for (const a of [armL, armR]) { const hand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), skin); hand.position.y = -0.6; a.add(hand); }
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 10), skin); neck.position.y = 1.5; body.add(neck);
  const headM = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 14), skin); headM.scale.set(0.95, 1.08, 1); headM.position.y = 1.64; body.add(headM);
  const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.124, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hair); hairM.position.set(0, 1.655, -0.012); hairM.rotation.x = -0.2; body.add(hairM);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.34, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false })); shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.012;
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.9, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.95; hit.userData.person = p;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 28), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
  const label = textSprite(p.id); label.position.y = 2.1;
  const g = new THREE.Group(); g.add(shadow, body, hit, ring, label); scene.add(g);
  personMeshes.set(p.id, { g, body, hit, mat, ring, col, label, tid: undefined, dph: Math.random() * 6.28, style: (h >>> 20) % 3, legs: [legL, legR], arms: [armL, armR], phase: Math.random() * 6, face: Math.random() * 6.28 });
  people.push(p); return p;
}
function removePerson(p) {
  const m = personMeshes.get(p.id); if (m) { scene.remove(m.g); personMeshes.delete(p.id); }
  people = people.filter(q => q !== p); if (selected === p) selected = null;
}
function clearPeople() { for (const p of [...people]) removePerson(p); arrivals.length = 0; queueIn.length = 0; resetTracking(); }
function scatter(n) { clearPeople(); for (let i = 0; i < n; i++) addPerson(); }
const scenarios = {
  nobody: () => { clearPeople(); },
  alone: () => { clearPeople(); addPerson(-1, 0.5); },
  two: () => { clearPeople(); addPerson(-1.2, 0); addPerson(1.2, 0.5); },
  group: () => { clearPeople(); addPerson(-7.5, -1); for (const [x, y] of [[5, -1], [6.2, 0.4], [4.4, 1.2], [6.6, -1.6], [5.4, 2.2]]) addPerson(x, y); },
  crowd: () => { scatter(16); },
};
/* People can walk out of the space and others walk in: a waypoint is sometimes outside the floor; whoever gets there is gone,
   and a new person comes in from some edge a few seconds later. */
const arrivals = [];                     // random replacements after somebody walked out
const queueIn = [];                      // people who walk in because the number of people was raised: seconds until each one appears
function edgePoint(out) {
  const side = Math.floor(Math.random() * 4), t = Math.random();
  if (side === 0) return [floor.minX - out, rnd(floor.minY, floor.maxY)];
  if (side === 1) return [floor.maxX + out, rnd(floor.minY, floor.maxY)];
  if (side === 2) return [rnd(floor.minX, floor.maxX), floor.minY - out];
  return [rnd(floor.minX, floor.maxX), floor.maxY + out];
}
function walk(dt) {
  const leaveOn = $('kLeave').checked;
  if (!leaveOn) arrivals.length = 0;
  for (const p of [...people]) {
    if (p === dragging) { p.vx = p.vy = 0; continue; }
    if (p.danceIn > 0 && (p.danceIn -= dt) <= 0) { p.dancing = true; p.pause = rnd(6, 14); }   // the dance slider went up: start soon, wherever they are
    if (p.pause > 0) { p.pause -= dt; p.vx = p.vy = 0; continue; }
    const dx = p.wx - p.x, dy = p.wy - p.y, d = Math.hypot(dx, dy);
    if (d < 0.2) {
      if (p.out) { removePerson(p); continue; }
      if (p.leaving) { removePerson(p); arrivals.push(rnd(1.5, 7)); continue; }
      p.speed = rnd(0.5, 1.3); p.dancing = false;
      if (leaveOn && Math.random() < 0.1) { [p.wx, p.wy] = edgePoint(1.6); p.leaving = true; }
      else { p.wx = rnd(bounds.x0, bounds.x1); p.wy = rnd(bounds.y0, bounds.y1); if (p.roll < danceShare) { p.dancing = true; p.pause = rnd(5, 14); } else if (Math.random() < 0.3) p.pause = rnd(0.5, 4); }
      continue;
    }
    p.vx = dx / d * p.speed; p.vy = dy / d * p.speed; p.x += p.vx * dt; p.y += p.vy * dt;
  }
  for (let i = queueIn.length - 1; i >= 0; i--) {
    queueIn[i].t -= dt;
    if (queueIn[i].t <= 0) { const q = queueIn.splice(i, 1)[0], [x, y] = edgePoint(0.8), p = addPerson(x, y); if (q.goal) { p.wx = q.goal[0]; p.wy = q.goal[1]; } }
  }
  for (let i = arrivals.length - 1; i >= 0; i--) {
    arrivals[i] -= dt;
    if (arrivals[i] <= 0) { arrivals.splice(i, 1); const [x, y] = edgePoint(0.8); addPerson(x, y); }
  }
}
let walking = true; function setWalk(on) { walking = on; $('kWalk').checked = on; }

/* ---------- camera and pointer ---------- */
const cam = { yaw: 0.0, pitch: 0.5, r: 30, target: W(0, 0, 1.5) };
/* A slow sway round the scene (on top of the view you chose): it waits while you drag, zoom or pick a view and carries on after a few seconds. */
const drift = { on: !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches), ph: 0, wait: 0, ramp: 0, yaw: 0, pitch: 0, r: 1 };
function driftTick(dt) {
  if (pointers.size) drift.wait = Math.max(drift.wait, 4);                   // never while a finger or the mouse is on the view
  if (!drift.on || drift.wait > 0) { drift.wait = Math.max(0, drift.wait - dt); drift.ramp = 0; return; }
  drift.ramp = Math.min(1, drift.ramp + dt / 2.5);
  drift.ph += dt;
  const k = drift.ramp * drift.ramp * (3 - 2 * drift.ramp) * (1 - Math.exp(-drift.ph * 1.2));
  drift.yaw = 0.42 * Math.sin(drift.ph * 0.16) * k;                         // about 40 s for a full sway, 24 degrees each way
  drift.pitch = 0.05 * Math.sin(drift.ph * 0.11 + 1) * k;
  drift.r = 1 + 0.03 * Math.sin(drift.ph * 0.09 + 2) * k;
}
function driftHold(sec = 5) {                                                // the user takes over: keep what is on screen, then pause
  cam.yaw += drift.yaw; cam.pitch = Math.max(0.04, Math.min(1.5, cam.pitch + drift.pitch)); cam.r *= drift.r;
  drift.yaw = drift.pitch = 0; drift.r = 1; drift.ph = 0; drift.ramp = 0; drift.wait = sec;
}
function setCamera() {
  const pitch = Math.max(0.04, Math.min(1.52, cam.pitch + drift.pitch)), yaw = cam.yaw + drift.yaw, r = cam.r * drift.r, cp = Math.cos(pitch);
  camera.position.set(cam.target.x + r * Math.sin(yaw) * cp, cam.target.y + r * Math.sin(pitch), cam.target.z + r * Math.cos(yaw) * cp);
  camera.lookAt(cam.target);
}
const views = { vFront: { yaw: 0, pitch: 0.5, r: 30 }, vTop: { yaw: 0, pitch: 1.5, r: 32 }, vFloor: { yaw: 0.35, pitch: 0.1, r: 21 } };
for (const k of Object.keys(views)) $(k).addEventListener('click', () => { driftHold(8); Object.assign(cam, views[k]); for (const j of Object.keys(views)) $(j).classList.toggle('on', j === k); });
function resize() { const w = sheet.clientWidth, h = sheet.clientHeight; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(w, h, false); camera.aspect = w / h;
  // a narrow or tall view: open the field of view so the whole truss stays in the picture and no head falls outside it
  camera.fov = 2 * Math.atan(Math.tan(21 * Math.PI / 180) * Math.min(2.2, Math.max(1, 1.12 / camera.aspect))) * 180 / Math.PI; camera.updateProjectionMatrix(); }
window.addEventListener('resize', resize);
if (window.ResizeObserver) new ResizeObserver(resize).observe(sheet);

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitP = new THREE.Vector3();
function setRay(e) { const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1)); ray.setFromCamera(ndc, camera); }
function floorAt(e) { setRay(e); return ray.ray.intersectPlane(plane, hitP) ? { x: hitP.x, y: -hitP.z } : null; }
function personAt(e) { setRay(e); const hits = ray.intersectObjects([...personMeshes.values()].map(m => m.hit), false); return hits.length ? hits[0].object.userData.person : null; }
let dragging = null, orbit = null, hoverHead = -1, selHead = -1; const pointers = new Map();
function headAt(e, maxPx) {
  let best = -1, bd = maxPx; const r = canvas.getBoundingClientRect();
  engine.heads.forEach((h, i) => { const v = W(h.pos[0], h.pos[1], h.pos[2]).project(camera); const d = Math.hypot((v.x * 0.5 + 0.5) * r.width - (e.clientX - r.left), (-v.y * 0.5 + 0.5) * r.height - (e.clientY - r.top)); if (d < bd) { bd = d; best = i; } });
  return best;
}
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => { driftHold();
  canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); $('hint').classList.add('gone');
  if (pointers.size > 1) { dragging = null; orbit = null; return; }
  const p = personAt(e);
  if (e.button === 2) { if (p) removePerson(p); return; }
  if (p) { dragging = p; selected = p; return; }
  const hh = headAt(e, 16);
  if (hh >= 0) { selectHead(hh); return; }
  orbit = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch };
});
canvas.addEventListener('pointermove', e => {
  const prev = pointers.get(e.pointerId);
  if (pointers.size === 2 && prev) {
    const o = [...pointers.entries()].find(([id]) => id !== e.pointerId)[1];
    const d0 = Math.hypot(prev.x - o.x, prev.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
    if (d0 > 0) cam.r = Math.max(6, Math.min(60, cam.r * d0 / d1));
  }
  if (prev) { prev.x = e.clientX; prev.y = e.clientY; }
  if (dragging) { const f = floorAt(e); if (f) { dragging.x = Math.max(floor.minX, Math.min(floor.maxX, f.x)); dragging.y = Math.max(floor.minY, Math.min(floor.maxY, f.y)); dragging.wx = dragging.x; dragging.wy = dragging.y; } }
  else if (orbit && pointers.size === 1) { cam.yaw = orbit.yaw - (e.clientX - orbit.x) * 0.006; cam.pitch = Math.max(0.04, Math.min(1.5, orbit.pitch + (e.clientY - orbit.y) * 0.006)); }
  else if (!pointers.size || e.pointerType === 'mouse') {
    canvas.classList.toggle('over', !!personAt(e));
    // the head under the pointer shows its radius
    const best = headAt(e, 30);
    hoverHead = best;
  }
});
const endPointer = e => { pointers.delete(e.pointerId); if (!pointers.size) { dragging = null; orbit = null; } };
canvas.addEventListener('pointerup', endPointer); canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { hoverHead = -1; });
canvas.addEventListener('wheel', e => { e.preventDefault(); driftHold(); cam.r = Math.max(6, Math.min(60, cam.r * Math.exp(e.deltaY * 0.001))); }, { passive: false });
canvas.addEventListener('dblclick', e => { const f = floorAt(e); if (f && !personAt(e)) addPerson(Math.max(floor.minX, Math.min(floor.maxX, f.x)), Math.max(floor.minY, Math.min(floor.maxY, f.y))); });
window.addEventListener('keydown', e => { if ((e.key === 'Delete' || e.key === 'Backspace') && selected && document.activeElement === document.body) removePerson(selected); });

/* ---------- controls ---------- */
function bind(id, out, fmt, set) {
  const el = $(id), o = $(out);
  const upd = () => { o.textContent = fmt(+el.value); el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%'); };
  el.addEventListener('input', () => { upd(); set(+el.value); }); upd();
}
let reachDirty = true;
bind('iR', 'oR', v => v.toFixed(1) + ' m', v => { venue.zone.radius = v; reachDirty = true; });
bind('iMax', 'oMax', v => v >= 30 ? 'no limit' : String(v), v => { venue.allocation.maxPerPerson = v >= 30 ? null : v; });
bind('iSp', 'oSp', v => v.toFixed(2) + ' m', v => { venue.allocation.convergeSpread = v; });
scene.fog.far = 80 - 40 * haze;
const NIGHT_SKY = new THREE.Color(0x05070d), DAY_SKY = new THREE.Color(0xa9c9e8), tint = new THREE.Color();
function setDay(d) {                    // lighting, sky, floor and truss for the time of day
  day = d; if (typeof dayLabel === 'function') dayLabel(); tint.copy(NIGHT_SKY).lerp(DAY_SKY, d);
  renderer.setClearColor(tint, 1); scene.fog.color.copy(tint); scene.fog.far = (80 - 40 * haze) + 70 * d; sheet.style.background = '#' + tint.getHexString();
  ambient.intensity = 0.9 + 0.9 * d; sun.intensity = 0.35 + 1.25 * d;
  if (ground === 'dark') floorMesh.material.color.copy(new THREE.Color(0x0b1018).lerp(new THREE.Color(0x8a949c), d));
  else floorMesh.material.color.set(GROUNDS[ground].night).lerp(new THREE.Color(0xffffff), d);   // the texture is multiplied by this
  grid.material.transparent = true; grid.material.opacity = (1 - 0.65 * d) * (ground === 'dark' ? 1 : ground === 'sand' ? 0.07 : 0.18);
  trussMat.color.copy(new THREE.Color(0x6d7a8f).lerp(new THREE.Color(0x2e3846), d)); edgeMat.color.copy(new THREE.Color(0x3a4d6b).lerp(new THREE.Color(0x1d2a3c), d));
}
$('sGround').addEventListener('change', e => setGround(e.target.value));
const bDay = $('bDay'); let dayGoal = null;
function dayLabel() { const n = day < 0.5; bDay.innerHTML = n ? '&#9790; Night' : '&#9728; Day'; bDay.setAttribute('aria-pressed', !n); }
bDay.addEventListener('click', () => { dayGoal = day < 0.5 ? 1 : 0; });          // glides to day or to night in about 2 s
$('iDay').addEventListener('input', () => { dayGoal = null; });
bind('iDay', 'oDay', v => v === 0 ? 'Night' : v === 1 ? 'Day' : v < 0.5 ? 'Dusk' : 'Morning', setDay);
setGround('sand');
function applyDance() {                 // the slider acts at once: that share of the people dances, the rest walks on
  for (const p of people) {
    if (p.roll < danceShare) { if (!p.dancing && !(p.danceIn > 0)) p.danceIn = rnd(0.2, 2.5); }
    else { p.danceIn = 0; if (p.dancing) { p.dancing = false; p.pause = 0; } }
  }
}
bind('iDance', 'oDance', v => v === 0 ? 'off' : Math.round(v * 100) + '%', v => { danceShare = v; applyDance(); });
bind('iCalm', 'oCalm', v => v === 0 ? 'off (fastest)' : Math.round(v * 100) + '%', v => { venue.motion.calm = v; });
bind('iSpeed', 'oSpeed', v => v.toFixed(1) + 'x', v => { engine.show.speed = v; });
const iPeople = $('iPeople');
const pipsEl = $('pips'), crowdEl = $('crowd'), PIPS = 30;
for (let i = 0; i < PIPS; i++) { const e = document.createElement('i'); e.style.setProperty('--c', `hsl(${(i * 12 + 4) % 360},92%,58%)`); e.style.setProperty('--i', i); pipsEl.appendChild(e); }   // one figure per person, each in its own colour
const pips = [...pipsEl.children]; let shownN = -1;
function paintPeople() {
  const n = +iPeople.value;
  iPeople.style.setProperty('--p', (n / iPeople.max * 100) + '%');
  const out = $('oPeople'); out.textContent = n;
  pips.forEach((e, i) => {
    const on = i < n; if (on && !e.classList.contains('on') && shownN >= 0) { e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); e.style.animationDelay = Math.min(0.5, Math.max(0, i - shownN) * 0.012) + 's'; }
    e.classList.toggle('on', on);
  });
  $('cZero').classList.toggle('on', n === 0); crowdEl.setAttribute('aria-valuenow', n);
  if (n !== shownN && shownN >= 0) { out.style.setProperty('--flash', n > 0 ? `hsl(${((n - 1) * 12 + 4) % 360},92%,62%)` : '#fff'); out.classList.remove('bump'); void out.offsetWidth; out.classList.add('bump'); if (navigator.vibrate) { try { navigator.vibrate(6); } catch (e) {} } }
  shownN = n;
  $('bMinus').disabled = n <= +iPeople.min; $('bPlus').disabled = n >= +iPeople.max;
}
function setPeople(n) { iPeople.value = Math.max(+iPeople.min, Math.min(+iPeople.max, n)); iPeople.dispatchEvent(new Event('input')); }
const ppEl = document.querySelector('.pp');
function burst(e, colour) {              // a ripple and a few coloured sparks where you press
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = ppEl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const rp = document.createElement('span'); rp.className = 'ripple'; rp.style.setProperty('--x', x + 'px'); rp.style.setProperty('--y', y + 'px'); ppEl.appendChild(rp); setTimeout(() => rp.remove(), 600);
  for (let k = 0; k < 7; k++) {
    const sp = document.createElement('span'), a = Math.random() * 6.283, d = 26 + Math.random() * 36; sp.className = 'spark';
    sp.style.setProperty('--x', x + 'px'); sp.style.setProperty('--y', y + 'px'); sp.style.setProperty('--dx', Math.cos(a) * d + 'px'); sp.style.setProperty('--dy', Math.sin(a) * d + 'px');
    sp.style.setProperty('--c', `hsl(${Math.floor(Math.random() * 360)},95%,62%)`); ppEl.appendChild(sp); setTimeout(() => sp.remove(), 750);
  }
}
ppEl.addEventListener('pointerdown', e => { if (e.target.closest('.st, .crowd')) burst(e); });
// press on a figure to set that many people; keep the button down and drag to scrub; arrow keys work too
function crowdAt(e) { const r = pipsEl.getBoundingClientRect(); return Math.max(1, Math.min(PIPS, Math.ceil((e.clientX - r.left) / r.width * PIPS))); }
let scrubbing = false;
crowdEl.addEventListener('pointerdown', e => { if (e.target.id === 'cZero') { setPeople(0); return; } scrubbing = true; crowdEl.setPointerCapture(e.pointerId); setPeople(crowdAt(e)); });
function fisheye(cx) {                  // the figures near the finger or pointer grow and lift, like a dock
  const r = pipsEl.getBoundingClientRect(), w = r.width / PIPS;
  pips.forEach((p, i) => {
    if (cx === null) { p.style.transform = ''; return; }
    const d = ((r.left + (i + 0.5) * w) - cx) / w, k = Math.exp(-(d * d) / 5);
    p.style.transform = k > 0.02 ? `translateY(${(-3 * k).toFixed(1)}px) scale(${(1 + 0.38 * k).toFixed(2)})` : '';
  });
}
crowdEl.addEventListener('pointermove', e => {
  const r = pipsEl.getBoundingClientRect(), inside = e.clientX >= r.left - 6 && e.clientX <= r.right + 6, n = inside ? crowdAt(e) : 0;
  pips.forEach((p, i) => { p.classList.toggle('pre', n > 0 && i < n && !scrubbing); });
  fisheye(inside || scrubbing ? e.clientX : null);
  if (scrubbing) { if (e.clientX < r.left) setPeople(0); else setPeople(crowdAt(e)); }
});
const endScrub = () => { scrubbing = false; fisheye(null); };
crowdEl.addEventListener('pointerup', endScrub); crowdEl.addEventListener('pointercancel', endScrub);
crowdEl.addEventListener('pointerleave', () => { if (!scrubbing) { pips.forEach(p => p.classList.remove('pre')); fisheye(null); } });
crowdEl.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); setPeople(+iPeople.value + d); } else if (e.key === 'Home') setPeople(0); else if (e.key === 'End') setPeople(PIPS); });
for (const [id, d] of [['bMinus', -1], ['bPlus', 1]]) {                     // press once for one step; hold to keep going
  let t1 = null, t2 = null; const stop = () => { clearTimeout(t1); clearInterval(t2); };
  $(id).addEventListener('pointerdown', e => { e.preventDefault(); setPeople(+iPeople.value + d); t1 = setTimeout(() => { t2 = setInterval(() => setPeople(+iPeople.value + d), 110); }, 380); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $(id).addEventListener(ev, stop);
  $(id).addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPeople(+iPeople.value + d); } });
}
function exitPoint(p) {                  // the nearest edge of the floor, a little outside it
  const d = [[p.x - floor.minX, 0], [floor.maxX - p.x, 1], [p.y - floor.minY, 2], [floor.maxY - p.y, 3]].sort((a, b) => a[0] - b[0])[0][1];
  return d === 0 ? [floor.minX - 1.6, p.y] : d === 1 ? [floor.maxX + 1.6, p.y] : d === 2 ? [p.x, floor.minY - 1.6] : [p.x, floor.maxY + 1.6];
}
iPeople.addEventListener('input', () => {                        // more people: they walk in from the edges one by one; fewer: the ones nearest to an edge walk out
  const n = +iPeople.value;
  if (!walking) {                                               // nobody walks, so change at once
    arrivals.length = 0; queueIn.length = 0;
    while (people.length < n) addPerson();
    while (people.length > n) removePerson(people[people.length - 1]);
    paintPeople(); return;
  }
  const here = people.filter(p => !p.out);                       // people who are on their way out by chance are replaced by arrivals, so they still count
  let need = n - (here.length + queueIn.length + arrivals.length);
  if (need > 0) {
    const gone = people.filter(p => p.out);                      // somebody who was on the way out turns round
    for (const p of gone) { if (need <= 0) break; p.out = false; p.leaving = false; p.wx = rnd(bounds.x0, bounds.x1); p.wy = rnd(bounds.y0, bounds.y1); need--; }
    let t = queueIn.length ? Math.max(...queueIn.map(q => q.t)) : 0;
    while (need-- > 0) queueIn.push({ t: t += rnd(0.15, 0.45), goal: null });       // a new person about every third of a second
  } else if (need < 0) {
    let k = -need;
    while (k > 0 && queueIn.length) { queueIn.pop(); k--; }
    while (k > 0 && arrivals.length) { arrivals.pop(); k--; }
    here.sort((a, b) => (b.leaving ? 1 : 0) - (a.leaving ? 1 : 0) || Math.min(a.x - floor.minX, floor.maxX - a.x, a.y - floor.minY, floor.maxY - a.y) - Math.min(b.x - floor.minX, floor.maxX - b.x, b.y - floor.minY, floor.maxY - b.y));
    for (const p of here.slice(0, k)) { p.out = true; p.leaving = false; p.dancing = false; p.danceIn = 0; p.pause = 0; p.speed = rnd(1.8, 2.6); [p.wx, p.wy] = exitPoint(p); }
  }
  paintPeople();
});
$('kZone').addEventListener('change', () => { if (!$('kZone').checked) rings.forEach(r => { r.visible = false; }); });
$('kCams').addEventListener('change', () => { camGroup.visible = $('kCams').checked; });
$('kWalk').addEventListener('change', () => { walking = $('kWalk').checked; });
/* The scenario buttons use the same walking in and out: the surplus walks off at the nearest edge, new people walk in from the edges
   and walk to the spots of the scenario (one person, two, a group with a loner), then carry on walking around. */
const GROUP = [[-7.5, -1], [5, -1], [6.2, 0.4], [4.4, 1.2], [6.6, -1.6], [5.4, 2.2]];
function scenarioWalk(n, goals) {
  setPeople(n);
  if (!goals) return;
  const left = goals.slice(), free = people.filter(p => !p.out);
  while (left.length && free.length) {                                 // the person who is nearest to a spot takes it
    let bi = 0, bg = 0, bd = Infinity;
    free.forEach((p, i) => left.forEach((g, k) => { const d = Math.hypot(p.x - g[0], p.y - g[1]); if (d < bd) { bd = d; bi = i; bg = k; } }));
    const p = free.splice(bi, 1)[0], g = left.splice(bg, 1)[0];
    p.wx = g[0]; p.wy = g[1]; p.pause = 0; p.dancing = false; p.danceIn = 0; p.leaving = false; p.speed = Math.max(p.speed, 0.9);
  }
  for (const q of queueIn) if (!q.goal && left.length) q.goal = left.shift();      // the ones who still have to walk in get the other spots
}
const walkOr = (instant, n, goals) => () => { if (walking) scenarioWalk(n, goals); else instant(); };
/* on a computer or a wide tablet the five scenario buttons are one big strip over both columns of settings; on a phone they stay in the People block */
{
  const strip = $('scen'), home = strip.parentNode, side = document.querySelector('.side');
  const mq = matchMedia('(min-width:861px) and (min-height:520px), (min-width:600px) and (min-height:560px)');
  const place = () => { if (mq.matches) { side.prepend(strip); strip.classList.add('big'); } else { home.prepend(strip); strip.classList.remove('big'); } };
  place(); mq.addEventListener ? mq.addEventListener('change', place) : mq.addListener(place);
}
$('bNobody').addEventListener('click', walkOr(scenarios.nobody, 0)); $('bAlone').addEventListener('click', walkOr(scenarios.alone, 1, [[-1, 0.5]])); $('bTwo').addEventListener('click', walkOr(scenarios.two, 2, [[-1.2, 0], [1.2, 0.5]]));
$('bGroup').addEventListener('click', walkOr(scenarios.group, 6, GROUP)); $('bCrowd').addEventListener('click', walkOr(scenarios.crowd, 16));
$('rHeads').textContent = engine.heads.length; $('rH').textContent = venue.truss.height.toFixed(1) + ' m'; $('rSpd').textContent = fx.panSpeed + ' and ' + fx.tiltSpeed + ' deg/s';
$('sScene').innerHTML = ['playlist', ...SCENES].map(k => `<option value="${k}">${SCENE_NAMES[k]}</option>`).join('');
$('iCalm').value = venue.motion.calm ?? 0; $('iCalm').dispatchEvent(new Event('input'));
$('sMode').value = engine.show.mode; $('sScene').value = engine.show.scene || 'playlist'; $('sIdle').value = (venue.idle && venue.idle.mode) || 'park';
$('sMode').addEventListener('change', () => { engine.show.mode = $('sMode').value; });
$('sScene').addEventListener('change', () => { engine.show.scene = $('sScene').value; engine.showTime = 0; });
$('sIdle').addEventListener('change', () => { venue.idle.mode = $('sIdle').value; });
let useTracker = true;
$('kTrack').addEventListener('change', () => { useTracker = $('kTrack').checked; resetTracking(); });
const spawnWatcher = {};

/* ---------- tracker bookkeeping: which track belongs to which person ---------- */
let assoc = new Map(), lastTid = new Map(), switches = 0, errAvg = null, missNow = 0;
function resetTracking() { lastTid.clear(); switches = 0; errAvg = null; }
function associate(tracked) {
  assoc = new Map(); missNow = 0; const taken = new Set();
  const pairs = [];
  for (const p of people) for (const t of tracked) { const d = Math.hypot(t.x - p.x, t.y - p.y); if (d < 0.8) pairs.push([d, p, t]); }
  pairs.sort((a, b) => a[0] - b[0]);
  const donePerson = new Set();
  // sticky: a person keeps the track they had as long as it is still close, so two people who stand next to each other do not flicker between numbers and colours
  for (const [d, p, t] of pairs) { if (lastTid.get(p.id) === t.id && d < 1.0 && !donePerson.has(p) && !taken.has(t.id)) { donePerson.add(p); taken.add(t.id); assoc.set(p.id, { id: t.id, d }); } }
  for (const [d, p, t] of pairs) { if (donePerson.has(p) || taken.has(t.id)) continue; donePerson.add(p); taken.add(t.id); assoc.set(p.id, { id: t.id, d }); }
  for (const p of people) {
    const a = assoc.get(p.id);
    if (!a) { missNow++; continue; }
    errAvg = errAvg === null ? a.d : errAvg + (a.d - errAvg) * 0.02;
    if (lastTid.has(p.id) && lastTid.get(p.id) !== a.id) switches++;
    lastTid.set(p.id, a.id);
  }
}

/* ---------- the engine step, with or without the cameras in between ---------- */
function stepAll(dt) {
  if (walking) walk(dt);
  const truth = people.map(p => ({ id: p.id, x: p.x, y: p.y, vx: p.vx, vy: p.vy }));
  const tracked = pipe.step(dt, truth);
  associate(useTracker ? tracked : truth.map(p => ({ id: p.id, x: p.x, y: p.y })));
  engine.step(dt, useTracker ? tracked : truth);
}

/* ---------- heatmap ---------- */
const CELL = 0.5, hmW = Math.round(fw / CELL), hmH = Math.round(fd / CELL);
const hmCanvas = document.createElement('canvas'); hmCanvas.width = hmW; hmCanvas.height = hmH;
const hmTex = new THREE.CanvasTexture(hmCanvas); hmTex.magFilter = THREE.LinearFilter; hmTex.minFilter = THREE.LinearFilter;
const hmMesh = new THREE.Mesh(new THREE.PlaneGeometry(fw, fd), new THREE.MeshBasicMaterial({ map: hmTex, transparent: true, opacity: 0.82, depthWrite: false }));
hmMesh.rotation.x = -Math.PI / 2; hmMesh.position.set((floor.minX + floor.maxX) / 2, 0.012, -(floor.minY + floor.maxY) / 2); hmMesh.visible = false; scene.add(hmMesh);
const STOPS = [[0.02, 0.04, 0.2], [0.05, 0.3, 0.6], [0.1, 0.65, 0.65], [0.95, 0.85, 0.25], [1, 1, 1]];
function cmap(t) { t = Math.max(0, Math.min(1, t)) * (STOPS.length - 1); const i = Math.min(STOPS.length - 2, Math.floor(t)), f = t - i, a = STOPS[i], b = STOPS[i + 1]; return [0, 1, 2].map(c => Math.round(255 * (a[c] + (b[c] - a[c]) * f))); }
const NONE = [140, 24, 48];
let hmMode = 'off', hmT = 0, hmMax = 1;
function heatmap() {
  const ctx = hmCanvas.getContext('2d'), img = ctx.createImageData(hmW, hmH), R = venue.zone.radius;
  const vals = new Float32Array(hmW * hmH); let max = 0;
  const spots = hmMode === 'light' ? engine.state.map((s, i) => { const h = engine.heads[i], hit = floorHit(h.pos, s.dir); if (!hit || s.dimmer < 0.02) return null; const L = Math.hypot(hit[0] - h.pos[0], hit[1] - h.pos[1], h.pos[2]); return { x: hit[0], y: hit[1], sg: Math.max(0.4, L * tanH * 0.7), w: s.dimmer }; }).filter(Boolean) : null;
  const cams = hmMode === 'cams' ? pipe.cams : null;
  for (let j = 0; j < hmH; j++) for (let i = 0; i < hmW; i++) {
    const x = floor.minX + (i + 0.5) * CELL, y = floor.maxY - (j + 0.5) * CELL;       // row 0 is the far edge (max y)
    let v = 0;
    if (hmMode === 'reach') { for (const h of engine.heads) if (Math.hypot(h.pos[0] - x, h.pos[1] - y) <= R) v++; }
    else if (hmMode === 'light') { for (const sp of spots) { const d2 = (sp.x - x) ** 2 + (sp.y - y) ** 2; v += sp.w * Math.exp(-d2 / (2 * sp.sg * sp.sg)); } }
    else if (cams) { for (const c of cams) if (inView(c, x, y)) v++; }
    vals[j * hmW + i] = v; if (v > max) max = v;
  }
  hmMax = hmMode === 'cams' ? Math.max(1, pipe.cams.length) : hmMode === 'light' ? Math.max(3, Math.ceil(max)) : Math.max(4, max);
  let zero = 0, two = 0;
  for (let k = 0; k < vals.length; k++) {
    const v = vals[k], c = (hmMode === 'light' ? v < 0.03 : v === 0) ? (hmMode === 'light' ? [6, 9, 16] : NONE) : cmap(hmMode === 'light' ? v / hmMax : (v - 0.5) / (hmMax - 0.5));
    if (v === 0) zero++; if (v >= 2) two++;
    img.data[k * 4] = c[0]; img.data[k * 4 + 1] = c[1]; img.data[k * 4 + 2] = c[2]; img.data[k * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0); hmTex.needsUpdate = true;
  const pc = n => Math.round(n / vals.length * 100) + '%';
  if (hmMode === 'reach') { $('hmLo').textContent = '0'; $('hmHi').textContent = hmMax; $('hmInfo').textContent = `${pc(zero)} out of reach`; }
  else if (hmMode === 'cams') { $('hmLo').textContent = '0'; $('hmHi').textContent = hmMax; $('hmInfo').textContent = `${pc(zero)} not seen, ${pc(two)} seen twice or more`; }
  else { $('hmLo').textContent = '0'; $('hmHi').textContent = hmMax; $('hmInfo').textContent = ''; }
  const lg = $('hmLegend').getContext('2d'), w = $('hmLegend').width;
  for (let x = 0; x < w; x++) { const c = cmap(x / (w - 1)); lg.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; lg.fillRect(x, 0, 1, 14); }
}
$('sMap').addEventListener('change', () => { hmMode = $('sMap').value; hmMesh.visible = hmMode !== 'off'; $('hmBox').hidden = hmMode === 'off'; reachDirty = true; });

/* ---------- the tracker map ---------- */
const trk = $('trk'), tctx = trk.getContext('2d'), TS = trk.width / (fw + 3);
const toT = (x, y) => [trk.width / 2 + x * TS, trk.height / 2 - y * TS];
const hexCss = n => '#' + n.toString(16).padStart(6, '0');
function drawTracker() {
  const c = tctx, rgb = a => `rgb(${a.map(v => Math.round(v * 255)).join(',')})`;
  c.fillStyle = '#0b1018'; c.fillRect(0, 0, trk.width, trk.height);
  pipe.cams.forEach((cm, k) => {
    const fp = footprint(cm, 16).map(q => toT(Math.max(floor.minX - 0.5, Math.min(floor.maxX + 0.5, q[0])), Math.max(floor.minY - 0.5, Math.min(floor.maxY + 0.5, q[1]))));
    c.fillStyle = hexCss(CAMCOL[k % CAMCOL.length]) + '14'; c.beginPath(); fp.forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); c.closePath(); c.fill();
  });
  c.strokeStyle = '#2a3a52'; c.lineWidth = 2; const a = toT(floor.minX, floor.maxY), b = toT(floor.maxX, floor.minY); c.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
  c.strokeStyle = '#1b2638'; c.lineWidth = 1; c.beginPath();
  for (let x = Math.ceil(floor.minX); x <= floor.maxX; x += 3) { const p = toT(x, 0); c.moveTo(p[0], a[1]); c.lineTo(p[0], b[1]); }
  for (let y = Math.ceil(floor.minY); y <= floor.maxY; y += 3) { const p = toT(0, y); c.moveTo(a[0], p[1]); c.lineTo(b[0], p[1]); }
  c.stroke();
  pipe.cams.forEach((cm, k) => { const p = toT(cm.pos[0], cm.pos[1]); c.fillStyle = hexCss(CAMCOL[k % CAMCOL.length]); c.fillRect(p[0] - 7, p[1] - 7, 14, 14); c.fillStyle = '#05070d'; c.font = 'bold 11px Helvetica,Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(cm.id, p[0], p[1] + 1); });
  const camIdx = Object.fromEntries(pipe.cams.map((cm, k) => [cm.id, k]));
  for (const d of pipe.detections) { const p = toT(d.x, d.y); c.fillStyle = hexCss(CAMCOL[camIdx[d.cam] % CAMCOL.length]); c.globalAlpha = 0.9; c.beginPath(); c.arc(p[0], p[1], d.truth === null ? 6 : 4, 0, 6.2832); d.truth === null ? c.stroke() : c.fill(); }
  c.globalAlpha = 1;
  for (const t of pipe.people) {
    const p = toT(t.x, t.y), col = rgb(personColour(t.id)); c.strokeStyle = col; c.lineWidth = 3; c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(p[0] + t.vx * 0.5 * TS, p[1] - t.vy * 0.5 * TS); c.stroke();
    c.fillStyle = col; c.beginPath(); c.arc(p[0], p[1], 9, 0, 6.2832); c.fill();
    c.fillStyle = '#05070d'; c.font = 'bold 12px Helvetica,Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t.id, p[0], p[1] + 1);
  }
  c.lineWidth = 2.5; c.strokeStyle = '#fff';
  for (const pr of people) { const p = toT(pr.x, pr.y); c.beginPath(); c.arc(p[0], p[1], 15, 0, 6.2832); c.stroke(); }
}

/* ---------- the DMX panel ---------- */
const chName = (() => { const m = {}; for (const [k, v] of Object.entries(fx.channels)) m[v] = k; return m; })();
const CHLABEL = { pan: 'Pan', panFine: 'Pan fine', tilt: 'Tilt', tiltFine: 'Tilt fine', dimmer: 'Dimmer', red: 'Red', green: 'Green', blue: 'Blue' };
$('dInfo').textContent = `${new Set(engine.heads.map(h => h.universe)).size} universe \u00b7 ${engine.heads.length * fx.channelCount} channels \u00b7 Art-Net \u00b7 ${venue.artnet.fps} fps`;
function selectHead(i) { selHead = i; const d = $('dBody').parentElement.closest('details'); drawDmx(true); }
$('dBody').addEventListener('click', e => { const tr = e.target.closest('tr'); if (tr) selectHead(+tr.dataset.i); });
const uni = $('dUni'), uctx = uni.getContext('2d');
uni.addEventListener('click', e => { const r = uni.getBoundingClientRect(), col = Math.floor((e.clientX - r.left) / r.width * 32), row = Math.floor((e.clientY - r.top) / r.height * 16), ch = row * 32 + col; const i = engine.heads.findIndex(h => ch >= h.offset && ch < h.offset + fx.channelCount); if (i >= 0) selectHead(i); });
function drawDmx() {
  const u = renderUniverses(engine.heads, engine.state, fx).get(0) || new Uint8Array(512);
  const rows = [];
  engine.state.forEach((s, i) => {
    const h = engine.heads[i], c = s.rgb.map(v => Math.round(Math.min(1, v * s.dimmer) * 255));
    rows.push(`<tr data-i="${i}"${i === selHead ? ' class="sel"' : ''}><td>${h.id}</td><td>${h.address}</td><td class="m">${s.mode}</td><td>${s.pan.toFixed(1)}</td><td>${s.tilt.toFixed(1)}</td><td>${Math.round(s.dimmer * 100)}%</td><td><span class="sw" style="background:rgb(${c})"></span></td></tr>`);
  });
  $('dBody').innerHTML = rows.join('');
  if (selHead >= 0) {
    const h = engine.heads[selHead], out = [];
    for (let c = 1; c <= fx.channelCount; c++) {
      const v = u[h.offset + c - 1], nm = chName[c] ? CHLABEL[chName[c]] || chName[c] : (fx.fixed && fx.fixed[c] !== undefined ? 'fixed' : 'unused');
      out.push(`<span>${h.address + c - 1}</span><span>${nm}<div class="bar2"><i style="width:${v / 255 * 100}%"></i></div></span><span>${v}</span>`);
    }
    $('dSel').innerHTML = `<p class="note">Head ${h.id} &middot; address ${h.address}</p><div class="ch">${out.join('')}</div>`;
  } else $('dSel').innerHTML = '<p class="note">Pick a head to see its channels.</p>';
  const cw = uni.width / 32, ch = uni.height / 16;
  uctx.fillStyle = '#0b1018'; uctx.fillRect(0, 0, uni.width, uni.height);
  for (let k = 0; k < 512; k++) { const v = u[k]; uctx.fillStyle = `rgb(${v},${v},${v})`; uctx.fillRect((k % 32) * cw + 1, Math.floor(k / 32) * ch + 1, cw - 2, ch - 2); }
  if (selHead >= 0) { const h = engine.heads[selHead]; uctx.strokeStyle = '#e6a23c'; uctx.lineWidth = 2; for (let k = h.offset; k < h.offset + fx.channelCount; k++) uctx.strokeRect((k % 32) * cw + 1, Math.floor(k / 32) * ch + 1, cw - 2, ch - 2); }
}

/* ---------- frame ---------- */
const tmpV = new THREE.Vector3(), tmpC = new THREE.Color();
function draw() {
  const R = venue.zone.radius, allRings = $('kZone').checked;
  engine.state.forEach((s, i) => {
    const r = rigs[i], h = engine.heads[i];
    const d = tmpV.set(s.dir[0], s.dir[2], -s.dir[1]);          // beam direction in three.js axes
    r.body.position.copy(W(h.pos[0], h.pos[1], h.pos[2])).addScaledVector(d, 0.2);
    r.body.quaternion.setFromUnitVectors(DOWN, d);
    r.lens.position.copy(W(h.pos[0], h.pos[1], h.pos[2])).addScaledVector(d, 0.42); r.lens.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().negate());
    const hit = floorHit(h.pos, s.dir), L = hit ? Math.hypot(hit[0] - h.pos[0], hit[1] - h.pos[1], hit[2] - h.pos[2]) : 16;
    tmpC.setRGB(s.rgb[0] * s.dimmer, s.rgb[1] * s.dimmer, s.rgb[2] * s.dimmer);
    r.lens.material.color.copy(tmpC);
    const on = s.dimmer > 0.02;
    r.beam.visible = on;
    r.beam.position.copy(W(h.pos[0], h.pos[1], h.pos[2])).addScaledVector(d, 0.42);
    r.beam.quaternion.setFromUnitVectors(DOWN, d); r.beam.scale.set(L * tanH, L, L * tanH);
    const bk = 1 - 0.65 * day; r.beam.material.uniforms.uColor.value.setRGB(s.rgb[0] * s.dimmer * bk, s.rgb[1] * s.dimmer * bk, s.rgb[2] * s.dimmer * bk); r.beam.material.uniforms.uHaze.value = haze * (1 - 0.5 * day);
    r.halo.visible = on; if (on) { r.halo.position.copy(r.lens.position); const sc = 0.5 + 1.6 * haze; r.halo.scale.set(sc, sc, 1); r.halo.material.color.copy(tmpC); r.halo.material.opacity = (0.5 + 0.5 * haze) * (1 - 0.65 * day); }
    r.spot.visible = !!hit && on;
    if (hit) { r.spot.position.set(hit[0], 0.03, -hit[1]); const sc = Math.max(0.35, L * tanH * 1.5); r.spot.scale.set(sc, sc, sc); r.spot.material.color.copy(tmpC); r.spot.material.opacity = 0.9 * (1 - 0.6 * day); }
    const z = rings[i], onR = allRings || hoverHead === i || selHead === i;
    z.visible = onR; if (onR) { z.scale.set(R, 1, R); z.material.opacity = (hoverHead === i || selHead === i) ? 0.9 : 0.3; z.material.color.setHex(selHead === i ? 0xe6a23c : 0x4a78c8); }
  });
  const lastPersonT = personT; personT = performance.now();
  for (const p of people) {
    const m = personMeshes.get(p.id); if (!m) continue;
    const a = assoc.get(p.id), tid = a ? a.id : null;
    if (tid !== m.tid) {                                         // a new track number: new colour and number, so you see it
      m.tid = tid;
      const c = tid === null ? [0.35, 0.37, 0.4] : personColour(tid); m.col.setRGB(c[0], c[1], c[2]);
      m.mat.color.copy(m.col).multiplyScalar(0.55); m.ring.material.color.copy(m.col);
      drawLabel(m.label.userData.c, tid === null ? '-' : tid); m.label.material.map.needsUpdate = true;
    }
    const pr = engine.persons.find(q => q.id === tid);
    m.g.position.set(p.x, 0, -p.y);
    const sp = Math.hypot(p.vx, p.vy), dtp = Math.min(0.1, (personT - lastPersonT) / 1000);   // walk cycle: legs and arms swing, the person turns towards where they go
    if (sp > 0.05) { m.face += Math.atan2(Math.sin(Math.atan2(p.vx, -p.vy) - m.face), Math.cos(Math.atan2(p.vx, -p.vy) - m.face)) * Math.min(1, dtp * 8); m.phase += sp * dtp * 4.5; }
    const amp = Math.min(1, sp / 1.0) * 0.55, sw = Math.sin(m.phase) * amp;
    m.g.rotation.y = m.face; m.legs[0].rotation.x = sw; m.legs[1].rotation.x = -sw; m.arms[0].rotation.x = -sw * 0.8; m.arms[1].rotation.x = sw * 0.8;
    m.body.position.y = Math.abs(Math.sin(m.phase)) * 0.035 * Math.min(1, sp);
    m.body.rotation.set(0, 0, 0); m.body.position.x = 0; for (const a of m.arms) a.rotation.z = 0; for (const l of m.legs) l.rotation.z = 0;
    if (p.dancing && p.pause > 0) {                                 // dancing: three styles, on the beat (120 bpm), each person a little out of step
      const q = performance.now() / 1000 * Math.PI * 4 + m.dph, e = 0.5 - 0.5 * Math.cos(q), w = Math.sin(q / 2), [aL, aR] = m.arms, [lL, lR] = m.legs;
      if (m.style === 0) {                                          // arms pumping up
        aL.rotation.z = -(1.3 + 1.5 * e); aR.rotation.z = 1.3 + 1.5 * (1 - e); aL.rotation.x = aR.rotation.x = 0;
        lL.rotation.x = 0.35 * Math.max(0, w); lR.rotation.x = 0.35 * Math.max(0, -w); m.body.position.y = 0.07 * e; m.body.rotation.z = 0.07 * w;
      } else if (m.style === 1) {                                   // swaying hips and swinging arms
        m.body.rotation.z = 0.16 * w; m.body.position.x = 0.07 * w; aL.rotation.z = -(0.9 + 0.8 * w); aR.rotation.z = 0.9 + 0.8 * Math.sin(q / 2 + 1);
        aL.rotation.x = aR.rotation.x = 0; lL.rotation.z = -0.08 + 0.1 * w; lR.rotation.z = 0.08 + 0.1 * w; lL.rotation.x = lR.rotation.x = 0; m.body.position.y = 0.035 * e;
      } else {                                                      // disco: one arm up, twisting, knees bending
        aR.rotation.z = 2.5 + 0.2 * Math.sin(q); aR.rotation.x = 0; aL.rotation.z = -0.55; aL.rotation.x = 0.5; m.body.rotation.y = 0.4 * w;
        lL.rotation.x = 0.3 * Math.max(0, w); lR.rotation.x = 0.3 * Math.max(0, -w); m.body.position.y = 0.05 * e;
      }
    }
    const e = Math.min(0.55, (pr ? pr.beams : 0) * 0.09); m.mat.emissive.setRGB(m.col.r * e, m.col.g * e, m.col.b * e);
    m.ring.material.opacity = (0.2 + Math.min(0.6, (pr ? pr.beams : 0) * 0.1)) * (1 - 0.7 * day);
  }
  setCamera(); renderer.render(scene, camera);
}
let last = 0, statT = 0, trkT = 0, dmxT = 0, hmT2 = 0, stopped = /[?&]stop/.test(location.search);
function updateStats() {
  const ps = engine.persons, st = engine.state;
  $('sPeople').textContent = people.length;
  // the number shown is the number you asked for; it only follows the real count when nobody is on the way in or out (scenario buttons, double-click, right-click)
  if (document.activeElement !== iPeople && +iPeople.value !== people.length && !queueIn.length && !arrivals.length && !people.some(p => p.out || p.leaving)) { iPeople.value = Math.min(+iPeople.max, people.length); paintPeople(); }
  $('sLit').textContent = st.filter(s => s.target !== null).length + ' of ' + st.length;
  $('sLocked').textContent = st.filter(s => s.mode === 'locked' || s.mode === 'nearest').length;
  $('sShared').textContent = st.filter(s => s.mode === 'spread').length;
  $('sParked').textContent = st.filter(s => s.mode === 'parked').length;
  $('sNow').textContent = engine.showing ? SCENE_NAMES[engine.scene] : (engine.show.mode === 'auto' ? 'People' : engine.show.mode === 'show' ? '-' : 'People');
  $('tErr').textContent = errAvg === null ? '-' : errAvg.toFixed(2) + ' m';
  $('tMiss').textContent = useTracker ? `${missNow} of ${people.length}` : 'tracker is off';
  $('tSw').textContent = useTracker ? String(switches) : '-';
}
function panels(dt) {
  trkT += dt; if (trkT > 0.1) { trkT = 0; drawTracker(); }
  dmxT += dt; if (dmxT > 0.15) { dmxT = 0; drawDmx(); }
  hmT2 += dt; if (hmMode !== 'off' && (reachDirty || (hmMode === 'light' && hmT2 > 0.2))) { hmT2 = 0; reachDirty = false; heatmap(); }
}

/* Play: the most heads per person and the colours move by themselves, so you see how the rig reacts. */
let playing = false, playT = 0, hue = 0;
const bPlay = $('bPlay'), hueDot = $('hueDot');
function setSlider(id, v) { const el = $(id); el.value = v; el.dispatchEvent(new Event('input')); }
function playSet(on) {
  playing = on; bPlay.classList.toggle('on', on); bPlay.setAttribute('aria-pressed', on); $('pIcon').innerHTML = on ? '&#10074;&#10074;' : '&#9654;'; $('pTxt').textContent = on ? 'Pause' : 'Play';
}
bPlay.addEventListener('click', () => playSet(!playing));
$('iMax').addEventListener('pointerdown', () => { if (playing) playSet(false); });
function dayTick(dt) {
  if (dayGoal === null) return;
  const v = +$('iDay').value, d = dayGoal - v, step = dt * 0.5;
  const nv = Math.abs(d) <= step ? dayGoal : v + Math.sign(d) * step; const g = dayGoal;
  setSlider('iDay', nv); dayGoal = Math.abs(d) <= step ? null : g;
}
function playTick(dt) {
  dayTick(dt);
  if (!playing) return;
  playT += dt; hue = (hue + dt * 360 / 120) % 360; setHueShift(hue); hueDot.style.left = (hue / 360 * 100) + '%';
  setSlider('iMax', Math.round(2 + 6 * (0.5 - 0.5 * Math.cos(playT * 2 * Math.PI / 22))));                           // 2 .. 8 heads, 22 s round trip
}
function frame(ts) {
  const dt = Math.min(0.05, last ? (ts - last) / 1000 : 0.016); last = ts;
  if (!stopped && dt > 0) { playTick(dt); stepAll(dt); }
  if (dt > 0) driftTick(dt);
  draw(); panels(dt);
  statT += dt; if (statT > 0.25) { statT = 0; updateStats(); }
  requestAnimationFrame(frame);
}
{ const b = $('vDrift'); b.classList.toggle('on', drift.on);
  b.addEventListener('click', () => { if (drift.on) { driftHold(0); drift.on = false; } else { drift.on = true; drift.ph = 0; drift.ramp = 0; drift.wait = 0; } b.classList.toggle('on', drift.on); }); }
resize(); scatter(12); paintPeople(); applyDance(); playSet(true); drawDmx(); drawTracker();
window.__wb = { playSet, playTick, engine, pipe, get people() { return people; }, scenarios, get switches() { return switches; }, get missNow() { return missNow; },
  step(n, dt = 1 / 30) { for (let i = 0; i < n; i++) stepAll(dt); draw(); updateStats(); drawTracker(); drawDmx(); if (hmMode !== 'off') heatmap(); },
  setMap(m) { $('sMap').value = m; $('sMap').dispatchEvent(new Event('change')); }, openAll() { document.querySelectorAll('details').forEach(d => { d.open = true; }); },
  stop() { stopped = true; }, draw, cam, drift, driftTick, selectHead,
  headsInView() { camera.updateMatrixWorld(); return engine.heads.filter(h => { const v = W(h.pos[0], h.pos[1], h.pos[2]).project(camera); return Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1; }).length; } };
requestAnimationFrame(frame);
