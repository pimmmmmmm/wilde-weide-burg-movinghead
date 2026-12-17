// Pan and tilt for a hanging moving head, and back again.
//
// Conventions (change them in config/venue.json, not here):
//  - azimuth is the compass angle of the beam on the floor, atan2(dy, dx), in degrees
//  - nadir is the angle between the beam and straight down: 0 is straight down, 90 is level
//  - DMX pan  = panZero  + panDir  * (azimuth - mountYaw)       in degrees, 0 .. panRange
//  - DMX tilt = tiltZero + tiltDir * nadir                      in degrees, 0 .. tiltRange
// A head can reach the same spot with (azimuth, nadir) or with (azimuth + 180, -nadir).
// aimAngles looks at both, and at every 360 degree wrap of the pan, and takes the quickest one.

export const DEG = Math.PI / 180;

export function hypot2(dx, dy) { return Math.sqrt(dx * dx + dy * dy); }

function wrapCandidates(base, range) {
  const out = [];
  let v = base - Math.floor(base / 360) * 360;           // 0 .. 360
  for (; v <= range + 1e-9; v += 360) out.push(v);
  return out;
}

/** The pan and tilt (in DMX degrees) that put the beam of a head on a point. current = { pan, tilt } picks the quickest solution. */
export function aimAngles(headPos, target, fx, current) {
  const dx = target[0] - headPos[0], dy = target[1] - headPos[1], dz = target[2] - headPos[2];
  const horiz = hypot2(dx, dy);
  const nadir = Math.atan2(horiz, -dz) / DEG;               // 0 .. 180
  const az = horiz < 1e-3 && current ? null : Math.atan2(dy, dx) / DEG;
  const cands = [];
  const sides = [[az, nadir], [az === null ? null : az + 180, -nadir]];
  for (const [a, n] of sides) {
    const tilt = fx.tiltZero + fx.tiltDir * n;
    if (tilt < -1e-9 || tilt > fx.tiltRange + 1e-9) continue;
    if (a === null) { cands.push({ pan: current.pan, tilt }); continue; }
    const base = fx.panZero + fx.panDir * (a - fx.mountYaw);
    for (const pan of wrapCandidates(base, fx.panRange)) cands.push({ pan, tilt });
  }
  if (!cands.length) {                                       // target out of reach: clamp the closest side
    const a = az === null ? 0 : az;
    const pan = clamp(fx.panZero + fx.panDir * (a - fx.mountYaw), 0, fx.panRange);
    return { pan, tilt: clamp(fx.tiltZero + fx.tiltDir * nadir, 0, fx.tiltRange), ok: false };
  }
  let best = cands[0], bestT = Infinity;
  for (const c of cands) {
    const t = current ? Math.max(Math.abs(c.pan - current.pan) / fx.panSpeed, Math.abs(c.tilt - current.tilt) / fx.tiltSpeed) : 0;
    if (t < bestT) { bestT = t; best = c; }
  }
  return { pan: best.pan, tilt: best.tilt, ok: true };
}

/** Unit vector of the beam for a pan and tilt (DMX degrees). The reverse of aimAngles. */
export function beamDirection(pan, tilt, fx) {
  const az = (fx.mountYaw + fx.panDir * (pan - fx.panZero)) * DEG;
  const n = fx.tiltDir * (tilt - fx.tiltZero) * DEG;
  return [Math.sin(n) * Math.cos(az), Math.sin(n) * Math.sin(az), -Math.cos(n)];
}

/** Where the beam of a head hits the floor (z = 0), or null when it points up. */
export function floorHit(headPos, dir) {
  if (dir[2] >= -1e-6) return null;
  const t = -headPos[2] / dir[2];
  return [headPos[0] + dir[0] * t, headPos[1] + dir[1] * t, 0];
}

export function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
