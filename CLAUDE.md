# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

See also the root `../CLAUDE.md` for full-stack context. Plan: `../docs/plans/2026-12-01-vignettes-versatiles.md`
(ledger `OPS-72` for this service, `API-238` for the backend that calls it, `OPS-73` for the removal of tileserver-gl).

static-map renders the **thumbnails** (route, ride, trip, GPX preview): the `cycling-road` basemap with the
traces on it, as a PNG, with [`@versatiles/png-renderer`](https://github.com/versatiles-org/versatiles-svg-renderer).
The backend sends the geometry and a palette name; the service frames, draws and refuses an incomplete map.
One instance per environment (staging, prod, e2e), in `docker-compose.yml`, internal only: no Traefik route, no
published port on a host.

## Commands

```bash
pnpm install                       # needs Node 24 (.nvmrc) and pnpm 12 (corepack)
pnpm start                         # node src/server.ts on :8080 (PORT), no build step: Node strips the types
pnpm test                          # Vitest (watch mode); `pnpm test run` once. No network: the fetch is simulated
pnpm typecheck                     # tsc -p . (noEmit); tsc only checks, it never emits
pnpm format                        # Prettier (format:check in CI)
bash check.sh                      # install --frozen-lockfile + format + typecheck + test
docker build -t pedalons-static-map:dev .   # the image the backend's tests build too
../build.sh static-map             # the deployment image, pedalons-static-map:${ENV_NAME}[-<sha12>]
```

A real render, once the image runs (`docker run --rm -p 127.0.0.1:18004:8080 pedalons-static-map:dev`):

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
├── frame.ts           # mercator framing (centre, fractional zoom) and world-pixel projection
├── simplify.ts        # iterative Douglas-Peucker
├── trace.ts           # traceStrokes (colours/widths/dashes, pure) and drawTraces (canvas)
├── limiter.ts         # 2 renders at once, 8 waiting, BusyError beyond
├── errors.ts          # ValidationError, BusyError, IncompleteRenderError, PayloadTooLargeError
├── styles.ts          # loads styles/*.json at start
└── mapColors.generated.ts   # GENERATED from ../contracts/map-colors.yaml — never edit
styles/                # cycling-road.json, cycling-road-dark.json (copied from data/tileserver/styles/ at OPS-72)
test/                  # Vitest; fixtures/style.ts is a minimal style + a programmable fake fetch
```

Traces are drawn **on the canvas** returned by `renderCanvas` (through `renderer.project`), not as GeoJSON layers of
the style: a `PNGMapRenderer`'s style is fixed at construction, so a trace in the style would need one renderer per
request and lose the tile cache, the sprite and the glyphs. The trace therefore sits above the labels.

## HTTP contract (v1, internal, outside the public OpenAPI)

Written once here; the backend's `StaticMapClient` javadoc points to this section.

Host: service `static-map` of the network `${ENV_NAME}-net`, container port 8080, plain HTTP/1.1. Backend: property
`static-map.url` = `${STATIC_MAP_URL:http://static-map:8080}` (`%dev`: `${STATIC_MAP_URL:http://localhost:18004}`, the
port published on the loopback by `docker-compose.local.yml`). No authentication.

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
- `tracks`: REQUIRED, 1 to 1000 traces; a trace has at least 1 point; a point is an array of EXACTLY 2 finite numbers
  `[lon, lat]`, lon ∈ [-180, 180], lat ∈ [-90, 90]; at most 500 000 points in all.

Unknown fields are ignored. `null` for an optional field means absent. An expected integer (`width`, `height`)
refuses 512.5. The backend always sends the 7 fields: `tone`, `palette`, `width=512`, `height=512`, `scale=1` (JSON `1.0`
is accepted), `margin=0.1`, `tracks` (one per Path, in order, coordinates rounded to 1e-6).

Responses (every error is `Content-Type: application/json; charset=utf-8`):

| Status | Body                                                                                                                                                          | When                                                                                                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    | `image/png` + `Content-Length`                                                                                                                                | the whole basemap and the traces; no other 2xx                                                                                                                                                                       |
| 404    | `{"error":"not-found"}`                                                                                                                                       | unknown path                                                                                                                                                                                                         |
| 405    | `{"error":"method-not-allowed"}` + `Allow: POST`                                                                                                              | another method on `/v1/render`                                                                                                                                                                                       |
| 413    | `{"error":"payload-too-large"}`                                                                                                                               | body over 16 MiB                                                                                                                                                                                                     |
| 422    | `{"error":"invalid-request","message":"<field path>: <reason>"}`                                                                                              | unreadable JSON, body not an object, missing field, wrong type, bound or enum (e.g. `tracks[0][3]: lat out of range`, `tone: expected light or dark`)                                                                |
| 500    | `{"error":"internal","message":"…"}`                                                                                                                          | unexpected exception in the render                                                                                                                                                                                   |
| 502    | `{"error":"incomplete-render","failures":[{"url":"https://…","reason":"status 503" \| "timeout" \| "network: <message>"}]}` (20 entries at most, one per URL) | an outgoing request (tile, TileJSON, sprite json/png including `@2x`, glyphs) failed during the render: status outside 200..299, network error, body read error, or 10 s exceeded. No PNG. **Whole map or nothing.** |
| 503    | `{"error":"busy"}` + `Retry-After: 5`                                                                                                                         | 2 renders running and 8 waiting; or `{"error":"shutting-down"}` after SIGTERM                                                                                                                                        |

Timeouts: 10 s per outgoing request on the service side (body included), no overall render timeout; the backend uses 3 s
to connect and 30 s to read. The backend treats **any** status other than 200, any transport error and any 200 body that
does not start with the PNG signature (`89 50 4E 47 0D 0A 1A 0A`) as a failure: `IOException`, no file left behind.

Framing (done by the service; the backend sends neither centre nor zoom): normalised mercator `x=(lon+180)/360`,
`y=(1−ln(tan φ+sec φ)/π)/2` with latitude clamped to ±85.05112878; extent of all the points; `d = max(dx, dy)·margin/2`
added on each side; `zoom = min(log2(width/(512·dx')), log2(height/(512·dy')))` (an infinite term when the extent is
null), clamped to [0, 15], 15 when both are infinite; centre = mercator middle of the widened extent. No antimeridian
handling: a trace that crosses it is framed on the whole world. Drawing: Douglas-Peucker at 0.5 px (map units) at the
chosen zoom; a casing of the tone, `stroke.track.width + 2·stroke.track.casing` (10) wide, then the stroke of
`stroke.track.width` (6), round caps and joins; dashed traces (`multiTrack`, `i >= n`): dash `stroke.trackMuted.dash ×
stroke.track.width` (`[12, 9]`), flat cap. Order: all the casings, then the solid strokes, then the dashed ones, each in
trace order.

### GET /health

`200 {"status":"ok"}` once both styles are loaded and both renderers created; `503 {"status":"draining"}` after
SIGTERM. It contacts no external server: an outage of tiles.versatiles.org must not fail the healthcheck, nor a deployment.

### Image

`Dockerfile` builds from the `static-map/` context filtered by `.dockerignore`, **without BuildKit-only syntax** (no
`RUN --mount`, no `# syntax=`): the backend's tests (`StaticMapTestResource`) build it with Testcontainers, whose
docker-java uses the classic builder. The container listens on 8080 (`PORT`, default 8080), answers `GET /health`, and
needs no volume and no variable. Deployment image: `pedalons-static-map:${ENV_NAME}` + `…:${ENV_NAME}-<sha12>` (`build.sh`).

## Gotchas

- **`@versatiles/png-renderer` is pinned to 2.9.1, exactly** (no `^`; Dependabot ignores it). A bump goes through
  `../tools/static-map-eval/` (the bench), and `MapThumbnailRenderer.VERSION` in the backend goes up if the rendering
  changes: that is what redraws the existing thumbnails.
- **`tileCacheSize` is in BYTES** (default 128 MB in the library): the service uses 64 MiB. A bare `64` means no tile cache.
- **Any non-2xx is a 502.** The library keeps a 404/204 as "no such tile" and never asks again, and ignores a failed
  sprite silently, so `guardedFetch` throws instead of returning the status. The library also always asks for the
  `@2x` sprite before the 1x: a style whose sprite has no `@2x` would fail every render. Both current styles answer 200.
- **The renderer is recreated every 250 renders** (`recycleEvery`) and after any 502: a kept renderer holds memory
  without a visible bound (plan §2, measured at the lot 0), and a failed sprite or glyph range must not stay cached.
  Renders in flight keep the old one. A render overlapping another one's failure fails too, on purpose (the backend retries).
- **Never a coordinate in the logs**: they are members' data. One JSON line per render
  (`tone, palette, tracks, points, kept, zoom, ms, status`).
- **`src/mapColors.generated.ts` is generated** by `pnpm generate-map-colors` in `frontend/` from
  `contracts/map-colors.yaml`; never edit it, and never write a colour or a width in `trace.ts`.
- **Node strips the types, nothing compiles them**: erasable syntax only (no `enum`, `namespace`, parameter properties),
  relative imports with the `.ts` extension, `import type` for types. Node 24 may print an ExperimentalWarning.
- **Douglas-Peucker is quadratic on adversarial input** (an ordered zigzag whose points all stay); real traces are not.
  The 500 000 point and 16 MiB bounds are what limit it.
- **Changing the basemap** means replacing `styles/` here and raising `MapThumbnailRenderer.VERSION` in the backend.
  `data/tileserver/` still serves the old backend until `OPS-73`; the two copies of the style are not kept in step.
- **Dependencies are installed in the image** (`pnpm install --frozen-lockfile`), never copied from the host:
  `@napi-rs/canvas` ships a binary per platform.
