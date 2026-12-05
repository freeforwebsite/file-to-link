(() => {
const $ = id => document.getElementById(id);
const v = $('v'), stage = $('stage');
const [, , id, sig] = location.pathname.split('/');
const base = `${id}/${sig}`;
const viewer = Math.random().toString(36).slice(2, 12);
const dlUrl = `${location.origin}/dl/${base}`;
const ICON = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.500-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>',
  mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.500-3.500H4z"/><path d="M16 10l4 4M20 10l-4 4"/></svg>',
};
const setIcon = (el, name) => { el.innerHTML = ICON[name]; };
const LANG = { tam: 'Tamil', eng: 'English', hin: 'Hindi', tel: 'Telugu', mal: 'Malayalam', kan: 'Kannada', jpn: 'Japanese', kor: 'Korean', spa: 'Spanish', fre: 'French', fra: 'French', ger: 'German', deu: 'German', chi: 'Chinese', zho: 'Chinese', ben: 'Bengali', mar: 'Marathi' };

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, x) { try { localStorage.setItem(k, JSON.stringify(x)); } catch {} },
};

let info, audio = 0, offset = 0, loadSeq = 0, wantPlay = true, pending = null;
let cues = [], subDelay = 0, subChoice = 'off', subSeq = 0, retries = 0, fit = 'contain', speed = 1;
let gainCtx, gain, volume = store.get('vol', 1), hideTimer, toastTimer;

const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = s / 3600 | 0, m = s % 3600 / 60 | 0, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const duration = () => info?.duration || v.duration || 0;
const position = () => pending ?? offset + (v.currentTime || 0);
const toast = t => { $('toast').textContent = t; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 1400); };
const trackName = (t, n) => [store.get(`n${id}.${n}`, null) || LANG[t.lang] || (t.lang && t.lang !== 'und' ? t.lang : `Audio ${n + 1}`), t.title, `${t.codec.toUpperCase()}${t.channels ? ' ' + (t.channels > 2 ? t.channels - 1 + '.1' : t.channels === 2 ? '2.0' : 'mono') : ''}`].filter(Boolean).join(' · ');

function showError(text) {
  const m = $('msg'); m.replaceChildren(Object.assign(document.createElement('p'), { textContent: text }));
  const retry = Object.assign(document.createElement('button'), { textContent: 'Retry', onclick: () => { retries = 0; m.hidden = true; info ? load(position()) : init(); } });
  m.append(retry, link('Open in VLC', vlcUrl()), link('Download', dlUrl + '?download'));
  m.hidden = false; $('spin').hidden = true;
}
const link = (text, href) => Object.assign(document.createElement('a'), { textContent: text, href });
const vlcUrl = () => /Android/i.test(navigator.userAgent)
  ? `intent://${location.host}/dl/${base}#Intent;scheme=${location.protocol.slice(0, -1)};package=org.videolan.vlc;type=video/*;end`
  : `vlc://${dlUrl}`;

// keep the last frame on screen while the next position loads
function freeze() {
  if (!v.videoWidth || v.readyState < 2) return;
  try {
    const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
    c.getContext('2d').drawImage(v, 0, 0); v.poster = c.toDataURL('image/jpeg', 0.7);
  } catch {}
}

// ---- source loading ----
async function load(t, play = wantPlay) {
  const seq = ++loadSeq;
  t = Math.max(0, Math.min(t, Math.max(0, duration() - 1)));
  wantPlay = play; pending = t; $('spin').hidden = false; $('msg').hidden = true; paint();
  if (info.direct) {
    if (!v.src) v.src = dlUrl; else if (v.error) v.load();
    offset = 0;
    const apply = () => { v.currentTime = t; pending = null; };
    v.readyState ? apply() : v.addEventListener('loadedmetadata', apply, { once: true });
  } else {
    freeze(); v.pause(); v.removeAttribute('src'); v.load();
    let start = t;
    if (t > 0.5) {
      try { start = (await (await fetch(`/api/seek/${base}?t=${t.toFixed(2)}`)).json()).start ?? t; } catch {}
    } else start = 0;
    if (seq !== loadSeq) return;
    offset = start; pending = null;
    v.src = `/play/${base}?a=${audio}&t=${start.toFixed(3)}&v=${viewer}&n=${seq}`;
  }
  v.playbackRate = speed;
  if (wantPlay) v.play().catch(e => { if (e.name === 'NotAllowedError') { wantPlay = false; $('spin').hidden = true; show(); } });
}

