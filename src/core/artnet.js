// Minimal Art-Net: one ArtDmx packet per universe. Any Art-Net node, QLC+ or a DMX interface with Art-Net input can receive it.
export function artDmxPacket(universe, sequence, data) {
  const len = Math.max(2, data.length + (data.length & 1));   // the length must be even
  const buf = Buffer.alloc(18 + len);
  buf.write('Art-Net\0', 0, 'latin1');
  buf.writeUInt16LE(0x5000, 8);                               // OpDmx
  buf.writeUInt16BE(14, 10);                                  // protocol version
  buf[12] = sequence & 255;
  buf[13] = 0;                                                // physical port
  buf[14] = universe & 255;                                   // SubUni
  buf[15] = (universe >> 8) & 127;                            // Net
  buf.writeUInt16BE(len, 16);
  for (let i = 0; i < data.length; i++) buf[18 + i] = data[i];
  return buf;
}
