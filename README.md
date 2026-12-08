# static-map

A small HTTP service that renders GPS traces on a cycling basemap, as a PNG or a WebP. Send the geometry: the service frames it,
draws the map and the traces, and answers with the image, or with an error if any part of the basemap is missing.

Node 26, TypeScript, [`@versatiles/png-renderer`](https://github.com/versatiles-org/versatiles-svg-renderer); no browser
and no GPU. The tiles, glyphs and sprites come from [tiles.versatiles.org](https://tiles.versatiles.org), so the service
needs outgoing network access.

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

The only variable is `PORT` (default 8080). The full contract (errors, limits, framing) is in
[CLAUDE.md](CLAUDE.md#http-contract-v1).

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

Code under the [PolyForm Noncommercial License 1.0.0](LICENSE).
