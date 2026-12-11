#!/usr/bin/env bash
# Extracts metropolitan France (Corsica included) from the VersaTiles planet, for TILES_FILE.
# Only the needed byte ranges are downloaded. Needs docker and some GB of disk.
#
#   tools/extract-france.sh [output.versatiles]     # default: data/france.versatiles
#
# SOURCE (URL of the planet), BBOX (lon_min,lat_min,lon_max,lat_max) and BORDER (tiles) can be overridden.
set -euo pipefail

IMAGE=versatiles/versatiles:v5.17.0-alpine
SOURCE="${SOURCE:-https://download.versatiles.org/osm-vector/osm-vector.versatiles}"
BBOX="${BBOX:--5.5,41.2,9.8,51.3}"
# Tiles added around the bbox at every zoom: at z14, 4 tiles are about 7 km.
BORDER="${BORDER:-4}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
output="${1:-$root/data/france.versatiles}"
if [[ "$output" != *.versatiles ]]; then
  echo "the output must end with .versatiles: $output" >&2
  exit 2
fi
mkdir -p "$(dirname "$output")"
dir="$(cd "$(dirname "$output")" && pwd)"
name="$(basename "$output")"
partial=".${name%.versatiles}.partial-$$.versatiles"
container="static-map-extract-$$"

# A failed or interrupted run leaves neither a truncated file nor a damaged previous one.
# The CLI itself writes to a hidden .tmp next to its output.
# The container is removed first: when only this script is killed, it would go on downloading.
trap 'docker rm -f "$container" >/dev/null 2>&1 || true; rm -f "$dir/$partial" "$dir/.$partial.tmp"' EXIT

# No --compress: the tiles keep the brotli of the planet.
docker run --rm --name "$container" --user "$(id -u):$(id -g)" --volume "$dir:/data" "$IMAGE" convert \
  --bbox="$BBOX" --bbox-border="$BORDER" --min-zoom=0 --max-zoom=14 \
  "$SOURCE" "/data/$partial"

chmod 644 "$dir/$partial"
mv -f "$dir/$partial" "$dir/$name"
echo "$dir/$name"
