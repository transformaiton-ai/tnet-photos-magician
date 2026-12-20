'use strict';
/* Minimal pure-JS JPEG EXIF reader: DateTimeOriginal + GPS. No deps. */
function parseExif(buf) {
  const out = { date: null, lat: null, lon: null };
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return out;
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xFF) break;
    const marker = buf[off + 1], len = buf.readUInt16BE(off + 2);
    if (marker === 0xE1 && buf.toString('ascii', off + 4, off + 10) === 'Exif\0\0')
      return parseTiff(buf, off + 10);
    if (marker === 0xDA) break;
    off += 2 + len;
  }
  return out;
}
function parseTiff(buf, base) {
  const out = { date: null, lat: null, lon: null };
  const le = buf.toString('ascii', base, base + 2) === 'II';
  const u16 = o => le ? buf.readUInt16LE(base + o) : buf.readUInt16BE(base + o);
  const u32 = o => le ? buf.readUInt32LE(base + o) : buf.readUInt32BE(base + o);
  const i32 = o => le ? buf.readInt32LE(base + o) : buf.readInt32BE(base + o);
  function entries(ifdOff) {
    const map = {}; if (!ifdOff || base + ifdOff + 2 > buf.length) return map;
    const n = u16(ifdOff);
    for (let i = 0; i < n; i++) { const e = ifdOff + 2 + i * 12;
      if (base + e + 12 > buf.length) break;
      map[u16(e)] = { type: u16(e + 2), count: u32(e + 4), valueOff: e + 8, raw: u32(e + 8) }; }
    return map;
  }
  const typeSize = { 1:1, 2:1, 3:2, 4:4, 5:8, 7:1, 9:4, 10:8 };
  function dataOff(ent) { const size = (typeSize[ent.type] || 1) * ent.count;
    return size <= 4 ? ent.valueOff : ent.raw; }
  function ascii(ent) { if (!ent) return null; const o = dataOff(ent);
    return buf.toString('ascii', base + o, base + o + ent.count).replace(/\0.*$/, '').trim(); }
  function rationals(ent) { if (!ent) return null; const o = dataOff(ent), vals = [];
    for (let i = 0; i < ent.count; i++) { const num = u32(o + i * 8), den = u32(o + i * 8 + 4);
      vals.push(den ? num / den : 0); } return vals; }
  try {
    const ifd0 = entries(u32(4));
    let raw = ascii(ifd0[306]);
    if (ifd0[34665]) { const exif = entries(ifd0[34665].raw);
      raw = ascii(exif[36867]) || ascii(exif[36868]) || raw; }
    if (raw) { const m = raw.match(/(\d{4}):(\d{2}):(\d{2})[ ](\d{2}):(\d{2}):(\d{2})/);
      if (m) out.date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])); }
    if (ifd0[34853]) { const gps = entries(ifd0[34853].raw);
      const lat = rationals(gps[2]), lon = rationals(gps[4]);
      if (lat && lon && lat.length >= 3 && lon.length >= 3) {
        out.lat = lat[0] + lat[1] / 60 + lat[2] / 3600;
        out.lon = lon[0] + lon[1] / 60 + lon[2] / 3600;
        if (ascii(gps[1]) === 'S') out.lat = -out.lat;
        if (ascii(gps[3]) === 'W') out.lon = -out.lon;
        if (Math.abs(out.lat) < 1e-6 && Math.abs(out.lon) < 1e-6) out.lat = out.lon = null;
      } }
  } catch (_) {}
  return out;
}
module.exports = { parseExif };
