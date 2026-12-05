// End-to-end test with a local file standing in for Telegram.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { execFileSync } = require('child_process');
const { createApp } = require('../src/app');
const { sign } = require('../src/config');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgs-'));
  execFileSync('sh', [path.join(__dirname, 'make-sample.sh'), dir]);
  const file = path.join(dir, 'sample.mkv'), size = fs.statSync(file).size, fd = fs.openSync(file, 'r');
  const source = { getFile: async id => id === 1 ? { key: 'k', name: 'sample.mkv', size, mime: 'video/x-matroska',
    fetch: async (off, lim) => { const b = Buffer.alloc(Math.min(lim, size - off)); fs.readSync(fd, b, 0, b.length, off); return b; } } : null };
  const config = { secret: 'test-secret-1234567890', port: 0, cacheMB: 8, parallel: 4, maxStreams: 3 };
  const app = createApp(source, config);
  const server = app.listen(Number(process.env.PORT || 0));
  await new Promise(r => server.once('listening', r));
  app.locals.port = server.address().port;
  const root = `http://127.0.0.1:${app.locals.port}`, p = `1/${sign(config.secret, 1)}`;
  if (process.env.SERVE) return console.log(`${root}/watch/${p}`);

  assert.equal((await fetch(`${root}/dl/1/wrong`)).status, 403);
  const all = fs.readFileSync(file);
  for (const [a, b] of [[0, 99], [524200, 1100000], [size - 500, size - 1]]) {
    const r = await fetch(`${root}/dl/${p}`, { headers: { range: `bytes=${a}-${b}` } });
    assert.equal(r.status, 206);
    assert(Buffer.from(await r.arrayBuffer()).equals(all.subarray(a, b + 1)), 'range mismatch');
  }
  assert(Buffer.from(await (await fetch(`${root}/dl/${p}`)).arrayBuffer()).equals(all), 'full mismatch');
  console.log('ranges ok');

  const info = await (await fetch(`${root}/api/info/${p}`)).json();
  console.log(info.audio.map(a => `${a.lang}:${a.codec}`).join(' '), 'subs', info.subs.length, 'direct', info.direct);
  assert.equal(info.audio.length, 4);
  const { start } = await (await fetch(`${root}/api/seek/${p}?t=47`)).json();
  console.log('keyframe for 47s:', start);

  for (const [a, t] of [[0, 0], [1, 0], [2, start], [3, start]]) {
    const r = await fetch(`${root}/play/${p}?a=${a}&t=${t}`);
    const out = path.join(dir, `o${a}.mp4`);
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out]));
    const s = j.streams.map(x => `${x.codec_name}@${(+x.start_time).toFixed(2)}`).join(' ');
    console.log(`track ${a} from ${t}: ${s} duration ${(+j.format.duration).toFixed(1)}`);
    assert(j.streams.some(x => x.codec_name === 'aac'));
    assert(Math.abs(+j.format.duration - (90 - t)) < 1.5, 'duration/offset wrong');
  }
  assert((await (await fetch(`${root}/sub/${p}?s=0`)).text()).includes('Hello subtitle'));
  console.log('subtitles ok\nALL PASSED');
  server.close(); fs.rmSync(dir, { recursive: true }); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
