// Framing of the thumbnail: the same mercator maths as the contract of static-map/CLAUDE.md.
// No antimeridian handling: a trace that crosses it is framed on the whole world.

export const MAX_LAT = 85.05112878
export const MAX_ZOOM = 15
const TILE = 512

export type Point = [number, number]

export interface Frame {
  lon: number
  lat: number
  zoom: number
}

export interface FrameOptions {
  width: number
  height: number
  margin: number
}

/** Normalised mercator x in [0, 1]. */
export function mercatorX(lon: number): number {
  return (lon + 180) / 360
}

/** Normalised mercator y in [0, 1], north at 0, latitude clamped to the mercator limits. */
export function mercatorY(lat: number): number {
  const phi = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180
  return (1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2
}

function unmercatorLat(y: number): number {
  const n = Math.PI * (1 - 2 * y)
  return (Math.atan(Math.sinh(n)) * 180) / Math.PI
}

/** Centre and (fractional) zoom that fit every point of every track, with a margin. */
export function frame(tracks: Point[][], { width, height, margin }: FrameOptions): Frame {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const track of tracks) {
    for (const [lon, lat] of track) {
      const x = mercatorX(lon)
      const y = mercatorY(lat)
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  const d = (Math.max(maxX - minX, maxY - minY) * margin) / 2
  minX -= d
  maxX += d
  minY -= d
  maxY += d
  const dx = maxX - minX
  const dy = maxY - minY
  const zx = Math.log2(width / (TILE * dx))
  const zy = Math.log2(height / (TILE * dy))
  const raw = Math.min(zx, zy)
  const zoom = Number.isFinite(raw) ? Math.max(0, Math.min(MAX_ZOOM, raw)) : MAX_ZOOM
  return {
    lon: ((minX + maxX) / 2) * 360 - 180,
    lat: unmercatorLat((minY + maxY) / 2),
    zoom,
  }
}

/** World pixel position (512 px tiles) at the given zoom. */
export function toWorldPx(lon: number, lat: number, zoom: number): Point {
  const scale = TILE * 2 ** zoom
  return [mercatorX(lon) * scale, mercatorY(lat) * scale]
}
