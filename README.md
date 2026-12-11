# static-map

A small HTTP service that renders GPS traces on a cycling basemap, as a PNG or a WebP. Send the geometry: the service frames it,
draws the map and the traces, and answers with the image, or with an error if any part of the basemap is missing.

Node 26, TypeScript, [`@versatiles/png-renderer`](https://github.com/versatiles-org/versatiles-svg-renderer); no browser
and no GPU. The basemap is [cycling-style](https://github.com/glandais/cycling-style), in its road cycling variants, light
and dark ([live map](https://glandais.github.io/cycling-style/)).

The service needs outgoing network access: the tiles, glyphs and base sprites come from
[tiles.versatiles.org](https://tiles.versatiles.org), the cycling sprites from `glandais.github.io`. The tiles can also be
read from [a local file](#tiles-from-a-local-file).

## Run

```bash
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/glandais/static-map:latest
```

```bash
curl -s -X POST localhost:8080/v1/render -H 'content-type: application/json' \
  -d '{"tone":"light","palette":"track","tracks":[[[-1.55,47.21],[-1.54,47.2]]]}' -o map.png
```

The image is built for `linux/amd64` and `linux/arm64`. Tags: `latest` and `develop` (the `develop` branch), `1.2.3` and
`1.2` (tag `v1.2.3`), `sha-<short>`.

There is no authentication: do not expose the service publicly.

## Tiles from a local file

`TILES_FILE` is the path of a [`.versatiles`](https://docs.versatiles.org) file from which the vector tiles are read instead
of the network. `tools/extract-france.sh` makes one of metropolitan France (with Docker), in `data/france.versatiles`:

```bash
tools/extract-france.sh
docker run --rm -p 127.0.0.1:8080:8080 \
  -v "$PWD/data/france.versatiles:/data/france.versatiles:ro" -e TILES_FILE=/data/france.versatiles \
  ghcr.io/glandais/static-map:latest
```

- A tile that the file does not hold (a ride abroad) still comes from the network, as do the glyphs and the sprites: the
  service still needs its outgoing access.
- The map in the file is frozen at the date of the extract: extract it again, then restart the service, to update it.
- The file must be readable by uid 1000, the user of the container. If it is missing, unreadable or not a container of
  vector tiles, the service refuses to start.

## API

`POST /v1/render`, JSON body:

| Field             | Required | Value                                                                                                                    |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `tone`            | yes      | `light` or `dark`: the basemap and its trace colours                                                                     |
| `palette`         | yes      | `track` (one colour for all the traces) or `multiTrack` (one colour each)                                                |
| `tracks`          | yes      | 1 to 1000 traces, each an array of `[lon, lat]`; 500 000 points at most                                                  |
| `width`, `height` | no       | 64 to 2048, default 512                                                                                                  |
| `scale`           | no       | pixel density, 1 to 4, default 1                                                                                         |
| `margin`          | no       | 0 to 0.5, default 0.1                                                                                                    |
| `maxRatio`        | no       | 1 to 8, with `width` = `height`: a larger square, with enough map around the traces for any box from 1:1 to `maxRatio`:1 |
| `widen`           | no       | 1 to 8, default 1, with `maxRatio` only: the square is at least that many times as wide as the traces                    |
| `format`          | no       | `png` (default) or `webp`                                                                                                |

With `maxRatio`, `width * max(maxRatio, widen)` is at most 2048, and the `X-Extent-Width` and `X-Extent-Height` headers
give the extent of the traces, margin included, as fractions of the side of the image.

`GET /health` answers 200 when the service is ready, 503 while it shuts down.

The variables, both optional, are `PORT` (default 8080) and [`TILES_FILE`](#tiles-from-a-local-file). The full contract
(errors, limits, framing) is in [CLAUDE.md](CLAUDE.md#http-contract-v1).

## Examples

The requests are in [`examples/`](examples); `examples/render.sh [base URL]` renders them all again. Maps and routes
© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

```bash
curl -s localhost:8080/v1/render -d @examples/light.json -o light.png
```

### One trace, light or dark

```json
{ "tone": "light", "palette": "track", "tracks": [[[6.12, 45.9], …]] }
```

| [`"tone": "light"`](examples/light.json)                                    | [`"tone": "dark"`](examples/dark.json)                                      |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| ![Tour of Lake Annecy, blue trace on the light basemap](examples/light.png) | ![Tour of Lake Annecy, yellow trace on the dark basemap](examples/dark.png) |

### Several traces, one colour each

[`multi-track.json`](examples/multi-track.json), framed on all the traces:

```json
{ "tone": "light", "palette": "multiTrack", "width": 800, "height": 400, "tracks": [[…], […], […], […]] }
```

![Four routes from Annecy, each in its own colour](examples/multi-track.png)

### One image for boxes of any shape

[`max-ratio.json`](examples/max-ratio.json): the trace keeps the size it would have in a 256 px square, and the map goes on
around it. The same 768 px image, centred, fills a 256 × 256 box as well as a 768 × 256 one, with the whole trace visible.

```json
{ "tone": "light", "palette": "track", "width": 256, "height": 256, "maxRatio": 3, "format": "webp", "tracks": [[…]] }
```

<img src="examples/max-ratio.webp" width="512" alt="Tour of Lake Annecy in the middle of a wide square map">

The answer gives the part of the side that the trace takes, margin included:

```
X-Extent-Width: 0.212750
X-Extent-Height: 0.333333
```

## Develop

```bash
corepack enable
pnpm install
pnpm start        # :8080, no build step
bash check.sh     # install, format, typecheck, tests (no network)
```

## Attribution and licence

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The image carries no attribution text:
show it next to the maps you publish.

Code under the [Apache License 2.0](LICENSE).
