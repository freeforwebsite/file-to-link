// ffprobe / ffmpeg helpers
const { spawn, execFile } = require('child_process');

const run = (cmd, args, timeout = 90000) => new Promise((ok, fail) =>
  execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (e, out, err) =>
    e ? fail(new Error((err || e.message).slice(-400))) : ok(out)));

const COPY_AUDIO = ['aac', 'mp3', 'opus']; // browsers play these inside MP4: no CPU needed
const TEXT_SUBS = ['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'];

async function probe(url, name) {
  const out = JSON.parse(await run('ffprobe', ['-v', 'error', '-probesize', '5M', '-analyzeduration', '5M',
    '-print_format', 'json', '-show_format', '-show_streams', url]));
  const streams = out.streams || [];
  const v = streams.find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const meta = s => ({ codec: s.codec_name, lang: s.tags?.language || '', title: s.tags?.title || '' });
  const audio = streams.filter(s => s.codec_type === 'audio')
    .map((s, i) => ({ i, ...meta(s), channels: s.channels || 2, default: !!s.disposition?.default }));
  const subs = streams.filter(s => s.codec_type === 'subtitle')
    .map((s, i) => ({ i, ...meta(s), text: TEXT_SUBS.includes(s.codec_name) }))
    .filter(s => s.text);
  const video = v ? { index: v.index, codec: v.codec_name, width: v.width, height: v.height, pixFmt: v.pix_fmt, level: v.level } : null;
  const isMp4 = /mp4|mov/.test(out.format?.format_name || '') && /\.(mp4|m4v|m4a|mov)$/i.test(name);
  const okVideo = !video || (video.codec === 'h264' && !/10/.test(video.pixFmt || ''));
  // direct = browser plays the original bytes: no FFmpeg, native seeking
  const direct = (isMp4 && okVideo && audio.length <= 1 && (!audio[0] || ['aac', 'mp3'].includes(audio[0].codec)))
    || (!video && audio.length === 1 && ['mp3', 'aac'].includes(audio[0].codec) && /\.(mp3|m4a|aac)$/i.test(name));
  return {
    duration: Number(out.format?.duration) || 0,
    startTime: Number(out.format?.start_time) || 0,
    video, audio, subs, direct,
  };
}

// Video is stream-copied, so playback can only begin on a keyframe. Find the real one.
async function keyframeBefore(url, info, t) {
  if (!info.video || t <= 0) return Math.max(0, t);
  try {
    const out = await run('ffprobe', ['-v', 'error', '-select_streams', String(info.video.index),
      '-read_intervals', `${t + info.startTime}%+#1`, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', url], 30000);
    const pts = parseFloat(out);
    if (Number.isFinite(pts)) return Math.max(0, Math.min(t, pts - info.startTime));
  } catch {}
  return t;
}

function playArgs(url, info, audioIdx, start) {
  const a = info.audio[audioIdx];
  // small probe: ffprobe already described the file, so start output as early as possible
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-probesize', '1M', '-analyzeduration', '500000'];
  // +0.2s: FFmpeg seeks ~0.13s early on B-frame files and would land one keyframe back
  if (start > 0) args.push('-noaccurate_seek', '-ss', (start + 0.2).toFixed(3));
  args.push('-i', url);
  if (info.video) args.push('-map', `0:${info.video.index}`, '-c:v', 'copy');
  if (info.video?.codec === 'hevc') args.push('-tag:v', 'hvc1');
  if (a) {
    args.push('-map', `0:a:${audioIdx}`);
    if (COPY_AUDIO.includes(a.codec)) args.push('-c:a', 'copy');
    else args.push('-c:a', 'aac', '-aac_coder', 'fast', '-ac', '2', '-b:a', '160k', '-threads', '1');
  }
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-avoid_negative_ts', 'make_zero',
    '-max_muxing_queue_size', '1024', '-f', 'mp4',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000', '-flush_packets', '1', 'pipe:1');
  return args;
}

const subArgs = (url, i) => ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', url, '-map', `0:s:${i}`, '-f', 'webvtt', 'pipe:1'];

const ffmpeg = args => spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });

module.exports = { probe, keyframeBefore, playArgs, subArgs, ffmpeg };
