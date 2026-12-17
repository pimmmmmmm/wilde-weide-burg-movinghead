import { clamp } from './geometry.js';

/** The heads of the rig: from the truss description, or from an explicit list. Each gets a DMX universe and start address. */
export function buildHeads(venue) {
  let list;
  if (Array.isArray(venue.heads) && venue.heads.length) {
    list = venue.heads.map((h, i) => ({ id: h.id ?? i + 1, pos: [h.x, h.y, h.z] }));
  } else {
    const t = venue.truss, out = [];
    for (let l = 0; l < t.lines; l++) {
      for (let k = 0; k < t.headsPerLine; k++) {
        out.push({ id: out.length + 1,
          pos: [t.centre[0] + (k - (t.headsPerLine - 1) / 2) * t.headSpacing,
                t.centre[1] + (l - (t.lines - 1) / 2) * t.lineSpacing,
                t.height] });
      }
    }
    list = out;
  }
  const per = venue.fixture.channelCount, perUniverse = Math.floor(512 / per);
  const base = (venue.artnet && venue.artnet.universeBase) || 0;
  list.forEach((h, i) => {
    h.index = i;
    h.universe = base + Math.floor(i / perUniverse);
    h.offset = (i % perUniverse) * per;                      // 0 based place in the universe
    h.address = h.offset + 1;                                // the DMX address to set on the fixture
  });
  return list;
}

function put16(buf, at, fine, deg, range) {
  const v = Math.round(clamp(deg / range, 0, 1) * 65535);
  buf[at] = v >> 8; if (fine) buf[fine] = v & 255;
}

/** Write the channels of one head into a universe buffer (512 bytes). state = { pan, tilt, dimmer, rgb: [r, g, b] } */
export function writeHead(buf, head, state, fx) {
  const ch = fx.channels, o = head.offset - 1;                // channel numbers are 1 based
  for (const [c, v] of Object.entries(fx.fixed || {})) buf[o + Number(c)] = v;
  put16(buf, o + ch.pan, ch.panFine ? o + ch.panFine : 0, state.pan, fx.panRange);
  put16(buf, o + ch.tilt, ch.tiltFine ? o + ch.tiltFine : 0, state.tilt, fx.tiltRange);
  const d = clamp(state.dimmer, 0, 1);
  if (ch.dimmer) buf[o + ch.dimmer] = Math.round(d * 255);
  if (ch.red) buf[o + ch.red] = Math.round(clamp(state.rgb[0], 0, 1) * 255);
  if (ch.green) buf[o + ch.green] = Math.round(clamp(state.rgb[1], 0, 1) * 255);
  if (ch.blue) buf[o + ch.blue] = Math.round(clamp(state.rgb[2], 0, 1) * 255);
}

/** One 512 byte buffer per universe for the state of all heads. */
export function renderUniverses(heads, states, fx) {
  const out = new Map();
  heads.forEach((h, i) => {
    if (!out.has(h.universe)) out.set(h.universe, new Uint8Array(512));
    writeHead(out.get(h.universe), h, states[i], fx);
  });
  return out;
}
