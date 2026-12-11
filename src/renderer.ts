import { PNGMapRenderer } from '@versatiles/png-renderer'
import type { FetchFunction } from '@versatiles/png-renderer'
import { IncompleteRenderError, type Failure } from './errors.ts'
import { frame, squareFrame, toWorldPx } from './frame.ts'
import type { MapTone } from './mapColors.generated.ts'
import type { RenderRequest } from './request.ts'
import { simplify } from './simplify.ts'
import { drawTraces, traceStrokes } from './trace.ts'

export type StyleSpecification = ConstructorParameters<typeof PNGMapRenderer>[0]['style']

const MAX_REPORTED = 20
const MAX_LOGGED = 200
/** Douglas-Peucker tolerance, in map px at the chosen zoom. */
const TOLERANCE_PX = 0.5
/** High: imgproxy encodes the image again, at the size each box asks for. */
const WEBP_QUALITY = 92

interface FailureEntry extends Failure {
  seq: number
}

/** The last outgoing requests that failed, numbered so that one render reads only its own span. */
export class FailureLog {
  seq = 0
  private entries: FailureEntry[] = []

  record(url: string, reason: string): void {
    this.entries.push({ seq: ++this.seq, url, reason })
    if (this.entries.length > MAX_LOGGED) this.entries.splice(0, this.entries.length - MAX_LOGGED)
  }

  mark(): number {
    return this.seq
  }

  since(mark: number): FailureEntry[] {
    return this.entries.filter((e) => e.seq > mark)
  }
}

class TimeoutError extends Error {}

function describe(error: unknown): string {
  if (error instanceof TimeoutError) return 'timeout'
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? ` (${error.cause.message})` : ''
    return `network: ${error.message}${cause}`
  }
  return `network: ${String(error)}`
}

/**
 * A fetch that fails loudly. The library keeps a 404/204 as "no such tile" and never asks again,
 * and ignores a failed sprite or glyph range silently, so every non-2xx answer, network error and
 * timeout is recorded and thrown instead: the render is then refused as a whole (whole map or
 * nothing). The body is read inside the timeout.
 */
export function guardedFetch(
  log: FailureLog,
  baseFetch: typeof globalThis.fetch,
  timeoutMs: number
): FetchFunction {
  return async (url, init) => {
    const controller = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new TimeoutError())
      }, timeoutMs)
    })
    const work = (async () => {
      const response = await baseFetch(url, { headers: init?.headers, signal: controller.signal })
      return { response, body: await response.arrayBuffer() }
    })()
    // When the timeout wins, `work` may still reject later: nobody awaits it then.
    work.catch(() => {})
    let result: { response: Response; body: ArrayBuffer }
    try {
      result = await Promise.race([work, timeout])
    } catch (error) {
      log.record(url, describe(error))
      throw error
    } finally {
      clearTimeout(timer)
    }
    const { response, body } = result
    if (response.status < 200 || response.status > 299) {
      const reason = `status ${response.status}`
      log.record(url, reason)
      // The library logs this message: the URL of a tile is a coordinate, so it is not in it.
      throw new Error(reason)
    }
    const headers: Record<string, string> = {
      'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
    }
    const range = response.headers.get('content-range')
    if (range) headers['content-range'] = range
    const empty = response.status === 204 || response.status === 205
    return new Response(empty ? null : body, { status: response.status, headers })
  }
}

interface Slot {
  renderer: PNGMapRenderer
  log: FailureLog
  renders: number
}

export interface RenderServiceOptions {
  styles: Record<MapTone, StyleSpecification>
  baseFetch?: typeof globalThis.fetch
  fetchTimeoutMs?: number
  recycleEvery?: number
  /** In bytes, as in @versatiles/png-renderer. */
  tileCacheSize?: number
  onLog?: (line: string) => void
  onWarning?: (message: string) => void
}

export interface RenderResult {
  image: Uint8Array
  /** With `maxRatio` only: see `SquareFrame.extent`. */
  extent?: { width: number; height: number }
}

export interface RenderService {
  render(request: RenderRequest): Promise<RenderResult>
  /** Number of PNGMapRenderer created so far (tests). */
  readonly created: number
}

