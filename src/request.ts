import { ValidationError } from './errors.ts'
import type { MapTone } from './mapColors.generated.ts'
import type { PaletteName } from './trace.ts'

export const MAX_BODY_BYTES = 16 * 1024 * 1024
export const MAX_TRACKS = 1000
export const MAX_POINTS = 500_000
/** Map px of a side of the image. */
export const MAX_SIDE = 2048

export type ImageFormat = 'png' | 'webp'

export interface RenderRequest {
  tone: MapTone
  palette: PaletteName
  width: number
  height: number
  scale: number
  margin: number
  /** Present: a square image framed by `squareFrame`; absent: exactly width × height. */
  maxRatio?: number
  /** Read with maxRatio only: `SquareFrameOptions.widen`. */
  widen: number
  format: ImageFormat
  tracks: [number, number][][]
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const present = (v: unknown): boolean => v !== undefined && v !== null

function integer(body: Record<string, unknown>, name: string, def: number, lo: number, hi: number) {
  const v = body[name]
  if (!present(v)) return def
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    throw new ValidationError(`${name}: expected an integer`)
  }
  if (v < lo || v > hi) throw new ValidationError(`${name}: out of range ${lo}..${hi}`)
  return v
}

function decimal(body: Record<string, unknown>, name: string, def: number, lo: number, hi: number) {
  const v = body[name]
  if (!present(v)) return def
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new ValidationError(`${name}: expected a number`)
  }
  if (v < lo || v > hi) throw new ValidationError(`${name}: out of range ${lo}..${hi}`)
  return v
}

/** Validates a decoded JSON body against the contract (CLAUDE.md) and applies defaults. */
export function parseRenderRequest(body: unknown): RenderRequest {
  if (!isObject(body)) throw new ValidationError('body: expected a JSON object')

  const { tone, palette } = body
  if (tone !== 'light' && tone !== 'dark') throw new ValidationError('tone: expected light or dark')
  if (palette !== 'track' && palette !== 'multiTrack') {
    throw new ValidationError('palette: expected track or multiTrack')
  }
  const width = integer(body, 'width', 512, 64, MAX_SIDE)
  const height = integer(body, 'height', 512, 64, MAX_SIDE)
  const scale = decimal(body, 'scale', 1, 1, 4)
  const margin = decimal(body, 'margin', 0.1, 0, 0.5)

  const format = present(body.format) ? body.format : 'png'
  if (format !== 'png' && format !== 'webp') {
    throw new ValidationError('format: expected png or webp')
  }
  const widen = decimal(body, 'widen', 1, 1, 8)
  let maxRatio: number | undefined
  if (present(body.maxRatio)) {
    maxRatio = decimal(body, 'maxRatio', 1, 1, 8)
    if (width !== height) throw new ValidationError('maxRatio: expected width equal to height')
    if (width * Math.max(maxRatio, widen) > MAX_SIDE) {
      throw new ValidationError(`maxRatio: width * max(maxRatio, widen) over ${MAX_SIDE}`)
    }
  }

  const raw = body.tracks
  if (!Array.isArray(raw)) throw new ValidationError('tracks: expected an array')
  if (raw.length < 1 || raw.length > MAX_TRACKS) {
    throw new ValidationError(`tracks: expected 1..${MAX_TRACKS} tracks`)
  }
  let total = 0
  const tracks = raw.map((track: unknown, i: number) => {
    if (!Array.isArray(track) || track.length < 1) {
      throw new ValidationError(`tracks[${i}]: expected an array of at least 1 point`)
    }
    total += track.length
    if (total > MAX_POINTS) throw new ValidationError(`tracks: more than ${MAX_POINTS} points`)
    return track.map((p: unknown, j: number): [number, number] => {
      const where = `tracks[${i}][${j}]`
      if (!Array.isArray(p) || p.length !== 2) {
        throw new ValidationError(`${where}: expected [lon, lat]`)
      }
      const [lon, lat] = p
      if (typeof lon !== 'number' || typeof lat !== 'number' || !isFinite(lon) || !isFinite(lat)) {
        throw new ValidationError(`${where}: expected finite numbers`)
      }
      if (lon < -180 || lon > 180) throw new ValidationError(`${where}: lon out of range`)
      if (lat < -90 || lat > 90) throw new ValidationError(`${where}: lat out of range`)
      return [lon, lat]
    })
  })
  return { tone, palette, width, height, scale, margin, maxRatio, widen, format, tracks }
}
