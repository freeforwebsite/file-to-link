// Range reader: aligned chunks, parallel prefetch, shared LRU cache.
const CHUNK = 512 * 1024;

class ChunkCache {
  constructor(maxBytes) { this.max = Math.max(4, Math.floor(maxBytes / CHUNK)); this.map = new Map(); }
  get(key, load) {
    let p = this.map.get(key);
    if (p) { this.map.delete(key); this.map.set(key, p); return p; }
    p = load();
    this.map.set(key, p);
    p.catch(() => this.map.delete(key));
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    return p;
  }
}

// Yields bytes [start, end] inclusive. file = { key, size, fetch(offset, limit) }
async function* readRange(cache, file, start, end, parallel) {
  const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK);
  const get = i => cache.get(`${file.key}:${i}`, () => file.fetch(i * CHUNK, CHUNK));
  const queue = [];
  let next = first, window = 1; // ramp up: short probe reads stay cheap
  for (let i = first; i <= last; i++) {
    while (next <= last && queue.length < window) {
      const p = get(next++); p.catch(() => {}); queue.push(p);
    }
    let buf = await queue.shift();
    window = Math.min(parallel, window + 1);
    const base = i * CHUNK;
    const from = Math.max(0, start - base), to = Math.min(CHUNK, end - base + 1);
    if (buf.length < to) throw new Error('Short read from Telegram');
    yield buf.subarray(from, to);
  }
}

module.exports = { ChunkCache, readRange, CHUNK };
