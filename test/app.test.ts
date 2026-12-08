import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, test } from 'vitest'
import { createApp, type App } from '../src/app.ts'
import { IncompleteRenderError } from '../src/errors.ts'
import { Limiter } from '../src/limiter.ts'
import type { RenderRequest } from '../src/request.ts'
import { PNG_SIGNATURE } from './fixtures/png.ts'

const valid = {
  tone: 'light',
  palette: 'track',
  tracks: [
    [
      [-1.55, 47.21],
      [-1.54, 47.2],
    ],
  ],
}

const servers: App[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))))
})

async function start(
  render: (req: RenderRequest) => Promise<Uint8Array> = async () =>
    Buffer.concat([PNG_SIGNATURE, Buffer.from('rest')]),
  limiter = new Limiter(2, 8)
) {
  const app = createApp({ render: async (req) => ({ image: await render(req) }) }, limiter)
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve))
  servers.push(app)
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
  const post = (body: unknown, path = '/v1/render') =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  return { app, base, post }
}

async function invalid(post: (b: unknown) => Promise<Response>, body: unknown, message?: RegExp) {
  const res = await post(body)
  expect(res.status).toBe(422)
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
  const json = await res.json()
  expect(json.error).toBe('invalid-request')
  if (message) expect(json.message).toMatch(message)
}

describe('POST /v1/render', () => {
  test('webp and the extent of the traces, when asked', async () => {
    const app = createApp(
      {
        render: async () => ({ image: Buffer.from('x'), extent: { width: 0.5, height: 2 / 7 } }),
      },
      new Limiter(2, 8)
    )
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve))
    servers.push(app)
    const res = await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/v1/render`, {
      method: 'POST',
      body: JSON.stringify({ ...valid, format: 'webp', maxRatio: 3.5 }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(res.headers.get('x-extent-width')).toBe('0.500000')
    expect(res.headers.get('x-extent-height')).toBe('0.285714')
  })

  test('422 on a bad format or maxRatio', async () => {
    const { post } = await start()
    await invalid(post, { ...valid, format: 'gif' }, /^format:/)
    await invalid(post, { ...valid, maxRatio: 0.5 }, /^maxRatio:/)
    await invalid(post, { ...valid, width: 256, maxRatio: 2 }, /^maxRatio:/)
    await invalid(post, { ...valid, width: 1024, height: 1024, maxRatio: 3 }, /^maxRatio:/)
  })

  test('200 image/png with the service output', async () => {
    let seen: RenderRequest | undefined
    const { post } = await start(async (req) => {
      seen = req
      return Buffer.concat([PNG_SIGNATURE, Buffer.from('x')])
    })
    const res = await post(valid)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    const body = Buffer.from(await res.arrayBuffer())
    expect(body.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
    expect(res.headers.get('content-length')).toBe(String(body.length))
    // Defaults of the contract.
    expect(seen).toMatchObject({ width: 512, height: 512, scale: 1, margin: 0.1 })
  })

  test('accepts null for optional fields and ignores unknown ones', async () => {
    const { post } = await start()
    const res = await post({ ...valid, width: null, scale: 1.0, margin: null, extra: 'x' })
    expect(res.status).toBe(200)
  })

  test('422 on every invalid body', async () => {
    const { post } = await start()
    await invalid(post, '{not json', /JSON/)
    await invalid(post, [], /object/)
    await invalid(post, { ...valid, tone: undefined }, /^tone:/)
    await invalid(post, { ...valid, palette: 'multitrack' }, /^palette:/)
    await invalid(post, { ...valid, tracks: [] }, /^tracks:/)
    await invalid(post, { ...valid, tracks: [[]] }, /^tracks\[0\]:/)
    await invalid(post, { ...valid, tracks: [[[1, 2, 3]]] }, /^tracks\[0\]\[0\]:/)
    await invalid(
      post,
      {
        ...valid,
        tracks: [
          [
            [1, 2],
            [1, 3],
            [1, 4],
            [1, 95],
          ],
        ],
      },
      /tracks\[0\]\[3\]: lat out of range/
    )
    await invalid(post, { ...valid, tracks: [[[181, 2]]] }, /lon out of range/)
    await invalid(post, { ...valid, width: 512.5 }, /^width:/)
    await invalid(post, { ...valid, height: 63 }, /^height:/)
    await invalid(post, { ...valid, scale: 5 }, /^scale:/)
    await invalid(post, { ...valid, margin: 0.6 }, /^margin:/)
  })

  test('422 above 500 000 points', async () => {
    const { post } = await start()
    const track = Array.from({ length: 250_001 }, () => [1, 2])
    await invalid(post, { ...valid, tracks: [track, track] }, /points/)
  })

  test('413 above 16 MiB', async () => {
    const { post } = await start()
    const res = await post('{"pad":"' + 'x'.repeat(16 * 1024 * 1024) + '"}')
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'payload-too-large' })
  })

  test('404 elsewhere, 405 with Allow on another method', async () => {
    const { base } = await start()
    const nf = await fetch(base + '/nope')
    expect(nf.status).toBe(404)
    expect(await nf.json()).toEqual({ error: 'not-found' })
    const get = await fetch(base + '/v1/render')
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    expect(await get.json()).toEqual({ error: 'method-not-allowed' })
  })

  test('502 with the failures', async () => {
    const failures = [{ url: 'https://t.test/1/2/3', reason: 'status 503' }]
    const { post } = await start(async () => {
      throw new IncompleteRenderError(failures)
    })
    const res = await post(valid)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'incomplete-render', failures })
  })

  test('500 on an unexpected error', async () => {
    const { post } = await start(async () => {
      throw new Error('boom')
    })
    const res = await post(valid)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'internal', message: 'boom' })
  })

  test('503 with Retry-After when the limiter is full', async () => {
    const limiter = new Limiter(1, 0)
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const { post } = await start(async () => {
      await held
      return PNG_SIGNATURE
    }, limiter)
    const first = post(valid)
    while (limiter.active === 0) await new Promise((r) => setTimeout(r, 5))
    const busy = await post(valid)
    expect(busy.status).toBe(503)
    expect(busy.headers.get('retry-after')).toBe('5')
    expect(await busy.json()).toEqual({ error: 'busy' })
    release()
    expect((await first).status).toBe(200)
  })
})

describe('GET /health', () => {
  test('200 ok, then 503 draining after setDraining, and render refuses too', async () => {
    const { app, base, post } = await start()
    const ok = await fetch(base + '/health')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ status: 'ok' })
    app.setDraining()
    const draining = await fetch(base + '/health')
    expect(draining.status).toBe(503)
    expect(await draining.json()).toEqual({ status: 'draining' })
    const render = await post(valid)
    expect(render.status).toBe(503)
    expect(await render.json()).toEqual({ error: 'shutting-down' })
  })
})
