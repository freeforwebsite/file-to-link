// Seek latency with a simulated slow Telegram (250 ms per 512 KB chunk).
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { createApp } = require('../src/app');
const { sign } = require('../src/config');
(async () => {
  const f = path.join(os.tmpdir(), 'bench.mkv');
  if (!fs.existsSync(f)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24', '-f', 'lavfi', '-i', 'sine', '-f', 'lavfi', '-i', 'sine=500',
    '-map', '0', '-map', '1', '-map', '2', '-t', '600', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '96', '-b:v', '2M', '-pix_fmt', 'yuv420p', '-c:a', 'eac3', f]);
  const size = fs.statSync(f).size, fd = fs.openSync(f, 'r'); let calls = 0;
  const source = { getFile: async () => ({ key: 'b', name: 'bench.mkv', size, mime: 'video/x-matroska', fetch: async (o, l) => {
    calls++; await new Promise(r => setTimeout(r, 250)); const b = Buffer.alloc(Math.min(l, size - o)); fs.readSync(fd, b, 0, b.length, o); return b; } }) };
  const config = { secret: 'test-secret-1234567890', port: 0, cacheMB: 48, parallel: 4, maxStreams: 3 };
  const app = createApp(source, config), server = app.listen(0);
  await new Promise(r => server.once('listening', r)); app.locals.port = server.address().port;
  const root = `http://127.0.0.1:${app.locals.port}`, p = `1/${sign(config.secret, 1)}`;
  console.log('file MB', (size / 1e6).toFixed(0));
  let t0 = Date.now(); await (await fetch(`${root}/api/info/${p}`)).json(); console.log('open', Date.now() - t0, 'ms');
  for (const t of [150, 450, 300, 520]) {
    t0 = Date.now(); const c0 = calls;
    const { start } = await (await fetch(`${root}/api/seek/${p}?t=${t}`)).json(); const t1 = Date.now();
    const ac = new AbortController(); const r = await fetch(`${root}/play/${p}?a=0&t=${start}&v=x`, { signal: ac.signal });
    let n = 0; for await (const c of r.body) { n += c.length; if (n > 300000) break; } ac.abort();
    console.log(`seek ${t}s: keyframe ${t1 - t0} ms (${start.toFixed(3)}), video ${Date.now() - t1} ms, total ${Date.now() - t0} ms, chunks ${calls - c0}`);
  }
  process.exit(0);
})();