function seek(t) {
  if (!info) return;
  t = Math.max(0, Math.min(t, duration() - 1));
  const local = t - offset;
  const has = r => { for (let i = 0; i < r.length; i++) if (local >= r.start(i) && local <= r.end(i)) return true; return false; };
  if (pending === null && (info.direct || (has(v.buffered) && has(v.seekable)))) v.currentTime = local;
  else {
    pending = t; paint(); $('spin').hidden = false;
    clearTimeout(seek.timer); seek.timer = setTimeout(() => load(t), 150);
  }
}
const toggle = () => { if (!info) return; if (v.paused) { wantPlay = true; v.error || !v.src ? load(position()) : v.play().catch(() => {}); } else { wantPlay = false; v.pause(); } };

function recover() {
  if (!info || pending !== null) return;
  if (retries++ < 3) { toast('Reconnecting…'); load(position()); }
  else showError(info.video && info.video.codec !== 'h264'
    ? `This browser can't play ${info.video.codec.toUpperCase()} video. Open it in VLC.`
    : 'Playback failed. The server may be busy, or this browser does not support the file.');
}

// Can this device decode the video? The server never re-encodes it.
function canDecode(video) {
  if (!video || video.codec === 'h264') return !/10/.test(video?.pixFmt || '');
  const ten = /10/.test(video.pixFmt || '');
  const type = { hevc: ten ? 'hvc1.2.4.L150.B0' : 'hvc1.1.6.L150.B0', av1: ten ? 'av01.0.12M.10' : 'av01.0.12M.08', vp9: ten ? 'vp09.02.40.10' : 'vp09.00.40.08' }[video.codec];
  if (!type) return false;
  const full = `video/mp4; codecs="${type}"`;
  return window.MediaSource ? MediaSource.isTypeSupported(full) : !!v.canPlayType(full);
}
function unsupported() {
  $('spin').hidden = true;
  const m = $('msg'), kind = `${info.video.codec.toUpperCase()}${/10/.test(info.video.pixFmt || '') ? ' 10-bit' : ''}`;
  m.replaceChildren(Object.assign(document.createElement('p'), { textContent: `This browser says it can't decode ${kind} video. VLC will play it with all audio tracks.` }),
    link('Open in VLC', vlcUrl()), link('Download', dlUrl + '?download'),
    Object.assign(document.createElement('button'), { textContent: 'Try anyway', onclick: () => { m.hidden = true; load(store.get('t' + id, 0), true); } }));
  m.hidden = false;
}

// ---- UI paint ----
function paint(preview) {
  const d = duration(), p = preview ?? position();
  const pct = d ? Math.min(100, p / d * 100) : 0;
  $('done').style.width = $('knob').style.left = pct + '%';
  let end = 0; if (v.buffered.length) end = v.buffered.end(v.buffered.length - 1) + offset;
  $('buf').style.width = (d ? Math.min(100, end / d * 100) : 0) + '%';
  $('time').textContent = `${clock(p)} / ${clock(d)}`;
}
function paintSubs() {
  const t = position() - subDelay;
  const text = cues.filter(c => t >= c.a && t <= c.b).map(c => c.text).join('\n');
  if ($('subs').dataset.t === text) return;
  $('subs').dataset.t = text; $('subs').replaceChildren();
  if (text) $('subs').append(Object.assign(document.createElement('span'), { textContent: text }));
}
const parseSubs = raw => raw.replace(/\r/g, '').split(/\n\n+/).flatMap(block => {
  const lines = block.split('\n'), i = lines.findIndex(l => l.includes('-->'));
  if (i < 0) return [];
  const [a, b] = lines[i].split('-->').map(s => s.trim().split(/\s+/)[0].replace(',', '.').split(':').reduce((x, y) => x * 60 + Number(y), 0));
  const text = lines.slice(i + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '').trim();
  return text ? [{ a, b, text }] : [];
});
async function chooseSub(s) {
  const seq = ++subSeq; subChoice = s; cues = []; paintSubs();
  if (s === 'off') return;
  toast('Loading subtitles, large files take a while');
  try {
    const r = await fetch(`/sub/${base}?s=${s}`);
    if (!r.ok) throw 0;
    const parsed = parseSubs(await r.text());
    if (seq === subSeq) { cues = parsed; toast(parsed.length ? 'Subtitles ready' : 'No subtitle text found'); }
  } catch { if (seq === subSeq) toast('Subtitles failed to load'); }
}
$('subfile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  ++subSeq; cues = parseSubs(await f.text()); subChoice = 'file'; toast(`${cues.length} subtitle lines loaded`);
};

