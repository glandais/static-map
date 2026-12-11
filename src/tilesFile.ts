import { stat } from 'node:fs/promises'
import { Container } from '@versatiles/container'

type Fetch = typeof globalThis.fetch

/** What is read of a `.versatiles` container once it is open. */
export type TileSource = Pick<Container, 'getTileUncompressed'>

/** The tiles of both styles, and nothing else: sprites and glyphs stay on the network. */
const TILE_URL = /^https:\/\/tiles\.versatiles\.org\/tiles\/osm-vector\/(\d+)\/(\d+)\/(\d+)$/

/**
 * Opens a local container of vector tiles. Throws when it is missing, unreadable or of another
 * kind: the service must not start on it.
 */
export async function openTilesFile(path: string): Promise<Container> {
  let container: Container | undefined
  try {
    // The library would take an http URL for a remote container, and Docker creates a directory
    // in place of a bind mount whose source is missing.
    if (!(await stat(path)).isFile()) throw new Error('not a file')
    container = new Container(path)
    const { tileFormat } = await container.getHeader()
    if (tileFormat !== 'mvt') throw new Error(`the tiles are ${tileFormat}, mvt is needed`)
    // Reads the index, which ends the file: a truncated copy is refused here, not at each render.
    await container.getTile(0, 0, 0)
    return container
  } catch (error) {
    await container?.close()
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`TILES_FILE ${path}: ${reason}`, { cause: error })
  }
}

/**
 * A fetch that reads the basemap's tiles in `tiles`, and everything else from `baseFetch`. A tile
 * which the file does not hold is asked to `baseFetch` too, never answered 204 or 404: the library
 * would draw nothing there, and the map would be blank with a 200.
 */
export function tilesFileFetch(tiles: TileSource, baseFetch: Fetch = globalThis.fetch): Fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const match = TILE_URL.exec(url)
    if (!match) return baseFetch(input, init)
    const [z, x, y] = match.slice(1).map(Number)
    let tile: Buffer | null
    try {
      tile = await tiles.getTileUncompressed(z, x, y)
    } catch (cause) {
      // Not hidden by the network: the render fails (502). The library logs this message, so it
      // must not tell which tile it was; the cause only goes in the answer.
      throw new Error('tiles file unreadable', { cause })
    }
    if (tile === null) return baseFetch(input, init)
    return new Response(new Uint8Array(tile), {
      status: 200,
      headers: { 'content-type': 'application/vnd.mapbox-vector-tile' },
    })
  }
}

/** The service's fetch: `baseFetch` itself when `path` (`TILES_FILE`) is unset or empty. */
export async function createFetch(
  path: string | undefined,
  baseFetch: Fetch = globalThis.fetch
): Promise<Fetch> {
  return path ? tilesFileFetch(await openTilesFile(path), baseFetch) : baseFetch
}
