#!/bin/sh
# 90s MKV: H.264 + AC3 5.1 (tam) + DTS (eng) + FLAC (hin) + AAC + SRT
set -e
d="$1"
printf '1\n00:00:01,000 --> 00:00:08,000\nHello subtitle\n\n2\n00:00:40,000 --> 00:00:50,000\nSecond line\n' > "$d/s.srt"
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=640x360:r=25 -f lavfi -i sine=300 -f lavfi -i sine=500 -f lavfi -i sine=700 -f lavfi -i sine=900 -i "$d/s.srt" \
 -map 0 -map 1 -map 2 -map 3 -map 4 -map 5 -t 90 -c:v libx264 -preset veryfast -g 100 -pix_fmt yuv420p \
 -c:a:0 ac3 -ac:a:0 6 -c:a:1 dca -ac:a:1 2 -ar:a:1 48000 -c:a:2 flac -c:a:3 aac -strict -2 -c:s srt \
 -metadata:s:a:0 language=tam -metadata:s:a:1 language=eng -metadata:s:a:2 language=hin -metadata:s:a:3 language=tel "$d/sample.mkv"
