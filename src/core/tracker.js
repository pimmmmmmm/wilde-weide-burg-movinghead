// The camera side in JavaScript: what a camera sees of the people, how the cameras are merged and how people are tracked.
// This is the same algorithm as tracker/fusion.py. The simulator uses it with an imaginary camera model so you can see
// what the tracker makes of a crowd (missed people, noise, delay, id changes) before any camera is hung.
import { hungarian } from './hungarian.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** A camera: where it hangs, what it looks at, and its horizontal field of view in degrees. The image is 16:9. */
export function makeCamera(c) {
  const f = norm(sub(c.aim, c.pos));
  const r = norm(cross(f, [0, 0, 1]));
  const u = cross(r, f);
  const tanH = Math.tan((c.fov || 90) / 2 * Math.PI / 180);
  return { id: c.id, pos: c.pos, f, r, u, tanH, tanV: tanH * 9 / 16 };
}

/** Where a point lands in the image of a camera: x and y in -1 .. 1 (inside the image), or null when it is behind the camera. */
export function project(cam, p) {
  const v = sub(p, cam.pos), z = dot(v, cam.f);
  if (z <= 0.05) return null;
  return { x: dot(v, cam.r) / z / cam.tanH, y: dot(v, cam.u) / z / cam.tanV, depth: z };
}
/** A person standing at (x, y) is seen when the middle of the body is in the image, and the feet are not hidden by the edge. */
export function inView(cam, x, y) {
  const a = project(cam, [x, y, 0.0]), b = project(cam, [x, y, 1.0]);
  return !!a && !!b && Math.abs(a.x) < 1 && Math.abs(a.y) < 1 && Math.abs(b.x) < 1 && b.y > -1;
}
/** The four corners of the floor that a camera sees, for drawing. Rays that miss the floor stop at 'far' metres. */
export function footprint(cam, far = 30) {
  const out = [];
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const d = norm([cam.f[0] + cam.r[0] * sx * cam.tanH + cam.u[0] * sy * cam.tanV, cam.f[1] + cam.r[1] * sx * cam.tanH + cam.u[1] * sy * cam.tanV, cam.f[2] + cam.r[2] * sx * cam.tanH + cam.u[2] * sy * cam.tanV]);
    let t = d[2] < -1e-3 ? -cam.pos[2] / d[2] : far;
    if (t > far) t = far;
    out.push([cam.pos[0] + d[0] * t, cam.pos[1] + d[1] * t]);
  }
  return out;
}

function gauss(rng) { return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng()); }

/** What the cameras detect of people (truth): [{ x, y, w, cam, truth }]. A detection is the foot point on the floor, with noise
 *  that grows with distance, now and then missing, and missing more when somebody stands in front of the person. */
export function simulateDetections(people, cams, o, floor, rng = Math.random) {
  const out = [];
  for (const cam of cams) {
    for (const p of people) {
      if (!inView(cam, p.x, p.y)) continue;
      const dist = Math.hypot(p.x - cam.pos[0], p.y - cam.pos[1], cam.pos[2]);
      let pd = o.detectNear + (o.detectFar - o.detectNear) * Math.min(1, Math.max(0, (dist - 6) / 14));
      for (const q of people) {                                  // somebody between the camera and this person
        if (q === p) continue;
        const dq = Math.hypot(q.x - cam.pos[0], q.y - cam.pos[1]);
        const dp = Math.hypot(p.x - cam.pos[0], p.y - cam.pos[1]);
        if (dq >= dp) continue;
        const ux = (p.x - cam.pos[0]) / dp, uy = (p.y - cam.pos[1]) / dp;
        const along = (q.x - cam.pos[0]) * ux + (q.y - cam.pos[1]) * uy, side = Math.abs(-(q.x - cam.pos[0]) * uy + (q.y - cam.pos[1]) * ux);
        if (along > 0 && side < 0.35) pd *= o.occlusion;
      }
      if (rng() > pd) continue;
      const s = o.noiseNear + o.noiseSlope * dist;
      out.push({ x: p.x + gauss(rng) * s, y: p.y + gauss(rng) * s, w: 1 / (1 + dist * 0.15) ** 2, cam: cam.id, truth: p.id });
    }
    if (rng() < o.ghosts) out.push({ x: floor.minX + rng() * (floor.maxX - floor.minX), y: floor.minY + rng() * (floor.maxY - floor.minY), w: 0.2, cam: cam.id, truth: null });
  }
  return out;
}

