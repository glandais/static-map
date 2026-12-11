import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { containerBytes } from './fixtures/container.ts'

/** Run before the server, in its process: no network, every outgoing request gets a 503. */
const NO_NETWORK = 'data:text/javascript,globalThis.fetch=async()=>new Response("",{status:503})'
const SERVER = join(import.meta.dirname, '../src/server.ts')

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'static-map-'))
})
afterAll(() => rm(dir, { recursive: true }))

function start(tilesFile: string, port: number) {
  const child = spawn(process.execPath, ['--import', NO_NETWORK, SERVER], {
    env: { ...process.env, TILES_FILE: tilesFile, PORT: String(port) },
    timeout: 15_000, // never left behind, even by a test that fails
  })
  const out = { text: '' }
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => (out.text += chunk))
  }
  return { child, out }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0)
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  server.close()
  await once(server, 'close')
  return port
}

/** The URLs the server asks for, all refused, to draw the tile 0/0/0 alone. */
async function askedUrls(tilesFile: string): Promise<string[]> {
  const port = await freePort()
  const { child, out } = start(tilesFile, port)
  try {
    while (!out.text.includes('listening')) {
      if (child.exitCode !== null) throw new Error(out.text)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const response = await fetch(`http://127.0.0.1:${port}/v1/render`, {
      method: 'POST',
      body: JSON.stringify({
        tone: 'light',
        palette: 'track',
        margin: 0,
        tracks: [
          [
            [-180, 90],
            [180, -90],
          ],
        ],
      }),
    })
    const { failures } = (await response.json()) as { failures: { url: string }[] }
    return failures.map((f) => f.url)
  } finally {
    child.kill('SIGKILL')
  }
}

const TILE = 'https://tiles.versatiles.org/tiles/osm-vector/0/0/0'

test(
  'TILES_FILE: the server reads the tiles from it, and nothing else',
  { timeout: 20_000 },
  async () => {
    const path = join(dir, 'ok.versatiles')
    await writeFile(path, containerBytes(Buffer.alloc(0)))
    const urls = await askedUrls(path)
    expect(urls).not.toContain(TILE)
    expect(urls.some((url) => url.includes('/sprites/'))).toBe(true)
  }
)

test('TILES_FILE empty: the tiles come from the network', { timeout: 20_000 }, async () => {
  expect(await askedUrls('')).toContain(TILE)
})

test('TILES_FILE missing: the server refuses to start', { timeout: 20_000 }, async () => {
  const path = join(dir, 'missing.versatiles')
  const { child, out } = start(path, 0)
  const [code] = await once(child, 'close')
  expect(code).toBe(1)
  expect(out.text).toContain(`TILES_FILE ${path}: ENOENT`)
})
