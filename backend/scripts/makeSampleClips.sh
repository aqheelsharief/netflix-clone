#!/usr/bin/env bash
# Makes small test videos in uploads/videos (needs ffmpeg). faststart = moov atom at the front, so seeking works from byte 0.
set -euo pipefail
mkdir -p uploads/videos
for n in 1 2; do
  ffmpeg -y -f lavfi -i "testsrc=duration=$((n*120)):size=640x360:rate=24" -f lavfi -i "sine=frequency=$((400*n)):duration=$((n*120))" \
    -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -movflags +faststart "uploads/videos/sample-$n.mp4"
done
echo "Done. Set a movie's videoUrl to /uploads/videos/sample-1.mp4"
