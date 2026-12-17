// Show mode: looks for the heads that do not depend on people. Every scene gives, for every head, a point to aim at, a dimmer and a colour.
// 'playlist' goes through all scenes, with a short blackout between two scenes while the heads move to their new places.
import { DEG } from './geometry.js';

export const SCENES = ['wave', 'circle', 'curtain', 'cross', 'cathedral', 'breathe'];
export const SCENE_NAMES = { playlist: 'Playlist (all scenes)', wave: 'Wave', circle: 'Circle chase', curtain: 'Curtain', cross: 'Rotating cross', cathedral: 'Cathedral', breathe: 'Breathing ring' };

function hsv(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6), p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
}
const pulse = x => { const s = 0.5 + 0.5 * Math.sin(x); return s * s; };

/** Layout numbers of the rig, so the scenes work for any truss: centre and half size. */
function layout(heads) {
  const xs = heads.map(h => h.pos[0]), ys = heads.map(h => h.pos[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return { cx, cy, hx: Math.max(1, (Math.max(...xs) - Math.min(...xs)) / 2), hy: Math.max(1, (Math.max(...ys) - Math.min(...ys)) / 2) };
}

const scenes = {
  wave(t, h, i, n, L) {
    const nx = (h.pos[0] - L.cx) / L.hx, ny = (h.pos[1] - L.cy) / L.hy, w = t * 0.9;
    return { aim: [h.pos[0] + 3.5 * Math.sin(w + nx * 2.2), h.pos[1] + 2.6 * Math.sin(w * 0.8 + ny * 2.4 + nx), 0], dimmer: 0.75 + 0.25 * Math.sin(w * 2 + nx * 3), rgb: hsv(0.55 + 0.14 * Math.sin(w * 0.5 + nx * 1.5), 0.85, 1) };
  },
  circle(t, h, i, n, L) {
    const a = t * 0.8 + 2 * Math.PI * i / n, R = Math.min(L.hx, L.hy) * 0.85;
    return { aim: [L.cx + Math.cos(a) * R * L.hx / Math.min(L.hx, L.hy) * 0.6, L.cy + Math.sin(a) * R, 0], dimmer: 0.35 + 0.65 * pulse(a * 2 - t * 2), rgb: hsv(i / n + t * 0.04, 0.9, 1) };
  },
  curtain(t, h, i, n, L) {
    const ny = (h.pos[1] - L.cy) / L.hy, y = L.cy + L.hy * 0.9 * Math.sin(t * 0.45);
    return { aim: [h.pos[0] + 1.2 * Math.sin(t * 0.7 + ny * 3), y + 0.8 * ny, 0], dimmer: 1, rgb: hsv(0.08 + 0.1 * ny + 0.05 * Math.sin(t * 0.3), 0.8, 1) };
  },
  cross(t, h, i, n, L) {
    const th = t * 0.35, c = Math.cos(th), s = Math.sin(th), x = (h.pos[0] - L.cx) * -0.85, y = (h.pos[1] - L.cy) * -0.85;
    const d = Math.hypot(x / L.hx, y / L.hy);
    return { aim: [L.cx + x * c - y * s, L.cy + x * s + y * c, 0], dimmer: 0.8 + 0.2 * Math.sin(t * 3 + i), rgb: hsv(0.75 + 0.2 * d + t * 0.03, 0.8, 1) };
  },
  cathedral(t, h, i, n, L) {                                    // beams up and out, in a dome. Needs a little haze to look good
    const out = Math.atan2(h.pos[1] - L.cy, h.pos[0] - L.cx), az = out + 0.45 * Math.sin(t * 0.5 + i * 0.7);
    const nadir = (100 + 28 * (0.5 + 0.5 * Math.sin(t * 0.4 + i * 1.1))) * DEG;
    const D = 10;
    return { aim: [h.pos[0] + Math.cos(az) * Math.sin(nadir) * D, h.pos[1] + Math.sin(az) * Math.sin(nadir) * D, h.pos[2] - Math.cos(nadir) * D], dimmer: 0.55 + 0.45 * Math.sin(t * 0.9 + i * 0.5) ** 2, rgb: hsv(0.6 + 0.06 * Math.sin(t * 0.3 + i), 0.35, 1) };
  },
  breathe(t, h, i, n, L) {
    const k = 0.5 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.9)), r = Math.hypot((h.pos[0] - L.cx) / L.hx, (h.pos[1] - L.cy) / L.hy);
    return { aim: [L.cx + (h.pos[0] - L.cx) * k, L.cy + (h.pos[1] - L.cy) * k, 0], dimmer: 0.4 + 0.6 * pulse(t * 0.9 - r * 2.5), rgb: hsv(0.95 - 0.35 * r + 0.1 * Math.sin(t * 0.3), 0.85, 1) };
  },
};

/** The scene that plays at a time, and how far the blackout between scenes has gone. */
export function sceneAt(t, show) {
  if (show.scene && show.scene !== 'playlist' && scenes[show.scene]) return { name: show.scene, local: t, fade: 1 };
  const len = show.sceneSeconds || 16, k = Math.floor(t / len), local = t - k * len, edge = Math.min(local, len - local);
  return { name: SCENES[k % SCENES.length], local: t, fade: Math.min(1, edge / 1.2) };
}

/** One frame of the show: [{ aim: [x, y, z], dimmer, rgb }] for every head. t is show time in seconds. */
export function showFrame(t, heads, show, layoutCache) {
  const L = layoutCache || layout(heads), s = sceneAt(t, show), fn = scenes[s.name], n = heads.length;
  return heads.map((h, i) => { const f = fn(t, h, i, n, L); f.dimmer = Math.max(0, Math.min(1, f.dimmer)) * s.fade; f.scene = s.name; return f; });
}
export { layout as showLayout };
