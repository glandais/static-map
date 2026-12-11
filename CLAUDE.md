# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Extracted, with its history, from the `static-map/` folder of [glandais/pedalons](https://github.com/glandais/pedalons)
("pedalons" below), whose backend is the main client. Paths, plans and ledger ids (`OPS-72`, `API-238`, `OPS-73`) cited
in the older commits are those of that repository.

static-map renders the **thumbnails** (route, ride, trip, GPX preview): the `cycling-road` basemap with the
traces on it, as a PNG or a WebP, with [`@versatiles/png-renderer`](https://github.com/versatiles-org/versatiles-svg-renderer).
The backend sends the geometry and a palette name; the service frames, draws and refuses an incomplete map.
It has no authentication: keep it on an internal network, next to its caller.

## Commands

```bash
pnpm install                       # needs Node 26 (.nvmrc) and pnpm 12 (corepack)
pnpm start                         # node src/server.ts on :8080 (PORT), no build step: Node strips the types
pnpm test                          # Vitest (watch mode); `pnpm test run` once. No network: the fetch is simulated
pnpm typecheck                     # tsc -p . (noEmit); tsc only checks, it never emits
pnpm format                        # Prettier (format:check in CI)
bash check.sh                      # install --frozen-lockfile + format + typecheck + test
docker build -t static-map:dev .
```

A real render, once the image runs (`docker run --rm -p 127.0.0.1:18004:8080 static-map:dev`):

```bash
curl -s -X POST localhost:18004/v1/render -H 'content-type: application/json' \
  -d '{"tone":"light","palette":"track","tracks":[[[-1.55,47.21],[-1.54,47.2]]]}' -o map.png
```

## Architecture

```
src/
├── server.ts          # entry point: styles, service, Limiter(2, 8), listen, SIGTERM drain (30 s at most)
├── app.ts             # node:http routing, body reading (16 MiB), error → status mapping, setDraining()
├── request.ts         # parseRenderRequest: defaults, bounds, ValidationError "path: reason"
├── renderer.ts        # createRenderService: one PNGMapRenderer "slot" per tone, guardedFetch, FailureLog, recycling
├── frame.ts           # mercator framing (centre, fractional zoom; squareFrame for maxRatio) and world-pixel projection
├── simplify.ts        # iterative Douglas-Peucker
├── trace.ts           # traceStrokes (colours/widths/dashes, pure) and drawTraces (canvas)
├── limiter.ts         # 2 renders at once, 8 waiting, BusyError beyond
├── errors.ts          # ValidationError, BusyError, IncompleteRenderError, PayloadTooLargeError
├── styles.ts          # loads styles/*.json at start
├── tilesFile.ts       # TILES_FILE: checks the .versatiles container at start, wraps fetch to read the tiles in it
└── mapColors.generated.ts   # GENERATED in pedalons from contracts/map-colors.yaml — never edit
styles/                # cycling-road.json, cycling-road-dark.json: the road variants of github.com/glandais/cycling-style
tools/                 # extract-france.sh: makes data/france.versatiles (git-ignored), for TILES_FILE
test/                  # Vitest; fixtures/style.ts is a minimal style + a programmable fake fetch
```

Traces are drawn **on the canvas** returned by `renderCanvas` (through `renderer.project`), not as GeoJSON layers of
the style: a `PNGMapRenderer`'s style is fixed at construction, so a trace in the style would need one renderer per
request and lose the tile cache, the sprite and the glyphs. The trace therefore sits above the labels.

## HTTP contract (v1)

"The backend" is pedalons' (`StaticMapClient`).

Plain HTTP/1.1 on port 8080 (`PORT`). No authentication.

### POST /v1/render

Request: header `Content-Type: application/json` (sent by the backend; the service does not check it),
`Accept: image/png` (same, ignored). JSON body, an object, at most 16 MiB (16 777 216 bytes):

```json
{
  "tone": "light",
  "palette": "track",
  "width": 512,
  "height": 512,
  "scale": 1,
  "margin": 0.1,
  "maxRatio": 3.5,
  "widen": 2,
  "format": "webp",
  "tracks": [
    [
      [-1.55, 47.21],
      [-1.54, 47.2]
    ]
  ]
}
```

- `tone`: REQUIRED, exact string `light` or `dark`. Picks the style (light → `styles/cycling-road.json`, dark →
  `styles/cycling-road-dark.json`) and the colour set `MAP_PALETTE[tone]`.
- `palette`: REQUIRED, exact string (case included) `track` or `multiTrack`. `track` = every trace in `roles.track` of
  the tone; `multiTrack` = `sets.multiTrack[i % n]` for trace `i`, dashed if `i >= n`.
- `width`, `height`: optional integers 64..2048, default 512 (map units = CSS px).
- `scale`: optional number 1..4, default 1 (density; the PNG is `width*scale` × `height*scale` px).
- `margin`: optional number 0..0.5, default 0.1.
- `maxRatio`: optional number 1..8, needs `width` = `height` and `width * max(maxRatio, widen)` ≤ 2048. Absent: the image is exactly
  `width` × `height`. Present: the image is a larger **square** that fills any box from 1:1 to `maxRatio`:1 with map
  around the whole trace (see Framing), and the answer carries the extent of the traces.
- `widen`: optional number 1..8, default 1, read with `maxRatio` only: the square is at least that many times as wide as
  the extent, so that a client can keep the trace clear of what it lays on the sides of the box (the day box).
- `format`: optional `png` (default) or `webp` (quality 92).
- `tracks`: REQUIRED, 1 to 1000 traces; a trace has at least 1 point; a point is an array of EXACTLY 2 finite numbers
  `[lon, lat]`, lon ∈ [-180, 180], lat ∈ [-90, 90]; at most 500 000 points in all.

Unknown fields are ignored. `null` for an optional field means absent. An expected integer (`width`, `height`)
refuses 512.5. The backend always sends the 10 fields: `tone`, `palette`, `width=512`, `height=512`, `scale=1.5`,
`margin=0.1`, `maxRatio=3.5`, `widen=2`, `format=webp`, `tracks` (one per Path, in order, coordinates rounded to 1e-6).

Responses (every error is `Content-Type: application/json; charset=utf-8`):

| Status | Body                                                                                                                                                          | When                                                                                                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    | `image/png` or `image/webp` + `Content-Length`; with `maxRatio`, `X-Extent-Width` and `X-Extent-Height`                                                       | the whole basemap and the traces; no other 2xx                                                                                                                                                                       |
| 404    | `{"error":"not-found"}`                                                                                                                                       | unknown path                                                                                                                                                                                                         |
| 405    | `{"error":"method-not-allowed"}` + `Allow: POST`                                                                                                              | another method on `/v1/render`                                                                                                                                                                                       |
| 413    | `{"error":"payload-too-large"}`                                                                                                                               | body over 16 MiB                                                                                                                                                                                                     |
| 422    | `{"error":"invalid-request","message":"<field path>: <reason>"}`                                                                                              | unreadable JSON, body not an object, missing field, wrong type, bound or enum (e.g. `tracks[0][3]: lat out of range`, `tone: expected light or dark`)                                                                |
| 500    | `{"error":"internal","message":"…"}`                                                                                                                          | unexpected exception in the render                                                                                                                                                                                   |
| 502    | `{"error":"incomplete-render","failures":[{"url":"https://…","reason":"status 503" \| "timeout" \| "network: <message>"}]}` (20 entries at most, one per URL) | an outgoing request (tile, TileJSON, sprite json/png including `@2x`, glyphs) failed during the render: status outside 200..299, network error, body read error, or 10 s exceeded. No PNG. **Whole map or nothing.** |
| 503    | `{"error":"busy"}` + `Retry-After: 5`                                                                                                                         | 2 renders running and 8 waiting; or `{"error":"shutting-down"}` after SIGTERM                                                                                                                                        |

Timeouts: 10 s per outgoing request on the service side (body included), no overall render timeout; the backend uses 3 s
to connect and 30 s to read. The backend treats **any** status other than 200, any transport error and any 200 body that
is not a WebP (`RIFF….WEBP`) or comes without the two extent headers as a failure: `IOException`, no file left behind.

Framing (done by the service; the backend sends neither centre nor zoom): normalised mercator `x=(lon+180)/360`,
`y=(1−ln(tan φ+sec φ)/π)/2` with latitude clamped to ±85.05112878; extent of all the points; `d = max(dx, dy)·margin/2`
added on each side; `zoom = min(log2(width/(512·dx')), log2(height/(512·dy')))` (an infinite term when the extent is
null), clamped to [0, 15], 15 when both are infinite; centre = mercator middle of the widened extent. No antimeridian
handling: a trace that crosses it is framed on the whole world.

With `maxRatio` (`squareFrame`): same centre and zoom, as if in a `width` square; the **extent** is the traces plus the
same margin on every side, its longer side being exactly `width` map px (the margin grows when the zoom is clamped). The
image is the square of side `ceil(max(widen · extentWidth, maxRatio · extentHeight))`, centred on the traces: 1024 px for an
east–west trace, up to 1792 for a round or north–south one. `X-Extent-Width` / `X-Extent-Height` are the extent as
fractions of that side. A box of W × H shows the image at side `min(W / width, H / height)`, centred: the whole extent is
visible and, up to `maxRatio`, the map covers the box.

Drawing: Douglas-Peucker at 0.5 px (map units) at the
chosen zoom; a casing of the tone, `stroke.track.width + 2·stroke.track.casing` (10) wide, then the stroke of
`stroke.track.width` (6), round caps and joins; dashed traces (`multiTrack`, `i >= n`): dash `stroke.trackMuted.dash ×
stroke.track.width` (`[12, 9]`), flat cap. Order: all the casings, then the solid strokes, then the dashed ones, each in
trace order.

### GET /health

`200 {"status":"ok"}` once both styles are loaded and both renderers created; `503 {"status":"draining"}` after
SIGTERM. It contacts no external server: an outage of tiles.versatiles.org must not fail the healthcheck, nor a deployment.

### Image

`ghcr.io/glandais/static-map`, linux/amd64 and linux/arm64, published by `.github/workflows/docker.yml`: `develop` →
`:develop` and `:latest`, tag `v1.2.3` → `:1.2.3` and `:1.2`, and `:sha-<short>` each time. The container listens on
8080 (`PORT`, default 8080), answers `GET /health`, and needs no volume and no variable. `TILES_FILE` is optional, with
the read-only volume that holds the file.

The `Dockerfile` has **no BuildKit-only syntax** (no `RUN --mount`, no `# syntax=`), so that Testcontainers, whose
docker-java uses the classic builder, can build it.

### Local tiles (`TILES_FILE`)

```bash
tools/extract-france.sh            # data/france.versatiles: never in git nor in the image
docker run --rm -p 127.0.0.1:18004:8080 -v "$PWD/data/france.versatiles:/data/france.versatiles:ro" \
  -e TILES_FILE=/data/france.versatiles static-map:dev
```

Path of a `.versatiles` container of MVT tiles, from which the `https://tiles.versatiles.org/tiles/osm-vector/{z}/{x}/{y}`
tiles are read. Unset or empty: every tile comes from the network, and no file is opened. Set but missing, unreadable,
truncated or not MVT: the service exits with code 1 at start. The file must be readable by uid 1000 (`USER node`).

- The wrapper is the `baseFetch` of the renderers, so under `guardedFetch` (10 s timeout, failures, 502).
- A tile absent from the file is asked to the network, **never answered 204 or 404**: the library would draw a blank map,
  with a 200. Sprites and glyphs always come from the network.
- A read error is a 502 (`network: tiles file unreadable (…)`), not hidden by the network.
- The basemap in the file is frozen at the extract's date, next to up-to-date tiles outside it. The file stays open:
  replacing it needs a restart.

## Gotchas

- **`@versatiles/png-renderer` is pinned to 2.10.0, exactly** (no `^`; Dependabot ignores it). A bump goes through
  the bench (`tools/static-map-eval/` in pedalons), and `MapThumbnailRenderer.VERSION` in pedalons' backend goes up if the rendering
  changes: that is what redraws the existing thumbnails.
- **`tileCacheSize` is in BYTES** (default 128 MB in the library): the service uses 64 MiB. A bare `64` means no tile cache.
- **Any non-2xx is a 502.** The library keeps a 404/204 as "no such tile" and never asks again, and ignores a failed
  sprite silently, so `guardedFetch` throws instead of returning the status. The library also always asks for the
  `@2x` sprite before the 1x: a style whose sprite has no `@2x` would fail every render. Both current styles answer 200.
- **The renderer is recreated every 250 renders** (`recycleEvery`) and after any 502: a kept renderer holds memory
  without a visible bound (measured with 2.9.1; 2.10.0 fixes the leak, the recycling stays as a precaution), and a failed sprite or glyph range must not stay cached.
  Renders in flight keep the old one. A render overlapping another one's failure fails too, on purpose (the backend retries).
- **Never a coordinate in the logs**: they are members' data. One JSON line per render
  (`tone, palette, tracks, points, kept, zoom, ms, status`).
- **`src/mapColors.generated.ts` is generated** in pedalons, by `pnpm generate-map-colors` in its
  `frontend/` from its `contracts/map-colors.yaml`: copy the file from there, never edit it, and never write a colour or a width in `trace.ts`.
- **Node strips the types, nothing compiles them**: erasable syntax only (no `enum`, `namespace`, parameter properties),
  relative imports with the `.ts` extension, `import type` for types.
- **Douglas-Peucker is quadratic on adversarial input** (an ordered zigzag whose points all stay); real traces are not.
  The 500 000 point and 16 MiB bounds are what limit it.
- **Changing the basemap** means replacing `styles/` here (and `TILE_URL` in `tilesFile.ts` if the tiles move: a test
  checks that it matches the styles) and raising `MapThumbnailRenderer.VERSION` in pedalons' backend.
- **Dependencies are installed in the image** (`pnpm install --frozen-lockfile`), never copied from the host:
  `@napi-rs/canvas` ships a binary per platform.
- **The Node version is in two places**, `.nvmrc` (CI) and the `Dockerfile`: Dependabot only bumps the second, change both.
