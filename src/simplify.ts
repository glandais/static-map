export type Pt = [number, number]

/** A point whose first two numbers are x and y; any further ones travel with it untouched. */
type XY = readonly number[]

function sqDist(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  let x = a[0]
  let y = a[1]
  if (len2 > 0) {
    const t = Math.max(0, Math.min(1, ((p[0] - x) * dx + (p[1] - y) * dy) / len2))
    x += t * dx
    y += t * dy
  }
  const ex = p[0] - x
  const ey = p[1] - y
  return ex * ex + ey * ey
}

/**
 * Douglas-Peucker, iterative (a trace may hold 500 000 points). Keeps the first and the last
 * point; a point stays when it lies more than `tolerance` from the chord that replaces it.
 */
export function simplify<P extends XY>(points: P[], tolerance: number): P[] {
  const n = points.length
  if (n < 3) return points
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const tol2 = tolerance * tolerance
  const stack: number[] = [0, n - 1]
  while (stack.length > 0) {
    const last = stack.pop()!
    const first = stack.pop()!
    let max = 0
    let index = -1
    for (let i = first + 1; i < last; i++) {
      const d = sqDist(points[i], points[first], points[last])
      if (d > max) {
        max = d
        index = i
      }
    }
    if (index >= 0 && max > tol2) {
      keep[index] = 1
      stack.push(first, index, index, last)
    }
  }
  const out: P[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i])
  return out
}
