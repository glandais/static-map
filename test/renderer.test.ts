import { describe, expect, test } from 'vitest'
import { IncompleteRenderError } from '../src/errors.ts'
import { MAP_PALETTE } from '../src/mapColors.generated.ts'
import { createRenderService } from '../src/renderer.ts'
import type { RenderRequest } from '../src/request.ts'
import { decodePng, pixel, PNG_SIGNATURE } from './fixtures/png.ts'
import { BACKGROUND, fixtureStyle, mockFetch } from './fixtures/style.ts'

const request: RenderRequest = {
  tone: 'light',
  palette: 'track',
  width: 256,
  height: 256,
  scale: 1,
  margin: 0.1,
  widen: 1,
  format: 'png' as const,
  tracks: [
    [
      [0.01, 0.01],
      [0.05, 0.03],
    ],
  ],
}

function setup(extra: { fetchTimeoutMs?: number; recycleEvery?: number } = {}) {
  const mock = mockFetch()
  const logs: string[] = []
  const service = createRenderService({
    styles: { light: fixtureStyle, dark: fixtureStyle },
    baseFetch: mock.fetch,
    onLog: (line) => logs.push(line),
    onWarning: () => {},
    ...extra,
  })
  return { mock, logs, service }
}

async function failure(promise: Promise<unknown>): Promise<IncompleteRenderError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(IncompleteRenderError)
  return error as IncompleteRenderError
}

describe('render service', () => {
  test('all 200: a PNG with the trace colour on the trace, after asking tile, sprite and glyphs', async () => {
    const { mock, service, logs } = setup()
    const { image: png } = await service.render(request)
    expect(Buffer.from(png).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)

    // The test must not pass on an empty map: the fixture has to reach all three kinds of resource.
    expect(mock.urls.some((u) => u.includes('/tiles/'))).toBe(true)
    expect(mock.urls.some((u) => u.includes('/sprite'))).toBe(true)
    expect(mock.urls.some((u) => u.includes('/glyphs/'))).toBe(true)

    const img = decodePng(png)
    expect(img.width).toBe(256)
    expect(pixel(img, 128, 128)).toBe(MAP_PALETTE.light.roles.track)
    expect(pixel(img, 4, 4)).not.toBe(MAP_PALETTE.light.roles.track)
    expect(pixel(img, 250, 5)).toBe(BACKGROUND)

    // The log line holds no coordinate.
    const line = JSON.parse(logs[0])
    expect(Object.keys(line).sort()).toEqual(
      ['kept', 'ms', 'palette', 'points', 'status', 'tone', 'tracks', 'zoom'].sort()
    )
    expect(line.status).toBe('ok')
    expect(logs[0]).not.toContain('0.05')
  })

  test('scale 2 doubles the pixels and keeps the trace in place', async () => {
    const { service } = setup()
    const img = decodePng((await service.render({ ...request, scale: 2 })).image)
    expect(img.width).toBe(512)
    expect(img.height).toBe(512)
    expect(pixel(img, 256, 256)).toBe(MAP_PALETTE.light.roles.track)
  })

  test('a tile in 503: 502 naming the tile URL and the status', async () => {
    const { mock, service } = setup()
    mock.fail(/\/tiles\//, { kind: 'status', status: 503 })
    const error = await failure(service.render(request))
    expect(error.failures.length).toBeGreaterThan(0)
    expect(error.failures[0].url).toContain('https://fixture.test/tiles/')
    expect(error.failures[0].reason).toBe('status 503')
    // One entry per URL.
    expect(new Set(error.failures.map((f) => f.url)).size).toBe(error.failures.length)
  })

  test('a sprite in 503: 502', async () => {
    const { mock, service } = setup()
    mock.fail(/\/sprite/, { kind: 'status', status: 503 })
    const error = await failure(service.render(request))
    expect(error.failures.some((f) => f.url.includes('/sprite'))).toBe(true)
  })

  test('a glyph range in 503: 502', async () => {
    const { mock, service } = setup()
    mock.fail(/\/glyphs\//, { kind: 'status', status: 503 })
    const error = await failure(service.render(request))
    expect(error.failures.some((f) => f.url.includes('/glyphs/'))).toBe(true)
  })

  test('a network error: reason network', async () => {
    const { mock, service } = setup()
    mock.fail(/\/tiles\//, { kind: 'network' })
    const error = await failure(service.render(request))
    expect(error.failures[0].reason).toMatch(/^network: /)
  })

  test('a fetch that never answers is cut after the timeout', async () => {
    const { mock, service } = setup({ fetchTimeoutMs: 50 })
    mock.fail(/\/tiles\//, { kind: 'hang' })
    const error = await failure(service.render(request))
    expect(error.failures[0].reason).toBe('timeout')
  })

  test('after a failure the next render, all 200, succeeds on a fresh renderer', async () => {
    const { mock, service } = setup()
    mock.fail(/\/tiles\//, { kind: 'status', status: 503 })
    await failure(service.render(request))
    const before = service.created
    mock.clearFaults()
    mock.urls.length = 0
    const { image: png } = await service.render(request)
    expect(Buffer.from(png).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
    expect(before).toBe(3) // light and dark at start, light again after the failure
    // The fresh renderer asked again for the sprite and the glyphs.
    expect(mock.urls.some((u) => u.includes('/sprite'))).toBe(true)
    expect(mock.urls.some((u) => u.includes('/glyphs/'))).toBe(true)
  })

  test('recycleEvery 2: the third render of a tone creates a new renderer', async () => {
    const { service } = setup({ recycleEvery: 2 })
    expect(service.created).toBe(2)
    await service.render(request)
    await service.render(request)
    expect(service.created).toBe(2)
    await service.render(request)
    expect(service.created).toBe(3)
    // The other tone is not touched.
    await service.render({ ...request, tone: 'dark' })
    expect(service.created).toBe(3)
  })
})
