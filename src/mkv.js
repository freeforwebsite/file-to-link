// Reads the Matroska seek index (Cues) so a seek needs no ffprobe process.
const ID = { segment: 0x18538067, seekHead: 0x114D9B74, seek: 0x4DBB, seekId: 0x53AB, seekPos: 0x53AC,
  info: 0x1549A966, scale: 0x2AD7B1, tracks: 0x1654AE6B, entry: 0xAE, number: 0xD7, type: 0x83,
  cues: 0x1C53BB6B, point: 0xBB, time: 0xB3, positions: 0xB7, track: 0xF7, cluster: 0x1F43B675 };

function vint(b, p, keepMarker) {
  const first = b[p];
  if (!first) throw new Error('bad EBML');
  const len = Math.clz32(first) - 23;
  if (p + len > b.length) throw new Error('truncated EBML');
  let v = keepMarker ? first : first & (0xFF >> len), unknown = v === (0xFF >> len);
  for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; unknown = unknown && b[p + i] === 0xFF; }
  return { v, len, unknown: !keepMarker && unknown };
}
function header(b, p) {
  const id = vint(b, p, true), size = vint(b, p + id.len, false);
  return { id: id.v, data: p + id.len + size.len, size: size.unknown ? Infinity : size.v };
}
function* children(b, from = 0, to = b.length) {
  for (let p = from; p < to;) {
    const h = header(b, p);
    if (h.data + h.size > to) return;
    yield h; p = h.data + h.size;
  }
}
const uint = (b, h) => { let v = 0; for (let i = 0; i < h.size; i++) v = v * 256 + b[h.data + i]; return v; };
const find = (b, h, id) => { for (const c of children(b, h.data, h.data + h.size)) if (c.id === id) return c; };

// read(start, length) -> Buffer. Returns sorted keyframe times in seconds, or null.
async function keyframes(read, fileSize) {
  const get = (at, n) => read(at, Math.min(n, fileSize - at));
  const element = async at => { // whole top-level element at an absolute offset
    const h = header(await get(at, 16), 0);
    if (!(h.size < 8 * 1024 * 1024)) throw new Error('element too large');
    const b = await get(at, h.data + h.size);
    return { b, h: { ...h } };
  };
  const head = await get(0, 64 * 1024);
  const ebml = header(head, 0), seg = header(head, ebml.data + ebml.size);
  if (seg.id !== ID.segment) return null;
  const at = {};
  for (let p = seg.data; p + 16 < head.length;) {
    const h = header(head, p);
    if (h.id === ID.cluster) break;
    if (h.id === ID.info) at.info = p;
    if (h.id === ID.tracks) at.tracks = p;
    if (h.id === ID.cues) at.cues = p;
    if (h.id === ID.seekHead && h.data + h.size <= head.length) {
      for (const s of children(head, h.data, h.data + h.size)) {
        if (s.id !== ID.seek) continue;
        const i = find(head, s, ID.seekId), q = find(head, s, ID.seekPos);
        if (!i || !q) continue;
        const key = Object.keys(ID).find(k => ID[k] === uint(head, i));
        if (['info', 'tracks', 'cues'].includes(key)) at[key] ??= seg.data + uint(head, q);
      }
    }
    p = h.data + h.size;
  }
  if (at.cues === undefined) return null;
  let scale = 1e6, video;
  if (at.info !== undefined) { const { b, h } = await element(at.info); const s = find(b, h, ID.scale); if (s) scale = uint(b, s); }
  if (at.tracks !== undefined) {
    const { b, h } = await element(at.tracks);
    for (const e of children(b, h.data, h.data + h.size)) {
      if (e.id !== ID.entry) continue;
      const type = find(b, e, ID.type), num = find(b, e, ID.number);
      if (type && num && uint(b, type) === 1) { video = uint(b, num); break; }
    }
  }
  const { b, h } = await element(at.cues);
  if (h.id !== ID.cues) return null;
  const times = [];
  for (const point of children(b, h.data, h.data + h.size)) {
    if (point.id !== ID.point) continue;
    const t = find(b, point, ID.time);
    const forVideo = [...children(b, point.data, point.data + point.size)]
      .some(c => c.id === ID.positions && (video === undefined || uint(b, find(b, c, ID.track) || { data: 0, size: 0 }) === video));
    if (t && forVideo) times.push(uint(b, t) * scale / 1e9);
  }
  return times.length > 1 ? times.sort((x, y) => x - y) : null;
}

// last entry <= t
function before(times, t) {
  let lo = 0, hi = times.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (times[mid] <= t) lo = mid; else hi = mid - 1; }
  return times[lo];
}
module.exports = { keyframes, before };
