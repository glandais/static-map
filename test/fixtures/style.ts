import type { StyleSpecification } from '../../src/renderer.ts'

/** A background that no trace colour looks like. */
export const BACKGROUND = '#ffeedd'

/** A minimal style that needs a tile, a sprite and glyphs, all on fixture.test. */
export const fixtureStyle = {
  version: 8,
  sprite: 'https://fixture.test/sprite',
  glyphs: 'https://fixture.test/glyphs/{fontstack}/{range}.pbf',
  sources: {
    vec: { type: 'vector', tiles: ['https://fixture.test/tiles/{z}/{x}/{y}'], maxzoom: 14 },
    label: {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [0, 0] },
      },
    },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': BACKGROUND } },
    {
      id: 'land',
      type: 'fill',
      source: 'vec',
      'source-layer': 'land',
      paint: { 'fill-color': '#cccccc' },
    },
    {
      id: 'label',
      type: 'symbol',
      source: 'label',
      layout: {
        'text-field': 'A',
        'text-font': ['noto_sans_regular'],
        'icon-image': 'marker',
      },
    },
  ],
} as unknown as StyleSpecification

// 1x1 transparent PNG.
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

export type Fault = { kind: 'status'; status: number } | { kind: 'network' } | { kind: 'hang' }

/** A fetch that serves the fixture, records every URL, and can be told to fail by URL pattern. */
export function mockFetch() {
  const urls: string[] = []
  const faults: { pattern: RegExp; fault: Fault }[] = []
  const fetch = (async (input: unknown, init?: { signal?: AbortSignal }) => {
    const url = String(input)
    urls.push(url)
    const hit = faults.find((f) => f.pattern.test(url))
    if (hit?.fault.kind === 'status') return new Response('nope', { status: hit.fault.status })
    if (hit?.fault.kind === 'network') throw new TypeError('fetch failed')
    // Never answers and ignores the signal: the service must cut it itself.
    if (hit?.fault.kind === 'hang') return new Promise<Response>(() => {})
    void init
    if (url.endsWith('.png')) {
      return new Response(PNG_1X1, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    if (url.includes('/sprite')) {
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(new Uint8Array(0), { status: 200 })
  }) as typeof globalThis.fetch
  return {
    fetch,
    urls,
    fail(pattern: RegExp, fault: Fault) {
      faults.push({ pattern, fault })
    },
    clearFaults() {
      faults.length = 0
    },
  }
}
