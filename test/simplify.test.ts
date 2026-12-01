import { describe, expect, test } from 'vitest'
import { simplify, type Pt } from '../src/simplify.ts'

describe('simplify', () => {
  test('keeps both ends', () => {
    const out = simplify(
      [
        [0, 0],
        [5, 0.1],
        [10, 0],
      ],
      0.5
    )
    expect(out).toEqual([
      [0, 0],
      [10, 0],
    ])
  })

  test('drops a point 0.4 px from the chord, keeps one at 0.6 px', () => {
    const near: Pt[] = [
      [0, 0],
      [5, 0.4],
      [10, 0],
    ]
    const far: Pt[] = [
      [0, 0],
      [5, 0.6],
      [10, 0],
    ]
    expect(simplify(near, 0.5)).toHaveLength(2)
    expect(simplify(far, 0.5)).toHaveLength(3)
  })

  test('50 000 noisy collinear points collapse to 2', () => {
    const pts: Pt[] = Array.from({ length: 50_000 }, (_, i) => [i, Math.sin(i) * 0.2])
    expect(simplify(pts, 0.5)).toHaveLength(2)
  })

  test('0, 1 and 2 points come back unchanged', () => {
    expect(simplify([], 0.5)).toEqual([])
    expect(simplify([[1, 2]], 0.5)).toEqual([[1, 2]])
    const two: Pt[] = [
      [0, 0],
      [3, 4],
    ]
    expect(simplify(two, 0.5)).toEqual(two)
  })

  test('a degenerate chord uses the distance to the point', () => {
    const out = simplify(
      [
        [0, 0],
        [3, 4],
        [0, 0],
      ],
      0.5
    )
    expect(out).toHaveLength(3)
  })

  test('500 000 points do not overflow the stack', () => {
    // A pseudo-random zigzag that keeps every point (an ordered one would make Douglas-Peucker
    // quadratic, which no real trace does).
    let seed = 1
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
    const pts: Pt[] = Array.from({ length: 500_000 }, (_, i) => [i, i % 2 ? 10 + rnd() : rnd()])
    expect(simplify(pts, 0.5)).toHaveLength(500_000)
  }, 30_000)

  test('points keep their extra values', () => {
    const out = simplify(
      [
        [0, 0, 1],
        [5, 9, 2],
        [10, 0, 3],
      ],
      0.5
    )
    expect(out.map((p) => p[2])).toEqual([1, 2, 3])
  })
})
