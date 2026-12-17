/* global THREE, __VENUE__ */
import { Engine, personColour } from '../src/core/engine.js';
import { floorHit } from '../src/core/geometry.js';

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
scene.fog = new THREE.Fog(0x05070d, 30, 70);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
scene.add(new THREE.AmbientLight(0x8090b0, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 0.35); sun.position.set(-4, 12, 6); scene.add(sun);

// floor
const fw = floor.maxX - floor.minX, fd = floor.maxY - floor.minY;
const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(fw + 8, fd + 8), new THREE.MeshBasicMaterial({ color: 0x0b1018 }));
floorMesh.rotation.x = -Math.PI / 2; scene.add(floorMesh);
const grid = new THREE.GridHelper(Math.max(fw, fd) + 8, Math.round(Math.max(fw, fd) + 8), 0x1d2a3c, 0x121a26); grid.position.y = 0.005; scene.add(grid);
{ // the edge of the floor area
  const g = new THREE.BufferGeometry().setFromPoints([W(floor.minX, floor.minY, 0.01), W(floor.maxX, floor.minY, 0.01), W(floor.maxX, floor.maxY, 0.01), W(floor.minX, floor.maxY, 0.01), W(floor.minX, floor.minY, 0.01)]);
  scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x3a4d6b })));
}

// truss: lines along x through the heads, two cross trusses at the ends, four legs
{
  const xs = engine.heads.map(h => h.pos[0]), ys = engine.heads.map(h => h.pos[1]);
  const x0 = Math.min(...xs) - 1.5, x1 = Math.max(...xs) + 1.5, y0 = Math.min(...ys) - 1, y1 = Math.max(...ys) + 1, z = venue.truss.height + 0.35;
  const mat = new THREE.LineBasicMaterial({ color: 0x6d7a8f });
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
const beamGeo = new THREE.ConeGeometry(1, 1, 28, 1, true); beamGeo.translate(0, -0.5, 0);
{ const pos = beamGeo.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { const k = 1 - Math.min(1, -pos.getY(i)) * 0.9; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
  beamGeo.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
const DOWN = new THREE.Vector3(0, -1, 0);
const rigs = engine.heads.map(h => {
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.42, 14), new THREE.MeshLambertMaterial({ color: 0x20242b }));
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.36), new THREE.MeshLambertMaterial({ color: 0x20242b }));
  base.position.copy(W(h.pos[0], h.pos[1], h.pos[2] + 0.2));
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  const spot = new THREE.Mesh(new THREE.CircleGeometry(1, 36), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
  spot.rotation.x = -Math.PI / 2;
  scene.add(base, body, lens, beam, spot);
  return { body, lens, beam, spot };
});

// the rings that show the radius of a head
const ringPts = []; for (let i = 0; i <= 64; i++) ringPts.push(new THREE.Vector3(Math.cos(i / 64 * 6.2832), 0, Math.sin(i / 64 * 6.2832)));
const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
const rings = engine.heads.map(h => {
  const l = new THREE.Line(ringGeo, new THREE.LineBasicMaterial({ color: 0x4a78c8, transparent: true, opacity: 0.35 }));
  l.position.copy(W(h.pos[0], h.pos[1], 0.02)); l.visible = false; scene.add(l); return l;
});

