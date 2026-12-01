import { describe, expect, test } from 'vitest'
import { frame, mercatorX, mercatorY, toWorldPx, type Point } from '../src/frame.ts'

const opts = { width: 512, height: 512, margin: 0.1 }

function extent(tracks: Point[][]) {
  const pts = tracks.flat()
  const xs = pts.map(([lon]) => mercatorX(lon))
  const ys = pts.map(([, lat]) => mercatorY(lat))
  const d =
    (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.1) / 2
  return {
    dx: Math.max(...xs) - Math.min(...xs) + 2 * d,
    dy: Math.max(...ys) - Math.min(...ys) + 2 * d,
  }
}

describe('frame', () => {
  const nantes: Point[][] = [
    [
      [-1.6, 47.1],
      [-1.4, 47.3],
    ],
  ]

  test('the widened extent fills width or height exactly, the other at most', () => {
    const f = frame(nantes, opts)
    const { dx, dy } = extent(nantes)
    const w = 512 * 2 ** f.zoom * dx
    const h = 512 * 2 ** f.zoom * dy
    expect(Math.max(w, h)).toBeCloseTo(512, 9)
    expect(Math.min(w, h)).toBeLessThanOrEqual(512 + 1e-9)
  })

  test('width and height are both taken into account', () => {
    const wide = frame(nantes, { width: 1024, height: 256, margin: 0.1 })
    const { dx, dy } = extent(nantes)
    const w = 512 * 2 ** wide.zoom * dx
    const h = 512 * 2 ** wide.zoom * dy
    expect(Math.max(w / 1024, h / 256)).toBeCloseTo(1, 9)
    expect(w).toBeLessThanOrEqual(1024 + 1e-9)
    expect(h).toBeLessThanOrEqual(256 + 1e-9)
  })

  test('the centre is the mercator middle, not the mean of the latitudes', () => {
    const tall: Point[][] = [
      [
        [0, 10],
        [0, 70],
      ],
    ]
    const f = frame(tall, opts)
    const mid = (mercatorY(10) + mercatorY(70)) / 2
    expect(mercatorY(f.lat)).toBeCloseTo(mid, 9)
    expect(f.lat).not.toBeCloseTo(40, 1)
    expect(f.lon).toBeCloseTo(0, 9)
  })

  test('a single point is zoom 15', () => {
    const f = frame([[[2.3, 48.8]]], opts)
    expect(f.zoom).toBe(15)
    expect(f.lon).toBeCloseTo(2.3, 9)
    expect(f.lat).toBeCloseTo(48.8, 9)
  })

  test('a trace of 10 m is zoom 15', () => {
    const f = frame(
      [
        [
          [2.3, 48.8],
          [2.3001, 48.8],
        ],
      ],
      opts
    )
    expect(f.zoom).toBe(15)
  })

  test('the whole world fits at zoom >= 0', () => {
    const f = frame(
      [
        [
          [-180, -85],
          [180, 85],
        ],
      ],
      opts
    )
    expect(f.zoom).toBe(0)
  })

  test('toWorldPx is 512 * 2^zoom times the normalised mercator', () => {
    const [x, y] = toWorldPx(0, 0, 3)
    expect(x).toBeCloseTo(512 * 8 * 0.5, 9)
    expect(y).toBeCloseTo(512 * 8 * 0.5, 9)
  })
})
