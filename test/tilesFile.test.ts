import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { IncompleteRenderError } from '../src/errors.ts'
import { createRenderService, type StyleSpecification } from '../src/renderer.ts'
import type { RenderRequest } from '../src/request.ts'
import { loadStyles } from '../src/styles.ts'
import { createFetch, openTilesFile, tilesFileFetch, type TileSource } from '../src/tilesFile.ts'
import { containerBytes } from './fixtures/container.ts'
import { decodePng, pixel } from './fixtures/png.ts'
import { BACKGROUND, fixtureStyle, mockFetch } from './fixtures/style.ts'

const TILES = 'https://tiles.versatiles.org/tiles/osm-vector/{z}/{x}/{y}'
const TILE = 'https://tiles.versatiles.org/tiles/osm-vector/14/8120/5710'

// An MVT with one layer, `land`, whose square polygon covers the whole tile.
const LAND_TILE = Buffer.from(
  '1a1f' +
    '7802' +
    '0a046c616e64' +
    '1212' +
    '1803' +
    '220e' +
    '0900001a80400000' +
    '8040ff3f000f' +
    '288020',
  'hex'
)
const LAND = '#cccccc'

function source(read: TileSource['getTileUncompressed']) {
  return { getTileUncompressed: vi.fn(read) }
}

function network() {
  return vi.fn<typeof globalThis.fetch>(async () => new Response('network'))
}

describe('tilesFileFetch', () => {
  test('a tile of the file: 200 with its bytes, the network is not asked', async () => {
    const tiles = source(async () => LAND_TILE)
    const base = network()
    const response = await tilesFileFetch(tiles, base)(TILE)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/vnd.mapbox-vector-tile')
    expect(Buffer.from(await response.arrayBuffer()).equals(LAND_TILE)).toBe(true)
    expect(tiles.getTileUncompressed).toHaveBeenCalledWith(14, 8120, 5710)
    expect(base).not.toHaveBeenCalled()
  })

  test('a tile absent from the file: the network, with the same init', async () => {
    const base = network()
    const init = { headers: { a: 'b' } }
    const response = await tilesFileFetch(
      source(async () => null),
      base
    )(TILE, init)
    expect(await response.text()).toBe('network')
    expect(base.mock.calls).toEqual([[TILE, init]])
  })

  test('a read error: thrown, without asking the network nor naming the tile', async () => {
    const tiles = source(async () => {
      throw new Error('x=8120')
    })
    const base = network()
    const error = await tilesFileFetch(tiles, base)(TILE).catch((e: Error) => e)
    // The library logs this message: never a coordinate in it.
    expect((error as Error).message).toBe('tiles file unreadable')
    expect(base).not.toHaveBeenCalled()
  })

  test.each([
    'https://tiles.versatiles.org/assets/sprites/base.json',
    'https://tiles.versatiles.org/assets/glyphs/noto_sans_regular/0-255.pbf',
    'https://tiles.versatiles.org/tiles/osm-vector/tiles.json',
    'https://tiles.versatiles.org/tiles/satellite/14/8120/5710',
    'https://tiles.versatiles.org/tiles/osm-vector/14/8120/5710.pbf',
    'https://fixture.test/tiles/osm-vector/14/8120/5710',
  ])('%s is left to the network, with its init', async (url) => {
    const tiles = source(async () => LAND_TILE)
    const base = network()
    const init = { signal: AbortSignal.timeout(1000) }
    await tilesFileFetch(tiles, base)(url, init)
    expect(base.mock.calls).toEqual([[url, init]])
    expect(tiles.getTileUncompressed).not.toHaveBeenCalled()
  })

  test('the tiles of both styles are the ones read from the file', async () => {
    for (const style of Object.values(await loadStyles())) {
      const templates = Object.values(style.sources).flatMap((s) => ('tiles' in s && s.tiles) || [])
      expect(templates.length).toBeGreaterThan(0)
      for (const template of templates) {
        const tiles = source(async () => LAND_TILE)
        const url = template.replace('{z}', '3').replace('{x}', '4').replace('{y}', '2')
        await tilesFileFetch(tiles, network())(url)
        expect(tiles.getTileUncompressed).toHaveBeenCalledWith(3, 4, 2)
      }
    }
  })
})