/* ---------- people ---------- */
let people = [], nextId = 1, selected = null;
const personMeshes = new Map();
const bounds = { x0: floor.minX + 0.5, x1: floor.maxX - 0.5, y0: floor.minY + 0.5, y1: floor.maxY - 0.5 };
const rnd = (a, b) => a + Math.random() * (b - a);
function textSprite(txt) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0.55)'; x.beginPath(); x.arc(32, 32, 24, 0, 6.2832); x.fill();
  x.fillStyle = '#fff'; x.font = 'bold 30px Helvetica,Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(txt), 32, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false })); s.scale.set(0.6, 0.6, 1); return s;
}
function addPerson(x, y, id) {
  const p = { id: id ?? nextId++, x: x ?? rnd(bounds.x0, bounds.x1), y: y ?? rnd(bounds.y0, bounds.y1), vx: 0, vy: 0, wx: 0, wy: 0, speed: rnd(0.5, 1.3), pause: 0 };
  p.wx = p.x; p.wy = p.y;
  nextId = Math.max(nextId, p.id + 1);
  const col = new THREE.Color().setRGB(...personColour(p.id));
  const mat = new THREE.MeshLambertMaterial({ color: col.clone().multiplyScalar(0.55), emissive: 0x000000 });
  const g = new THREE.Group();
  const bodyM = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 1.25, 14), mat); bodyM.position.y = 0.62;
  const headM = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), mat); headM.position.y = 1.5;
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.9, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.95; hit.userData.person = p;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 28), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
  const label = textSprite(p.id); label.position.y = 2.0;
  g.add(bodyM, headM, hit, ring, label); scene.add(g);
  personMeshes.set(p.id, { g, mat, ring, col });
  people.push(p); return p;
}
function removePerson(p) {
  const m = personMeshes.get(p.id); if (m) { scene.remove(m.g); personMeshes.delete(p.id); }
  people = people.filter(q => q !== p); if (selected === p) selected = null;
}
function clearPeople() { for (const p of [...people]) removePerson(p); }
function scatter(n) { clearPeople(); for (let i = 0; i < n; i++) addPerson(); }
const scenarios = {
  alone: () => { clearPeople(); addPerson(-1, 0.5); setWalk(false); },
  two: () => { clearPeople(); addPerson(-1.2, 0); addPerson(1.2, 0.5); setWalk(false); },
  group: () => { clearPeople(); addPerson(-7.5, -1); for (const [x, y] of [[5, -1], [6.2, 0.4], [4.4, 1.2], [6.6, -1.6], [5.4, 2.2]]) addPerson(x, y); setWalk(false); },
  crowd: () => { scatter(16); setWalk(true); },
};
function walk(dt) {
  for (const p of people) {
    if (p === dragging) { p.vx = p.vy = 0; continue; }
    if (p.pause > 0) { p.pause -= dt; p.vx = p.vy = 0; continue; }
    const dx = p.wx - p.x, dy = p.wy - p.y, d = Math.hypot(dx, dy);
    if (d < 0.2) { p.wx = rnd(bounds.x0, bounds.x1); p.wy = rnd(bounds.y0, bounds.y1); p.speed = rnd(0.5, 1.3); if (Math.random() < 0.4) p.pause = rnd(0.5, 4); continue; }
    p.vx = dx / d * p.speed; p.vy = dy / d * p.speed; p.x += p.vx * dt; p.y += p.vy * dt;
  }
}
let walking = true; function setWalk(on) { walking = on; $('kWalk').checked = on; }

