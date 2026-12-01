import { MAP_PALETTE, MAP_STROKE, type MapTone } from './mapColors.generated.ts'
import type { Pt } from './simplify.ts'

export type PaletteName = 'track' | 'multiTrack'

export interface TraceStroke {
  color: string
  width: number
  dash: [number, number] | null
}

export interface Strokes {
  casing: { color: string; width: number }
  traces: TraceStroke[]
}

/** Colours and widths of `count` traces, in order. Every value comes from the generated palette. */
export function traceStrokes(tone: MapTone, palette: PaletteName, count: number): Strokes {
  const p = MAP_PALETTE[tone]
  const { width, casing } = MAP_STROKE.track
  const [dashOn, dashOff] = MAP_STROKE.trackMuted.dash
  const traces: TraceStroke[] = []
  for (let i = 0; i < count; i++) {
    if (palette === 'track') {
      traces.push({ color: p.roles.track, width, dash: null })
    } else {
      const n = p.multiTrack.length
      traces.push({
        color: p.multiTrack[i % n],
        width,
        dash: i >= n ? [dashOn * width, dashOff * width] : null,
      })
    }
  }
  return { casing: { color: p.casing, width: width + 2 * casing }, traces }
}

/** The part of the 2D canvas API that drawTraces uses (satisfied by @napi-rs/canvas). */
export interface Ctx {
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arc(x: number, y: number, r: number, a0: number, a1: number): void
  stroke(): void
  fill(): void
  setLineDash(d: number[]): void
  lineCap: string
  lineJoin: string
  lineWidth: number
  lineDashOffset: number
  strokeStyle: unknown
  fillStyle: unknown
}

function draw(ctx: Ctx, points: Pt[], color: string, width: number): void {
  if (points.length === 0) return
  ctx.beginPath()
  if (points.length === 1) {
    // A single point is a dot, not a path.
    ctx.arc(points[0][0], points[0][1], width / 2, 0, 2 * Math.PI)
    ctx.fillStyle = color
    ctx.fill()
    return
  }
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

/**
 * Draws every casing, then the solid strokes, then the dashed ones, each pass in trace order.
 * `tracks` are [lon, lat] points; `project` puts one on the canvas.
 */
export function drawTraces(
  ctx: Ctx,
  project: (lonLat: Pt) => Pt | undefined,
  tracks: Pt[][],
  strokes: Strokes
): void {
  const projected = tracks.map((track) =>
    track.map(project).filter((p): p is Pt => p !== undefined)
  )
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineDashOffset = 0
  ctx.setLineDash([])
  for (const points of projected) draw(ctx, points, strokes.casing.color, strokes.casing.width)
  projected.forEach((points, i) => {
    const s = strokes.traces[i]
    if (s.dash === null) draw(ctx, points, s.color, s.width)
  })
  ctx.lineCap = 'butt'
  projected.forEach((points, i) => {
    const s = strokes.traces[i]
    if (s.dash !== null) {
      ctx.setLineDash(s.dash)
      draw(ctx, points, s.color, s.width)
    }
  })
  ctx.setLineDash([])
}
