import http from 'node:http'
import {
  BusyError,
  IncompleteRenderError,
  PayloadTooLargeError,
  ValidationError,
} from './errors.ts'
import type { Limiter } from './limiter.ts'
import type { RenderResult } from './renderer.ts'
import { MAX_BODY_BYTES, parseRenderRequest, type RenderRequest } from './request.ts'

export interface Renderer {
  render(request: RenderRequest): Promise<RenderResult>
}

export type App = http.Server & { setDraining(): void }

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  // A client that left while it waited: nothing to write to.
  if (res.destroyed || res.headersSent) return
  const payload = Buffer.from(JSON.stringify(body))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    ...headers,
  })
  res.end(payload)
}

/** Reads the body as a stream, giving up (PayloadTooLargeError) past MAX_BODY_BYTES. */
function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'])
    if (declared > MAX_BODY_BYTES) {
      reject(new PayloadTooLargeError())
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        req.removeAllListeners('data')
        reject(new PayloadTooLargeError())
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
    req.on('close', () => reject(new Error('client closed')))
  })
}

export function createApp(service: Renderer, limiter: Limiter): App {
  let draining = false

  async function render(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (draining) return sendJson(res, 503, { error: 'shutting-down' })
    let raw: Buffer
    try {
      raw = await readBody(req)
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(res, 413, { error: 'payload-too-large' }, { connection: 'close' })
        // Stop reading what the client still sends.
        res.once('finish', () => req.destroy())
      }
      return
    }
    let request: RenderRequest
    try {
      let json: unknown
      try {
        json = JSON.parse(raw.toString('utf8'))
      } catch {
        throw new ValidationError('body: invalid JSON')
      }
      request = parseRenderRequest(json)
    } catch (error) {
      if (error instanceof ValidationError) {
        return sendJson(res, 422, { error: 'invalid-request', message: error.message })
      }
      throw error
    }
    try {
      const { image, extent } = await limiter.run(() => service.render(request))
      if (res.destroyed) return
      res.writeHead(200, {
        'content-type': `image/${request.format}`,
        'content-length': image.length,
        ...(extent && {
          'x-extent-width': extent.width.toFixed(6),
          'x-extent-height': extent.height.toFixed(6),
        }),
      })
      res.end(image)
    } catch (error) {
      if (error instanceof BusyError) {
        sendJson(res, 503, { error: 'busy' }, { 'retry-after': '5' })
      } else if (error instanceof IncompleteRenderError) {
        sendJson(res, 502, { error: 'incomplete-render', failures: error.failures })
      } else {
        console.error('render failed', error)
        sendJson(res, 500, {
          error: 'internal',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  const server = http.createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]
    const done = (promise: Promise<void>) =>
      promise.catch((error) => {
        console.error('request failed', error)
        sendJson(res, 500, { error: 'internal', message: 'unexpected error' })
      })
    if (path === '/health') {
      if (req.method !== 'GET') return sendJson(res, 404, { error: 'not-found' })
      return draining
        ? sendJson(res, 503, { status: 'draining' })
        : sendJson(res, 200, { status: 'ok' })
    }
    if (path === '/v1/render') {
      if (req.method !== 'POST') {
        return sendJson(res, 405, { error: 'method-not-allowed' }, { allow: 'POST' })
      }
      return void done(render(req, res))
    }
    sendJson(res, 404, { error: 'not-found' })
  })
  return Object.assign(server, {
    setDraining() {
      draining = true
    },
  })
}