/* ---------- camera and pointer ---------- */
const cam = { yaw: 0.0, pitch: 0.5, r: 30, target: W(0, 0, 1.5) };
function setCamera() {
  const cp = Math.cos(cam.pitch);
  camera.position.set(cam.target.x + cam.r * Math.sin(cam.yaw) * cp, cam.target.y + cam.r * Math.sin(cam.pitch), cam.target.z + cam.r * Math.cos(cam.yaw) * cp);
  camera.lookAt(cam.target);
}
const views = { vFront: { yaw: 0, pitch: 0.5, r: 30 }, vTop: { yaw: 0, pitch: 1.5, r: 32 }, vFloor: { yaw: 0.35, pitch: 0.06, r: 13 } };
for (const k of Object.keys(views)) $(k).addEventListener('click', () => { Object.assign(cam, views[k]); for (const j of Object.keys(views)) $(j).classList.toggle('on', j === k); });
function resize() { const w = sheet.clientWidth, h = sheet.clientHeight; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
window.addEventListener('resize', resize);

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitP = new THREE.Vector3();
function setRay(e) { const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1)); ray.setFromCamera(ndc, camera); }
function floorAt(e) { setRay(e); return ray.ray.intersectPlane(plane, hitP) ? { x: hitP.x, y: -hitP.z } : null; }
function personAt(e) { setRay(e); const hits = ray.intersectObjects([...personMeshes.values()].map(m => m.g.children[2]), false); return hits.length ? hits[0].object.userData.person : null; }
let dragging = null, orbit = null, hoverHead = -1; const pointers = new Map();
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); $('hint').classList.add('gone');
  if (pointers.size > 1) { dragging = null; orbit = null; return; }
  const p = personAt(e);
  if (e.button === 2) { if (p) removePerson(p); return; }
  if (p) { dragging = p; selected = p; } else orbit = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch };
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
    let best = -1, bd = 30; const r = canvas.getBoundingClientRect();
    engine.heads.forEach((h, i) => { const v = W(h.pos[0], h.pos[1], h.pos[2]).project(camera); const d = Math.hypot((v.x * 0.5 + 0.5) * r.width - (e.clientX - r.left), (-v.y * 0.5 + 0.5) * r.height - (e.clientY - r.top)); if (d < bd) { bd = d; best = i; } });
    hoverHead = best;
  }
});
const endPointer = e => { pointers.delete(e.pointerId); if (!pointers.size) { dragging = null; orbit = null; } };
canvas.addEventListener('pointerup', endPointer); canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { hoverHead = -1; });
canvas.addEventListener('wheel', e => { e.preventDefault(); cam.r = Math.max(6, Math.min(60, cam.r * Math.exp(e.deltaY * 0.001))); }, { passive: false });
canvas.addEventListener('dblclick', e => { const f = floorAt(e); if (f && !personAt(e)) addPerson(Math.max(floor.minX, Math.min(floor.maxX, f.x)), Math.max(floor.minY, Math.min(floor.maxY, f.y))); });
window.addEventListener('keydown', e => { if ((e.key === 'Delete' || e.key === 'Backspace') && selected && document.activeElement === document.body) removePerson(selected); });