export function createRenderService(options: RenderServiceOptions): RenderService {
  const {
    styles,
    baseFetch = globalThis.fetch,
    fetchTimeoutMs = 10_000,
    recycleEvery = 250,
    tileCacheSize = 64 * 1024 * 1024,
    onLog = (line) => console.log(line),
    onWarning = (message) => console.warn(message),
  } = options

  let created = 0

  function newSlot(tone: MapTone): Slot {
    const log = new FailureLog()
    created++
    const renderer = new PNGMapRenderer({
      style: styles[tone],
      labels: 'glyphs',
      tileCacheSize,
      fetch: guardedFetch(log, baseFetch, fetchTimeoutMs),
      onWarning: (message) => onWarning(`[${tone}] ${message}`),
    })
    return { renderer, log, renders: 0 }
  }

  const slots: Record<MapTone, Slot> = { light: newSlot('light'), dark: newSlot('dark') }

  /** Replaces the slot, unless a concurrent render already did. */
  function replace(tone: MapTone, slot: Slot): void {
    if (slots[tone] === slot) slots[tone] = newSlot(tone)
  }

  function failuresOf(slot: Slot, mark: number): Failure[] {
    const seen = new Set<string>()
    const out: Failure[] = []
    for (const { url, reason } of slot.log.since(mark)) {
      if (seen.has(url) || out.length >= MAX_REPORTED) continue
      seen.add(url)
      out.push({ url, reason })
    }
    return out
  }

  async function render(req: RenderRequest): Promise<RenderResult> {
    const started = performance.now()
    let slot = slots[req.tone]
    if (slot.renders >= recycleEvery) {
      replace(req.tone, slot)
      slot = slots[req.tone]
    }
    slot.renders++
    const mark = slot.log.mark()
    const points = req.tracks.reduce((n, t) => n + t.length, 0)
    let kept = 0
    let zoom = 0
    let status = 'error'
    try {
      const square =
        req.maxRatio === undefined
          ? undefined
          : squareFrame(req.tracks, {
              size: req.width,
              margin: req.margin,
              maxRatio: req.maxRatio,
              widen: req.widen,
            })
      const { lon, lat, zoom: z } = square ?? frame(req.tracks, req)
      zoom = z
      const width = square?.side ?? req.width
      const height = square?.side ?? req.height
      const view = { width, height, scale: req.scale, lon, lat, zoom }

      let canvas
      try {
        canvas = await slot.renderer.renderCanvas(view)
      } catch (error) {
        const failures = failuresOf(slot, mark)
        if (failures.length === 0) throw error
        replace(req.tone, slot)
        status = 'incomplete'
        throw new IncompleteRenderError(failures)
      }
      // Cautious on purpose: a render overlapping another one's failure fails as well.
      const failures = failuresOf(slot, mark)
      if (failures.length > 0) {
        // The sprite and the glyphs will be asked again by the next renderer.
        replace(req.tone, slot)
        status = 'incomplete'
        throw new IncompleteRenderError(failures)
      }

      const tracks = req.tracks.map((track) => {
        const world = track.map(([tlon, tlat]) => [...toWorldPx(tlon, tlat, zoom), tlon, tlat])
        const simplified = simplify(world, TOLERANCE_PX)
        kept += simplified.length
        return simplified.map((p): [number, number] => [p[2], p[3]])
      })
      const strokes = traceStrokes(req.tone, req.palette, tracks.length)
      drawTraces(canvas.getContext('2d'), (p) => slot.renderer.project(view, p), tracks, strokes)
      const image =
        req.format === 'webp'
          ? await canvas.encode('webp', WEBP_QUALITY)
          : await canvas.encode('png')
      status = 'ok'
      return { image, extent: square?.extent }
    } finally {
      // Never any coordinate here: they are members' data.
      onLog(
        JSON.stringify({
          tone: req.tone,
          palette: req.palette,
          tracks: req.tracks.length,
          points,
          kept,
          zoom: Number(zoom.toFixed(2)),
          ms: Math.round(performance.now() - started),
          status,
        })
      )
    }
  }

  return {
    render,
    get created() {
      return created
    },
  }
}