/** Detections of different cameras within mergeDist are one person. Two from the same camera never are. */
export function fuse(meas, mergeDist = 0.7) {
  // Camera by camera: the detections of one camera are matched one-to-one (optimally) to the people found so far.
  // A greedy match goes wrong when two people stand close together: one detection ends up with the wrong person and
  // the other detection of the same camera then becomes a ghost.
  const byCam = new Map();
  for (const m of meas) { if (!byCam.has(m.cam)) byCam.set(m.cam, []); byCam.get(m.cam).push(m); }
  const clusters = [];
  for (const list of [...byCam.values()].sort((a, b) => b.length - a.length)) {
    const free = [];
    if (clusters.length) {
      const n = list.length, k = clusters.length, cols = Math.max(n, k), big = 1e6;
      // rows <= columns: pad with dummy columns that cost 'big'
      const rowsList = n <= k ? list : null;
      if (rowsList) {
        const cost = list.map(m => Array.from({ length: cols }, (_, c) => { if (c >= k) return big; const d = Math.hypot(m.x - clusters[c].x, m.y - clusters[c].y); return d < mergeDist ? d : big; }));
        hungarian(cost).forEach((c, r) => { if (c < k && cost[r][c] < big) add(clusters[c], list[r]); else free.push(list[r]); });
      } else {
        const cost = clusters.map(c => Array.from({ length: cols }, (_, j) => { if (j >= n) return big; const d = Math.hypot(list[j].x - c.x, list[j].y - c.y); return d < mergeDist ? d : big; }));
        const taken = new Set();
        hungarian(cost).forEach((j, r) => { if (j < n && cost[r][j] < big) { add(clusters[r], list[j]); taken.add(j); } });
        list.forEach((m, j) => { if (!taken.has(j)) free.push(m); });
      }
    } else free.push(...list);
    for (const m of free) clusters.push({ x: m.x, y: m.y, w: m.w, n: 1 });
  }
  return clusters.map(c => ({ x: c.x, y: c.y, n: c.n }));
  function add(c, m) { const tw = c.w + m.w; c.x = (c.x * c.w + m.x * m.w) / tw; c.y = (c.y * c.w + m.y * m.w) / tw; c.w = tw; c.n++; }
}

