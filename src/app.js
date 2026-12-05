const express = require('express');
const path = require('path');
const { pipeline, Readable } = require('stream');
const { verify, sign } = require('./config');
const { ChunkCache, readRange } = require('./reader');
const media = require('./media');
const mkv = require('./mkv');

// source.getFile(id) -> { key, name, size, mime, fetch(offset, limit) } | null
function createApp(source, config) {
  const app = express();
  const cache = new ChunkCache(config.cacheMB * 1024 * 1024);
  cache.meta = new ChunkCache(24 * 1024 * 1024);
  const probes = new Map();
  const indexes = new Map();
  const active = new Map(); // viewer id -> ffmpeg process
  const localKey = sign(config.secret, 'local');
  const localUrl = id => `http://127.0.0.1:${app.locals.port || config.port}/dl/${id}/${sign(config.secret, id)}?k=${localKey}`;

  app.disable('x-powered-by');
  app.use((req, res, next) => { res.set({ 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }); next(); });
  app.use('/static', express.static(path.join(__dirname, '..', 'public')));
  app.get(['/', '/health'], (req, res) => res.send('ok'));

  const wrap = fn => (req, res) => fn(req, res).catch(e => {
    console.error(req.path.split('/')[1], e.message);
    if (!res.headersSent) res.status(500).json({ error: 'Stream failed. Check the server log.' });
    else res.destroy();
  });

  const withFile = fn => wrap(async (req, res) => {
    const { id, sig } = req.params;
    if (!/^\d+$/.test(id) || !verify(config.secret, id, sig)) return res.status(403).json({ error: 'Bad link' });
    const file = await source.getFile(Number(id));
    if (!file) return res.status(404).json({ error: 'File was deleted from the chat' });
    return fn(req, res, file, id);
  });

  const getInfo = (id, file) => {
    if (!probes.has(file.key)) {
      const p = media.probe(localUrl(id), file.name);
      p.catch(() => probes.delete(file.key));
      probes.set(file.key, p);
      if (probes.size > 200) probes.delete(probes.keys().next().value);
    }
    return probes.get(file.key);
  };

  const readBytes = async (file, start, length) => {
    const parts = [];
    for await (const b of readRange(cache, file, start, start + length - 1, 4)) parts.push(b);
    return Buffer.concat(parts);
  };
  const getIndex = file => {
    if (!/\.(mkv|webm|mka)$/i.test(file.name) && !/matroska|webm/.test(file.mime)) return Promise.resolve(null);
    if (!indexes.has(file.key)) {
      indexes.set(file.key, mkv.keyframes((s, n) => readBytes(file, s, n), file.size)
        .catch(e => { console.error('index', e.message); return null; }));
      if (indexes.size > 200) indexes.delete(indexes.keys().next().value);
    }
    return indexes.get(file.key);
  };

  app.get('/watch/:id/:sig', withFile(async (req, res) =>
    res.sendFile(path.join(__dirname, '..', 'public', 'player.html'))));

  app.get('/dl/:id/:sig', withFile(async (req, res, file) => {
    let start = 0, end = file.size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      if (!m[1]) start = Math.max(0, file.size - Number(m[2]));
      else { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
      if (start > end || start >= file.size) return res.status(416).set('Content-Range', `bytes */${file.size}`).end();
      status = 206;
    }
    const disp = req.query.download !== undefined ? 'attachment' : 'inline';
    const safeType = /^(video|audio)\//.test(file.mime) ? file.mime : 'application/octet-stream';
    res.status(status).set({
      'Content-Type': safeType, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      'Content-Disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, '%27')}`,
    });
    if (status === 206) res.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
    if (req.method === 'HEAD') return res.end();
    // FFmpeg's own reads use less prefetch so a seek doesn't waste bandwidth
    const par = req.query.k ? Math.min(3, config.parallel) : config.parallel;
    pipeline(Readable.from(readRange(cache, file, start, end, par), { objectMode: false }), res, e => {
      if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('dl', e.message);
    });
  }));

  app.get('/api/info/:id/:sig', withFile(async (req, res, file, id) => {
    const info = await getInfo(id, file);
    getIndex(file); // warm up so the first seek is instant
    res.json({ name: file.name, size: file.size, ...info });
  }));

  app.get('/api/seek/:id/:sig', withFile(async (req, res, file, id) => {
    const info = await getInfo(id, file);
    const t = Math.max(0, Math.min(Number(req.query.t) || 0, Math.max(0, info.duration - 2)));
    const index = info.video && t > 0 ? await getIndex(file) : null;
    const start = index ? Math.max(0, Math.min(t, mkv.before(index, t + info.startTime + 0.001) - info.startTime))
      : await media.keyframeBefore(localUrl(id), info, t);
    res.json({ start, indexed: !!index });
  }));

  const runFfmpeg = (req, res, args, type, viewer) => {
    if (viewer && active.has(viewer)) { active.get(viewer).kill('SIGKILL'); active.delete(viewer); }
    if (active.size >= config.maxStreams) return res.status(503).json({ error: 'Server busy. Try again shortly.' });
    const key = viewer || Symbol();
    const proc = media.ffmpeg(args);
    active.set(key, proc);
    let err = '';
    proc.stderr.on('data', d => { err = (err + d).slice(-600); });
    res.set({ 'Content-Type': type, 'Cache-Control': 'no-store' });
    proc.stdout.pipe(res);
    const done = () => { if (active.get(key) === proc) active.delete(key); };
    proc.on('close', code => { done(); if (code) console.error('ffmpeg', err.replace(/https?:\S+/g, '<src>')); });
    proc.on('error', e => { done(); console.error('ffmpeg', e.message); res.destroy(); });
    res.on('close', () => proc.kill('SIGKILL'));
  };

  app.get('/play/:id/:sig', withFile(async (req, res, file, id) => {
    const info = await getInfo(id, file);
    const a = Number(req.query.a) || 0;
    if (info.audio.length && !info.audio[a]) return res.status(400).json({ error: 'No such audio track' });
    const t = Math.max(0, Number(req.query.t) || 0);
    const viewer = String(req.query.v || '').slice(0, 40) || null;
    runFfmpeg(req, res, media.playArgs(localUrl(id), info, a, t), info.video ? 'video/mp4' : 'audio/mp4', viewer);
  }));

  app.get('/sub/:id/:sig', withFile(async (req, res, file, id) => {
    const info = await getInfo(id, file);
    const s = Number(req.query.s) || 0;
    if (!info.subs.some(x => x.i === s)) return res.status(400).json({ error: 'No such subtitle' });
    runFfmpeg(req, res, media.subArgs(localUrl(id), s), 'text/vtt; charset=utf-8', null);
  }));

  return app;
}
module.exports = { createApp };
