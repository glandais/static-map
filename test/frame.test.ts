import { describe, expect, test } from 'vitest'
import { frame, mercatorX, mercatorY, squareFrame, toWorldPx, type Point } from '../src/frame.ts'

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

describe('squareFrame', () => {
  const options = { size: 512, margin: 0.1, maxRatio: 3.5, widen: 2 }
  const shapes: Record<string, Point[]> = {
    'north-south': [
      [-1.6, 46.9],
      [-1.5, 47.5],
    ],
    round: [
      [-1.8, 47.05],
      [-1.3, 47.38],
    ],
    'east-west': [
      [-2.2, 47.2],
      [-0.9, 47.25],
    ],
    'a straight line north': [
      [2, 48],
      [2, 49],
    ],
    '10 m': [
      [2.3, 48.8],
      [2.3001, 48.8],
    ],
    'a single point': [[2.3, 48.8]],
  }

  for (const [name, track] of Object.entries(shapes)) {
    test(`${name}: every box from 1:1 to 3.5:1 shows the whole trace on map alone`, () => {
      const f = squareFrame([track], options)
      for (const ratio of [1, 1.2, 2, 2.5, 3.5]) {
        // The clients' rule: the image as large as the extent allows, centred in the box.
        const [w, h] = [ratio, 1]
        const side = Math.min(w / f.extent.width, h / f.extent.height)
        expect(side).toBeGreaterThanOrEqual(w - 1e-6)
        const [cx, cy] = toWorldPx(f.lon, f.lat, f.zoom)
        for (const [lon, lat] of track) {
          const [x, y] = toWorldPx(lon, lat, f.zoom)
          // 5 map px: half the stroke and its casing.
          expect((Math.abs(x - cx) + 5) * (side / f.side)).toBeLessThanOrEqual(w / 2)
          expect((Math.abs(y - cy) + 5) * (side / f.side)).toBeLessThanOrEqual(h / 2)
        }
      }
    })
  }

  test('leaves half of the width free beside the extent', () => {
    for (const track of Object.values(shapes)) {
      expect(squareFrame([track], options).extent.width).toBeLessThanOrEqual(0.5 + 1e-9)
    }
  })

  test('the longer side of the extent is always `size` map px', () => {
    for (const track of Object.values(shapes)) {
      const { side, extent } = squareFrame([track], options)
      expect(Math.max(extent.width, extent.height) * side).toBeCloseTo(512, 6)
      expect(side).toBeGreaterThanOrEqual(512)
      expect(side).toBeLessThanOrEqual(1792)
    }
  })
})