/** Alpha-beta tracker with ids. A person is confirmed after confirmHits detections, and forgotten after maxAge seconds without one. */
export class Tracker {
  constructor(o = {}) {
    this.gate = o.gate ?? 1.2; this.alpha = o.alpha ?? 0.55; this.beta = o.beta ?? 0.15;
    this.dupDist = o.dupDist ?? 0.5; this.dupHits = o.dupHits ?? 15; this.crossAge = o.crossAge ?? 6; this.crossDist = o.crossDist ?? 1.0; this.maxGroup = o.maxGroup ?? 2; this.confirmHits = o.confirmHits ?? 3; this.maxAge = o.maxAge ?? 1.0; this.maxSpeed = o.maxSpeed ?? 4;
    this.tracks = []; this.next = 1;
  }
  update(dets, dt) {
    for (const t of this.tracks) { t.x += t.vx * dt; t.y += t.vy * dt; }
    const usedT = new Set(), usedD = new Set(), pairs = [];
    // People who stand or walk right next to each other: when the cameras see fewer blobs than there are people in the group,
    // the people have merged into one blob. Then the whole group moves along with the blob and every person keeps their own
    // offset inside it, so everybody still has the right number when they part again.
    const T0 = this.tracks, grp = T0.map((_, i) => i);
    const root = i => { while (grp[i] !== i) i = grp[i] = grp[grp[i]]; return i; };
    for (let a = 0; a < T0.length; a++) for (let b = a + 1; b < T0.length; b++)
      if (T0[a].confirmed && T0[b].confirmed && Math.hypot(T0[a].x - T0[b].x, T0[a].y - T0[b].y) < this.crossDist) grp[root(a)] = root(b);
    const groups = new Map(); T0.forEach((_, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
    for (const idx of groups.values()) {
      if (idx.length < 2 || idx.length > this.maxGroup) continue;      // only small groups: in a crowd everybody is near somebody
      const D = []; dets.forEach((d, j) => { if (!usedD.has(j) && idx.some(i => Math.hypot(T0[i].x - d.x, T0[i].y - d.y) < this.gate)) D.push(j); });
      if (D.length === 0 || D.length >= idx.length) continue;                          // nothing seen, or everybody has their own blob: normal matching
      const cx = idx.reduce((a, i) => a + T0[i].x, 0) / idx.length, cy = idx.reduce((a, i) => a + T0[i].y, 0) / idx.length;
      const dx = D.reduce((a, j) => a + dets[j].x, 0) / D.length - cx, dy = D.reduce((a, j) => a + dets[j].y, 0) / D.length - cy;
      // The longest known people in the group take the blobs; the others keep walking along with them unseen, for a limited time only
      // (so a ghost that keeps close to a real person cannot be kept alive for ever).
      const order = [...idx].sort((a, b) => T0[b].hits - T0[a].hits);
      order.forEach((i, rank) => {
        const t = T0[i]; t.x += this.alpha * dx; t.y += this.alpha * dy; t.vx *= 0.97; t.vy *= 0.97; usedT.add(i);
        if (rank < D.length) { t.hits++; t.missed = 0; t.hidden = false; } else { t.missed += dt; t.hidden = true; }
      });
      D.forEach(j => usedD.add(j));
    }
    const rows = [], colsIdx = [];
    T0.forEach((_, i) => { if (!usedT.has(i)) rows.push(i); }); dets.forEach((_, j) => { if (!usedD.has(j)) colsIdx.push(j); });
    if (rows.length && colsIdx.length) {
      const n = rows.length, m = colsIdx.length, big = 1e6;
      // rows <= columns for the Hungarian method: pad with dummy columns that cost 'big'
      const cols = Math.max(n, m);
      const cost = rows.map(i => Array.from({ length: cols }, (_, c) => { if (c >= m) return big; const t = T0[i], d = dets[colsIdx[c]], dd = Math.hypot(t.x - d.x, t.y - d.y); return dd > this.gate ? big : dd; }));
      const asg = hungarian(cost);
      asg.forEach((c, r) => { if (c < m && cost[r][c] < big) pairs.push([rows[r], colsIdx[c]]); });
    }
    for (const [i, j] of pairs) {
      const t = this.tracks[i], d = dets[j], rx = d.x - t.x, ry = d.y - t.y;
      usedT.add(i); usedD.add(j);
      t.x += this.alpha * rx; t.y += this.alpha * ry;
      if (dt > 1e-3) {
        t.vx += this.beta * rx / dt; t.vy += this.beta * ry / dt;
        const sp = Math.hypot(t.vx, t.vy); if (sp > this.maxSpeed) { t.vx *= this.maxSpeed / sp; t.vy *= this.maxSpeed / sp; }
      }
      t.hits++; t.missed = 0; if (t.hits >= this.confirmHits) t.confirmed = true;
    }
    // a track without a detection: when another person stands right next to it, the two were most likely merged into one blob
    // (people walking into or past each other). Then it keeps walking on its way and waits much longer, so it still has its own number when they part.
    this.tracks.forEach((t, i) => {
      if (usedT.has(i)) return;
      t.missed += dt;
      const hidden = t.confirmed && this.tracks.some(o => o !== t && o.confirmed && Math.hypot(o.x - t.x, o.y - t.y) < this.crossDist);
      t.hidden = hidden; if (hidden) t.hiddenFor = (t.hiddenFor || 0) + dt;
      const k = hidden ? 0.985 : 0.9; t.vx *= k; t.vy *= k;
    });
    dets.forEach((d, j) => { if (!usedD.has(j)) this.tracks.push({ id: this.next++, x: d.x, y: d.y, vx: 0, vy: 0, hits: 1, missed: 0, confirmed: false, born: true }); });
    this.tracks = this.tracks.filter(t => t.missed <= (t.confirmed ? (t.hidden ? this.crossAge : this.maxAge) : 0.3));
    // one person that was split in two by the cameras: a track that was only just born right next to an older one goes.
    // Two people who both have been tracked for a while are never merged, however close they stand.
    const dup = new Set();
    for (let a = 0; a < this.tracks.length; a++) for (let b = a + 1; b < this.tracks.length; b++) {
      const A = this.tracks[a], B = this.tracks[b];
      if (dup.has(A) || dup.has(B) || Math.hypot(A.x - B.x, A.y - B.y) > this.dupDist) continue;
      const young = A.hits >= B.hits ? B : A;
      if (young.hits < this.dupHits) dup.add(young);
    }
    if (dup.size) this.tracks = this.tracks.filter(t => !dup.has(t));
    return this.tracks.filter(t => t.confirmed).map(t => ({ id: t.id, x: t.x, y: t.y, vx: t.vx, vy: t.vy }));
  }
}

/** The whole chain on imaginary cameras: truth in, tracked people out, at the frame rate of the cameras and with their delay. */
export class TrackingPipeline {
  constructor(venue, rng = Math.random) {
    this.o = venue.tracking; this.floor = venue.floor; this.rng = rng;
    this.cams = (venue.cameras || []).map(makeCamera);
    this.tracker = new Tracker({ gate: this.o.gate, confirmHits: this.o.confirmHits, maxAge: this.o.maxAge });
    this.history = []; this.acc = 0; this.time = 0;
    this.people = []; this.detections = []; this.fused = [];
  }
  /** truth: [{ id, x, y }] at this moment. Returns the tracked people [{ id, x, y, vx, vy }] (the last result, between camera frames). */
  step(dt, truth) {
    this.time += dt; this.acc += dt;
    this.history.push({ t: this.time, people: truth.map(p => ({ id: p.id, x: p.x, y: p.y })) });
    while (this.history.length > 1 && this.history[1].t < this.time - 1) this.history.shift();
    const period = 1 / this.o.fps;
    while (this.acc >= period) {
      this.acc -= period;
      const want = this.time - this.o.latency;                   // the camera frame shows how things were a moment ago
      let snap = this.history[0];
      for (const h of this.history) if (h.t <= want) snap = h;
      this.detections = simulateDetections(snap.people, this.cams, this.o, this.floor, this.rng);
      this.fused = fuse(this.detections, this.o.mergeDist);
      this.people = this.tracker.update(this.fused, period);
    }
    return this.people;
  }
}