/* ---------- controls ---------- */
function bind(id, out, fmt, set) {
  const el = $(id), o = $(out);
  const upd = () => { o.textContent = fmt(+el.value); el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%'); };
  el.addEventListener('input', () => { upd(); set(+el.value); }); upd();
}
bind('iR', 'oR', v => v.toFixed(1) + ' m', v => { venue.zone.radius = v; });
bind('iSp', 'oSp', v => v.toFixed(2) + ' m', v => { venue.allocation.convergeSpread = v; });
$('kZone').addEventListener('change', () => { if (!$('kZone').checked) rings.forEach(r => { r.visible = false; }); });
$('kWalk').addEventListener('change', () => { walking = $('kWalk').checked; });
$('bAdd').addEventListener('click', () => addPerson());
$('bAlone').addEventListener('click', scenarios.alone); $('bTwo').addEventListener('click', scenarios.two);
$('bGroup').addEventListener('click', scenarios.group); $('bCrowd').addEventListener('click', scenarios.crowd);
$('rHeads').textContent = engine.heads.length; $('rH').textContent = venue.truss.height.toFixed(1) + ' m'; $('rSpd').textContent = fx.panSpeed + ' and ' + fx.tiltSpeed + ' deg/s';

/* ---------- frame ---------- */
const tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3(), tmpC = new THREE.Color();
function draw() {
  const R = venue.zone.radius;
  engine.state.forEach((s, i) => {
    const r = rigs[i], h = engine.heads[i];
    const d = tmpV.set(s.dir[0], s.dir[2], -s.dir[1]);          // beam direction in three.js axes
    r.body.position.copy(W(h.pos[0], h.pos[1], h.pos[2])).addScaledVector(d, 0.2);
    r.body.quaternion.setFromUnitVectors(DOWN, d);
    r.lens.position.copy(W(h.pos[0], h.pos[1], h.pos[2])).addScaledVector(d, 0.42); r.lens.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().negate());
    const hit = floorHit(h.pos, s.dir), L = hit ? Math.hypot(hit[0] - h.pos[0], hit[1] - h.pos[1], hit[2] - h.pos[2]) : 14;
    tmpC.setRGB(s.rgb[0] * s.dimmer, s.rgb[1] * s.dimmer, s.rgb[2] * s.dimmer);
    r.lens.material.color.copy(tmpC);
    r.beam.visible = s.dimmer > 0.02;
    r.beam.position.copy(W(h.pos[0], h.pos[1], h.pos[2])).addScaledVector(d, 0.42);
    r.beam.quaternion.setFromUnitVectors(DOWN, d); r.beam.scale.set(L * tanH, L, L * tanH);
    r.beam.material.color.copy(tmpC);
    r.spot.visible = !!hit && s.dimmer > 0.02;
    if (hit) { r.spot.position.set(hit[0], 0.03, -hit[1]); const sc = Math.max(0.15, L * tanH); r.spot.scale.set(sc, sc, sc); r.spot.material.color.copy(tmpC); }
    const z = rings[i], all = $('kZone').checked, on = all || hoverHead === i;
    z.visible = on; if (on) { z.scale.set(R, 1, R); z.material.opacity = hoverHead === i ? 0.9 : 0.3; }
  });
  for (const pr of engine.persons) {
    const m = personMeshes.get(pr.id), p = people.find(q => q.id === pr.id); if (!m || !p) continue;
    m.g.position.set(p.x, 0, -p.y);
    const e = Math.min(0.55, pr.beams * 0.09); m.mat.emissive.setRGB(m.col.r * e, m.col.g * e, m.col.b * e);
    m.ring.material.opacity = 0.2 + Math.min(0.6, pr.beams * 0.1);
  }
  setCamera(); renderer.render(scene, camera);
}
let last = 0, statT = 0, stopped = /[?&]stop/.test(location.search);
function updateStats() {
  const ps = engine.persons, st = engine.state;
  $('sPeople').textContent = ps.length;
  $('sLit').textContent = st.filter(s => s.target !== null).length + ' of ' + st.length;
  $('sLocked').textContent = st.filter(s => s.mode === 'locked' || s.mode === 'nearest').length;
  $('sShared').textContent = st.filter(s => s.mode === 'spread').length;
  const list = $('pList'); list.innerHTML = '';
  for (const p of [...ps].sort((a, b) => b.beams - a.beams).slice(0, 40)) {
    const li = document.createElement('li'), c = p.colour.map(v => Math.round(v * 255)).join(',');
    const what = p.locked > 0 ? 'alone in reach of ' + p.locked : (p.beams ? 'shared' : 'not lit now');
    li.innerHTML = `<i style="background:rgb(${c})"></i><span class="n">Person ${p.id}</span><span class="m">${p.beams} ${p.beams === 1 ? 'beam' : 'beams'}, ${what}</span>`;
    list.appendChild(li);
  }
}
function frame(ts) {
  const dt = Math.min(0.05, last ? (ts - last) / 1000 : 0.016); last = ts;
  if (!stopped) {
    if (walking) walk(dt);
    engine.step(dt, people.map(p => ({ id: p.id, x: p.x, y: p.y, vx: p.vx, vy: p.vy })));
  }
  draw();
  statT += dt; if (statT > 0.25) { statT = 0; updateStats(); }
  requestAnimationFrame(frame);
}
resize(); scenarios.crowd();
window.__wb = { engine, get people() { return people; }, scenarios, step(n, dt = 1 / 30) { for (let i = 0; i < n; i++) { if (walking) walk(dt); engine.step(dt, people.map(p => ({ id: p.id, x: p.x, y: p.y, vx: p.vx, vy: p.vy }))); } draw(); updateStats(); }, stop() { stopped = true; }, draw, cam };
requestAnimationFrame(frame);