// ---- volume with boost ----
function setVolume(x) {
  volume = Math.max(0, Math.min(3, x)); store.set('vol', volume); $('vol').value = volume;
  if (volume > 1 && !gain) {
    try { gainCtx = new (window.AudioContext || window.webkitAudioContext)(); gain = gainCtx.createGain(); gainCtx.createMediaElementSource(v).connect(gain); gain.connect(gainCtx.destination); } catch { gain = null; }
  }
  v.volume = Math.min(1, volume); if (gain) { gain.gain.value = Math.max(1, volume); gainCtx.resume(); }
  v.muted = false; setIcon($('mute'), volume ? 'vol' : 'mute');
}

// ---- menus ----
let openName = null;
const closeMenu = () => { $('menu').hidden = true; openName = null; show(); };
function openMenu(name) {
  if (!info) return;
  openName = name; const m = $('menu'); m.replaceChildren(); m.hidden = false;
  const head = t => m.append(Object.assign(document.createElement('h3'), { textContent: t }));
  const item = (text, on, fn, keep) => m.append(Object.assign(document.createElement('button'), { textContent: (on ? '✓ ' : '') + text, className: on ? 'on' : '', onclick: () => { fn(); keep ? openMenu(name) : closeMenu(); } }));
  if (name === 'audio') {
    head('Audio track');
    if (!info.audio.length) head('This file has no audio');
    info.audio.forEach((t, n) => item(trackName(t, n), n === audio, () => {
      if (n === audio) return; const at = position(); audio = n; store.set('a' + id, n); toast('Switching audio…'); load(at, !v.paused || wantPlay);
    }));
    if (info.audio.length) {
      head(`Name the playing track (Audio ${audio + 1})`);
      const row = document.createElement('div'); row.className = 'chips';
      ['Tamil', 'Telugu', 'Hindi', 'Malayalam', 'Kannada', 'English', 'Korean', 'Japanese', 'Reset'].forEach(l =>
        row.append(Object.assign(document.createElement('button'), { textContent: l, onclick: () => { store.set(`n${id}.${audio}`, l === 'Reset' ? null : l); openMenu('audio'); } })));
      m.append(row);
    }
  } else if (name === 'cc') {
    head('Subtitles');
    item('Off', subChoice === 'off', () => chooseSub('off'));
    info.subs.forEach((s, n) => item(LANG[s.lang] || s.title || s.lang || `Subtitle ${n + 1}`, subChoice === s.i, () => chooseSub(s.i)));
    item('Load .srt / .vtt from device', subChoice === 'file', () => $('subfile').click());
    head(`Sync: ${subDelay > 0 ? '+' : ''}${subDelay.toFixed(1)}s`);
    item('Subtitles earlier (−0.5s)', false, () => subDelay -= .5, true);
    item('Subtitles later (+0.5s)', false, () => subDelay += .5, true);
  } else {
    head('Speed');
    [0.5, 1, 1.25, 1.5, 2].forEach(s => item(s + '×', speed === s, () => { speed = v.playbackRate = s; }));
    head('Screen');
    item('Fit', fit === 'contain', () => v.style.objectFit = fit = 'contain');
    item('Zoom to fill', fit === 'cover', () => v.style.objectFit = fit = 'cover');
    item('Stretch', fit === 'fill', () => v.style.objectFit = fit = 'fill');
    head(`Volume ${Math.round(volume * 100)}%`);
    item('Louder', false, () => setVolume(volume + .25), true);
    item('Quieter', false, () => setVolume(volume - .25), true);
    head('File');
    m.append(link('Open in VLC', vlcUrl()), link('Download', dlUrl + '?download'));
    item('Copy page link', false, () => navigator.clipboard?.writeText(location.href).then(() => toast('Link copied'), () => toast('Copy failed')));
  }
}
document.querySelectorAll('[data-menu]').forEach(b => b.onclick = () => openName === b.dataset.menu ? closeMenu() : openMenu(b.dataset.menu));

