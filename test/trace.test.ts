import { describe, expect, test } from 'vitest'
import { MAP_PALETTE, MAP_STROKE } from '../src/mapColors.generated.ts'
import { drawTraces, traceStrokes, type Ctx } from '../src/trace.ts'

describe('traceStrokes', () => {
  test('light, track: every trace in the light track colour, solid', () => {
    const s = traceStrokes('light', 'track', 3)
    expect(s.traces.map((t) => t.color)).toEqual(Array(3).fill(MAP_PALETTE.light.roles.track))
    expect(s.traces.every((t) => t.dash === null)).toBe(true)
  })

  test('dark, track uses the dark track colour', () => {
    const s = traceStrokes('dark', 'track', 2)
    expect(s.traces[0].color).toBe(MAP_PALETTE.dark.roles.track)
    expect(s.traces[0].color).not.toBe(MAP_PALETTE.light.roles.track)
  })

  test('multiTrack with n + 1 traces: the set in order, then the first again, dashed', () => {
    for (const tone of ['light', 'dark'] as const) {
      const set = MAP_PALETTE[tone].multiTrack
      const n = set.length
      const s = traceStrokes(tone, 'multiTrack', n + 1)
      expect(s.traces.slice(0, n).map((t) => t.color)).toEqual([...set])
      expect(s.traces.slice(0, n).every((t) => t.dash === null)).toBe(true)
      expect(s.traces[n].color).toBe(set[0])
      const [on, off] = MAP_STROKE.trackMuted.dash
      expect(s.traces[n].dash).toEqual([on * MAP_STROKE.track.width, off * MAP_STROKE.track.width])
    }
  })

  test('the casing is the tone casing, track width plus the casing on both sides', () => {
    const s = traceStrokes('dark', 'track', 1)
    expect(s.casing.color).toBe(MAP_PALETTE.dark.casing)
    expect(s.casing.width).toBe(MAP_STROKE.track.width + 2 * MAP_STROKE.track.casing)
  })
})

describe('drawTraces', () => {
  function recorder() {
    const calls: string[] = []
    const ctx = {
      lineCap: 'butt',
      lineJoin: 'miter',
      lineWidth: 1,
      lineDashOffset: 0,
      strokeStyle: '',
      fillStyle: '',
      beginPath: () => calls.push('begin'),
      moveTo: () => calls.push('move'),
      lineTo: () => calls.push('line'),
      arc: (_x: number, _y: number, r: number) => calls.push(`arc ${r}`),
      fill: () => calls.push(`fill ${ctx.fillStyle} cap=${ctx.lineCap}`),
      stroke: () =>
        calls.push(`stroke ${ctx.strokeStyle} w=${ctx.lineWidth} cap=${ctx.lineCap} dash=${dash}`),
      setLineDash: (d: number[]) => {
        dash = d.join(',')
      },
    } as unknown as Ctx
    let dash = ''
    return { ctx, calls }
  }
  const identity = (p: [number, number]) => p

  test('casings first, then solid strokes, then dashed ones', () => {
    const { ctx, calls } = recorder()
    const n = MAP_PALETTE.light.multiTrack.length
    const tracks: [number, number][][] = Array.from({ length: n + 1 }, (_, i) => [
      [0, i],
      [5, i],
    ])
    drawTraces(ctx, identity, tracks, traceStrokes('light', 'multiTrack', n + 1))
    const strokes = calls.filter((c) => c.startsWith('stroke'))
    const casing = MAP_PALETTE.light.casing
    expect(
      strokes.slice(0, n + 1).every((c) => c.includes(casing) && c.includes('cap=round'))
    ).toBe(true)
    expect(strokes[n + 1]).toContain(MAP_PALETTE.light.multiTrack[0])
    const last = strokes.at(-1)!
    expect(last).toContain('cap=butt')
    expect(last).toContain('dash=12,9')
  })

  test('a single point is a disc, not a path', () => {
    const { ctx, calls } = recorder()
    drawTraces(ctx, identity, [[[3, 3]]], traceStrokes('light', 'track', 1))
    expect(calls).toContain('arc 5')
    expect(calls).toContain('arc 3')
    expect(calls.some((c) => c.startsWith('stroke'))).toBe(false)
  })
})