describe('a render with a tiles file', () => {
  const style = {
    ...fixtureStyle,
    sources: { ...fixtureStyle.sources, vec: { type: 'vector', tiles: [TILES], maxzoom: 14 } },
  } as StyleSpecification
  const request: RenderRequest = {
    tone: 'light',
    palette: 'track',
    width: 256,
    height: 256,
    scale: 1,
    margin: 0.1,
    widen: 1,
    format: 'png',
    tracks: [
      [
        [0.01, 0.01],
        [0.05, 0.03],
      ],
    ],
  }

  function setup(tiles: TileSource) {
    const mock = mockFetch()
    const warnings: string[] = []
    const service = createRenderService({
      styles: { light: style, dark: style },
      baseFetch: tilesFileFetch(tiles, mock.fetch),
      onLog: () => {},
      onWarning: (message) => warnings.push(message),
    })
    const tileUrls = () => mock.urls.filter((u) => u.includes('/tiles/'))
    return { mock, warnings, service, tileUrls }
  }

  test('the map is drawn from the file, the sprite and the glyphs come from the network', async () => {
    const { mock, service, tileUrls } = setup(source(async () => LAND_TILE))
    const img = decodePng((await service.render(request)).image)
    expect(pixel(img, 250, 5)).toBe(LAND)
    expect(tileUrls()).toEqual([])
    expect(mock.urls.some((u) => u.includes('/sprite'))).toBe(true)
    expect(mock.urls.some((u) => u.includes('/glyphs/'))).toBe(true)
  })

  test('outside the file, the tiles come from the network', async () => {
    const { service, tileUrls } = setup(source(async () => null))
    const img = decodePng((await service.render(request)).image)
    expect(pixel(img, 250, 5)).toBe(BACKGROUND)
    expect(tileUrls().length).toBeGreaterThan(0)
  })

  test('outside the file, a network failure still fails the render', async () => {
    const { mock, service, warnings, tileUrls } = setup(source(async () => null))
    mock.fail(/\/tiles\//, { kind: 'status', status: 404 })
    await expect(service.render(request)).rejects.toBeInstanceOf(IncompleteRenderError)
    // The warnings are logged: they name no tile.
    expect(tileUrls().length).toBeGreaterThan(0)
    expect(warnings.join('\n')).toContain('status 404')
    for (const url of tileUrls()) expect(warnings.join('\n')).not.toContain(url)
  })

  test('a read error: IncompleteRenderError, and no coordinate in the warnings', async () => {
    const { service, warnings, tileUrls } = setup(
      source(async () => {
        throw new Error('EIO at tile 8192')
      })
    )
    const error = await service.render(request).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(IncompleteRenderError)
    expect((error as IncompleteRenderError).failures[0].reason).toBe(
      'network: tiles file unreadable (EIO at tile 8192)'
    )
    expect(tileUrls()).toEqual([])
    expect(warnings.length).toBeGreaterThan(0)
    expect(warnings.join('\n')).not.toContain('8192')
  })
})

describe('TILES_FILE', () => {
  let dir: string
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'static-map-'))
  })
  afterAll(() => rm(dir, { recursive: true }))

  async function file(name: string, content: Uint8Array): Promise<string> {
    const path = join(dir, name)
    await writeFile(path, content)
    return path
  }

  test.each([undefined, ''])('%j: the fetch is the base one, untouched', async (path) => {
    const base = network()
    expect(await createFetch(path, base)).toBe(base)
  })

  test('a container of vector tiles: its tile is served, the others come from the network', async () => {
    const path = await file('ok.versatiles', containerBytes(LAND_TILE))
    const base = network()
    const fetch = await createFetch(path, base)
    const response = await fetch(TILES.replace('{z}/{x}/{y}', '0/0/0'))
    expect(Buffer.from(await response.arrayBuffer()).equals(LAND_TILE)).toBe(true)
    expect(base).not.toHaveBeenCalled()
    expect(await (await fetch(TILE)).text()).toBe('network')
  })

  test('refused: missing file', async () => {
    const path = join(dir, 'missing.versatiles')
    await expect(openTilesFile(path)).rejects.toThrow(`TILES_FILE ${path}: ENOENT`)
  })

  test('refused: a directory, which Docker creates when the mounted file is missing', async () => {
    await expect(openTilesFile(dir)).rejects.toThrow(`TILES_FILE ${dir}: not a file`)
  })

  test('refused: not a container', async () => {
    const path = await file('text.versatiles', Buffer.alloc(100, 'a'))
    await expect(openTilesFile(path)).rejects.toThrow('Invalid Container')
  })

  test('refused: an empty file', async () => {
    const path = await file('empty.versatiles', Buffer.alloc(0))
    await expect(openTilesFile(path)).rejects.toThrow('TILES_FILE')
  })

  test('refused: a truncated container', async () => {
    const path = await file('cut.versatiles', containerBytes(LAND_TILE).subarray(0, -1))
    await expect(openTilesFile(path)).rejects.toThrow('out of bounds')
  })

  test('refused: a container of images', async () => {
    const path = await file('png.versatiles', containerBytes(LAND_TILE, 0x10))
    await expect(openTilesFile(path)).rejects.toThrow('the tiles are png, mvt is needed')
  })
})
