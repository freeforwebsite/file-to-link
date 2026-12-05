// Codec matrix: every video/audio type through the real pipeline.
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { createApp } = require('../src/app');
const { sign } = require('../src/config');

const V = {
  h264: ['libx264', 'yuv420p'], hevc: ['libx265', 'yuv420p'], hevc10: ['libx265', 'yuv420p10le'], av1_10: ['libsvtav1', 'yuv420p10le'],
};
const A = { mp3: 'libmp3lame', aac: 'aac', ac3: 'ac3', eac3: 'eac3', opus: 'libopus', vorbis: 'libvorbis' };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgc-')), files = [];
  for (const [name, [enc, pix]] of Object.entries(V)) {
    const out = path.join(dir, name + '.mkv'), codecs = Object.values(A);
    const args = ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24'];
    codecs.forEach((_, i) => args.push('-f', 'lavfi', '-i', `sine=${300 + i * 100}`));
    args.push('-map', '0'); codecs.forEach((_, i) => args.push('-map', String(i + 1)));
    args.push('-t', '20', '-c:v', enc, '-pix_fmt', pix, '-g', '48', '-ac', '2', '-ar', '48000');
    if (enc === 'libx265') args.push('-x265-params', 'log-level=error');
    codecs.forEach((c, i) => args.push(`-c:a:${i}`, c));
    execFileSync('ffmpeg', [...args, out], { stdio: ['ignore', 'ignore', 'ignore'] });
    files.push({ name: name + '.mkv', path: out });
  }
  const source = { getFile: async id => { const f = files[id - 1]; if (!f) return null;
    const size = fs.statSync(f.path).size;
    return { key: f.name, name: f.name, size, mime: 'video/x-matroska', fetch: async (o, l) => fs.readFileSync(f.path).subarray(o, o + l) }; } };
  const config = { secret: 'test-secret-1234567890', port: 0, cacheMB: 16, parallel: 4, maxStreams: 3 };
  const app = createApp(source, config), server = app.listen(Number(process.env.PORT || 0));
  await new Promise(r => server.once('listening', r));
  app.locals.port = server.address().port;
  const root = `http://127.0.0.1:${app.locals.port}`;
  if (process.env.SERVE) return files.forEach((f, i) => console.log(`${root}/watch/${i + 1}/${sign(config.secret, i + 1)}`));
  let failed = 0;
  for (let id = 1; id <= files.length; id++) {
    const p = `${id}/${sign(config.secret, id)}`;
    const info = await (await fetch(`${root}/api/info/${p}`)).json();
    const { start } = await (await fetch(`${root}/api/seek/${p}?t=11`)).json();
    const row = [];
    for (const a of info.audio) {
      try {
        const out = path.join(dir, 'o.mp4');
        fs.writeFileSync(out, Buffer.from(await (await fetch(`${root}/play/${p}?a=${a.i}&t=${start}`)).arrayBuffer()));
        execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-']);
        const d = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]);
        if (Math.abs(d - (20 - start)) > 1) throw new Error(`duration ${d}, start ${start}`);
        row.push(`${a.codec} ok`);
      } catch (e) { failed++; row.push(`${a.codec} FAIL ${e.message.slice(0, 120)}`); }
    }
    console.log(files[id - 1].name.padEnd(11), `seek→${start.toFixed(2)}`, row.join(' | '));
  }
  server.close(); fs.rmSync(dir, { recursive: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(1); });