// ---- controls ----
function show() {
  stage.classList.remove('idle'); clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!v.paused && $('menu').hidden) stage.classList.add('idle'); }, 3200);
}
$('play').onclick = $('big').onclick = toggle;
$('back').onclick = () => { seek(position() - 10); show(); };
$('fwd').onclick = () => { seek(position() + 10); show(); };
$('back2').onclick = $('back').onclick; $('fwd2').onclick = $('fwd').onclick;
$('vol').oninput = e => setVolume(+e.target.value);
$('mute').onclick = () => { v.muted = !v.muted; setIcon($('mute'), v.muted ? 'mute' : 'vol'); };
$('lock').onclick = () => { closeMenu(); stage.classList.add('locked'); $('unlock').hidden = false; };
$('unlock').onclick = () => { stage.classList.remove('locked'); $('unlock').hidden = true; show(); };
$('pip').onclick = () => document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture?.().catch(() => toast('Not available'));
async function fullscreen() {
  try {
    if (document.fullscreenElement) return await document.exitFullscreen();
    if (!stage.requestFullscreen) return v.webkitEnterFullscreen?.();
    await stage.requestFullscreen();
    if (v.videoWidth > v.videoHeight) await screen.orientation?.lock?.('landscape').catch(() => {});
  } catch { toast('Fullscreen not available'); }
}
$('full').onclick = fullscreen;

let dragging = false;
const barTime = e => { const r = $('bar').getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration(); };
const tip = e => { const r = $('bar').getBoundingClientRect(); $('tip').style.display = 'block'; $('tip').style.left = Math.max(24, Math.min(r.width - 24, e.clientX - r.left)) + 'px'; $('tip').textContent = clock(barTime(e)); };
$('bar').onpointerdown = e => { dragging = true; $('bar').setPointerCapture(e.pointerId); tip(e); paint(barTime(e)); };
$('bar').onpointermove = e => { tip(e); if (dragging) { paint(barTime(e)); show(); } };
$('bar').onpointerup = e => { if (dragging) { dragging = false; seek(barTime(e)); } $('tip').style.display = 'none'; };
$('bar').onpointercancel = $('bar').onpointerleave = () => { if (!dragging) $('tip').style.display = 'none'; };

// gestures: tap = show, double tap sides = ±10s, hold = 2x, horizontal swipe = scrub
let down = null, lastTap = 0, tapTimer, holdTimer;
const g = $('gesture');
g.onpointerdown = e => {
  if (stage.classList.contains('locked')) return;
  down = { x: e.clientX, y: e.clientY, from: position(), to: null, held: false };
  g.setPointerCapture(e.pointerId);
  holdTimer = setTimeout(() => { if (down && !v.paused) { down.held = true; v.playbackRate = 2; toast('2× speed'); } }, 500);
};
g.onpointermove = e => {
  if (!down) { if (e.pointerType === 'mouse') show(); return; }
  const dx = e.clientX - down.x;
  if (!down.held && Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(e.clientY - down.y)) {
    clearTimeout(holdTimer);
    down.to = Math.max(0, Math.min(duration(), down.from + dx / g.clientWidth * 180)); toast(`→ ${clock(down.to)}`);
  }
};
g.onpointercancel = () => { clearTimeout(holdTimer); v.playbackRate = speed; down = null; };
g.onpointerup = e => {
  clearTimeout(holdTimer); const d = down; down = null; if (!d) return;
  if (d.held) return void (v.playbackRate = speed);
  if (d.to !== null) return seek(d.to);
  if (!$('menu').hidden) return closeMenu();
  const now = Date.now(), zone = e.clientX / g.clientWidth;
  if (now - lastTap < 300) {
    clearTimeout(tapTimer); lastTap = 0;
    if (zone < .35) { seek(position() - 10); toast('−10s'); } else if (zone > .65) { seek(position() + 10); toast('+10s'); } else fullscreen();
  } else {
    lastTap = now;
    tapTimer = setTimeout(() => {
      if (e.pointerType === 'mouse') toggle();
      else if (!stage.classList.contains('idle') && !v.paused) stage.classList.add('idle'); else show();
    }, 300);
  }
};
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || stage.classList.contains('locked')) return;
  const k = e.key.toLowerCase();
  const act = { ' ': toggle, k: toggle, arrowleft: () => seek(position() - 5), arrowright: () => seek(position() + 5), j: () => seek(position() - 10), l: () => seek(position() + 10), arrowup: () => setVolume(volume + .1), arrowdown: () => setVolume(volume - .1), f: fullscreen, m: () => $('mute').click(), c: () => openMenu('cc'), a: () => openMenu('audio'), escape: closeMenu }[k];
  if (act) { e.preventDefault(); act(); show(); }
});

