# TGStream: Telegram file to link, with a custom player

Send a file to your bot and get a watch link and a download link. No Premium needed.

## 1. Get the keys
- `API_ID`, `API_HASH`: https://my.telegram.org > API development tools
- `BOT_TOKEN`: create a bot with @BotFather
- `SECRET`: any random string, 16+ characters. Changing it breaks old links.

## 2. Deploy on Render
1. Push this folder to a **private** GitHub repo.
2. Render > New > Blueprint > pick the repo.
3. Fill in `API_ID`, `API_HASH`, `BOT_TOKEN`. Leave `ALLOWED_USERS` and `SESSION` empty for now.
4. Message your bot. It replies with your user ID. Put it in `ALLOWED_USERS` (comma separated; `*` = everyone).
5. Copy the SESSION string from the first log into the `SESSION` env var (avoids Telegram login rate limits). Treat it like a password.

## Run locally (Node 20+ and FFmpeg)
    npm install
    cp .env.example .env     # fill it in
    node --env-file=.env src/index.js
    npm test                 # no Telegram account needed

## Playback
| File | What the server does |
|---|---|
| MP4, H.264, one AAC/MP3 track | Sends original bytes, no FFmpeg |
| Anything else | Copies video, copies AAC/MP3/Opus or converts other audio to stereo AAC, one track at a time |

## Player
Audio track menu, embedded text subtitles or your own .srt/.vtt with sync, resume, speed,
volume boost to 300%, fit/zoom/stretch, screen lock, PiP, VLC and download buttons.
Touch: double-tap sides = 10s, hold = 2x, swipe = scrub.
Keys: space, arrows, J/L, F, M, A, C.

## Limits
- Free Telegram accounts upload up to 2 GB per file.
- Video is never re-encoded. H.264 is safest. HEVC depends on the device; 10-bit H.264, AVI-era codecs
  (Xvid) and similar need VLC or a download.
- Converted playback does not work in iPhone Safari. Use VLC there.
- Seeking in converted files restarts the stream at the nearest earlier keyframe (a few seconds).
- Embedded subtitles make the server read the whole file. Loading your own .srt is free.
- Image subtitles (PGS, VobSub) are not supported.
- Render free tier has little CPU, limited bandwidth and sleeps when idle. Good for personal use only.
- Anyone with a link can watch it. Share only files you have the right to share.
