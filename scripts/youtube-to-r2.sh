#!/usr/bin/env bash
# Downloads YouTube videos we have permission to use and uploads them to the R2 video bucket,
# ready to stream on the write page: MP4, H.264 + AAC (plays and can be frame-captured in every
# browser), at most 1080p, with the index at the front so playback starts before the download ends.
#
#   scripts/youtube-to-r2.sh <bucket-folder> <youtube-url>...
#
# Needs yt-dlp (YTDLP=path to use a specific build), ffmpeg, rclone, and in the environment
# R2_ACCOUNT_ID, R2_BUCKET and a token that can write to the bucket: R2_WRITE_ACCESS_KEY_ID,
# R2_WRITE_SECRET_ACCESS_KEY. That token stays on this machine; the site only ever reads.
# Afterwards the admin adds the new videos under Settings -> Videos (the folder shows as a group).
# PREPARE_ONLY=1 downloads and converts without uploading: the files wait in $WORK/ready/<folder>,
# and `UPLOAD_READY=1 scripts/youtube-to-r2.sh <folder>` uploads them later.
set -euo pipefail
FOLDER="${1:?bucket folder, e.g. YouTube-batch-1}"
shift
[ $# -gt 0 ] || [ -n "${UPLOAD_READY:-}" ] || { echo "Give at least one YouTube URL." >&2; exit 1; }
[ -n "${PREPARE_ONLY:-}" ] || : "${R2_ACCOUNT_ID:?}" "${R2_BUCKET:?}" "${R2_WRITE_ACCESS_KEY_ID:?}" "${R2_WRITE_SECRET_ACCESS_KEY:?}"
YTDLP="${YTDLP:-yt-dlp}"
WORK="${WORK:-$HOME/.cache/youtube-to-r2}"
READY="$WORK/ready/$FOLDER"
mkdir -p "$READY"

export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${R2_WRITE_ACCESS_KEY_ID:-}" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${R2_WRITE_SECRET_ACCESS_KEY:-}"
export RCLONE_CONFIG_R2_ENDPOINT="https://${R2_ACCOUNT_ID:-}.r2.cloudflarestorage.com"

# UPLOAD_READY=1: upload what an earlier PREPARE_ONLY run left in $READY, then stop.
if [ -n "${UPLOAD_READY:-}" ]; then
  rclone move --progress "$READY" "r2:$R2_BUCKET/$FOLDER"
  echo "Uploaded. Add them under Settings -> Videos, folder \"$FOLDER\"."
  exit 0
fi

failed=()
for url in "$@"; do
  echo "== $url"
  # H.264 at up to 1080p when YouTube has it (copied as is); otherwise the best up to 1080p, re-encoded below.
  rm -f "$WORK/path"
  # The final path goes to a file: stdout also carries the progress lines.
  if ! "$YTDLP" --js-runtimes node --no-playlist --restrict-filenames \
      -f "bv*[vcodec^=avc1][height<=1080]+ba[acodec^=mp4a]/bv*[height<=1080]+ba/b[height<=1080]" \
      --merge-output-format mp4 -o "$WORK/%(title).80B-%(id)s.%(ext)s" \
      --print-to-file after_move:filepath "$WORK/path" --quiet --progress "$url" ||
      ! file="$(tail -1 "$WORK/path" 2>/dev/null)" || [ ! -f "$file" ]; then
    failed+=("$url (download)"); continue
  fi
  out="$READY/$(basename "${file%.*}").mp4"
  if [ "$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$file")" = h264 ]; then
    ffmpeg -y -v error -i "$file" -map 0:v:0 -map 0:a:0? -c copy -movflags +faststart "$out"
  else
    echo "   re-encoding to H.264 (YouTube had no H.264 copy)…"
    ffmpeg -y -v error -stats -i "$file" -map 0:v:0 -map 0:a:0? -c:v libx264 -preset medium -crf 21 -maxrate 6M -bufsize 12M \
      -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart "$out"
  fi
  rm -f "$file"
  if [ -n "${PREPARE_ONLY:-}" ]; then echo "   ready: $out"; continue; fi
  if rclone copyto --progress "$out" "r2:$R2_BUCKET/$FOLDER/$(basename "$out")"; then
    echo "   uploaded: $FOLDER/$(basename "$out")"
    rm -f "$out"
  else
    failed+=("$url (upload; the file is kept at $out)")
  fi
done

if [ ${#failed[@]} -gt 0 ]; then
  printf 'Failed:\n'; printf '  %s\n' "${failed[@]}"; exit 1
fi
[ -n "${PREPARE_ONLY:-}" ] && { echo "All prepared in $READY. Upload them with: UPLOAD_READY=1 $0 $FOLDER"; exit 0; }
echo "All done. Add them under Settings -> Videos, folder \"$FOLDER\"."