// ---- video events ----
const icons = () => { const n = v.paused ? 'play' : 'pause'; setIcon($('play'), n); setIcon($('big'), n); stage.classList.toggle('paused', v.paused); };
v.onplay = () => { icons(); show(); }; v.onpause = () => { icons(); show(); };
v.onwaiting = () => $('spin').hidden = false;
v.onplaying = () => { $('spin').hidden = true; $('msg').hidden = true; };
v.ontimeupdate = () => {
  if (!dragging) paint(); paintSubs();
  if (!v.paused && v.currentTime > 5) retries = 0;
  if (pending === null && position() > 10) store.set('t' + id, position() > duration() - 30 ? 0 : position());
};
v.onprogress = () => { if (!dragging) paint(); };
v.onerror = () => { if (v.getAttribute('src')) recover(); };
v.onended = () => { if (duration() - position() > 15) recover(); else { wantPlay = false; store.set('t' + id, 0); show(); } };

// details under the player
function describe() {
  const q = info.video && (info.video.width >= 3800 ? '4K' : info.video.width >= 1900 ? '1080p' : info.video.width >= 1200 ? '720p' : `${info.video.height}p`);
  const size = info.size > 1e9 ? `${(info.size / 2 ** 30).toFixed(2)} GB` : `${(info.size / 2 ** 20).toFixed(0)} MB`;
  const tags = [q, info.video?.codec.toUpperCase(), info.duration && clock(info.duration), size,
    info.audio.length && `${info.audio.length} audio track${info.audio.length > 1 ? 's' : ''}`].filter(Boolean);
  $('tags').replaceChildren(...tags.map(t => Object.assign(document.createElement('span'), { textContent: t })));
}
$('dl').href = dlUrl + '?download';
$('vlc').href = vlcUrl();
$('copy').onclick = () => {
  const done = t => { $('copy').textContent = t; setTimeout(() => $('copy').textContent = 'Copy link', 1500); };
  navigator.clipboard ? navigator.clipboard.writeText(location.href).then(() => done('Copied'), () => done('Copy failed')) : done('Copy failed');
};
document.addEventListener('fullscreenchange', () => { stage.classList.toggle('fs', !!document.fullscreenElement); closeMenu(); });

async function init() {
  try {
    $('spin').hidden = false;
    const r = await fetch(`/api/info/${base}`);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    info = data;
    document.title = $('title').textContent = $('fstitle').textContent = info.name;
    describe();
    const def = Math.max(0, info.audio.findIndex(a => a.default));
    audio = store.get('a' + id, def); if (!info.audio[audio]) audio = 0;
    setVolume(Math.min(1, volume));
    const saved = store.get('t' + id, 0);
    if (!canDecode(info.video)) return unsupported();
    load(saved, true);
    if (saved) toast(`Resumed at ${clock(saved)}`);
    show();
  } catch (e) { showError(e.message || 'Could not read this file.'); }
}
init();
})();
