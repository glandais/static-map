import { describe, expect, test } from 'vitest'
import { BusyError } from '../src/errors.ts'
import { Limiter } from '../src/limiter.ts'

function gate() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => (open = resolve))
  return { promise, open }
}

describe('Limiter', () => {
  test('2 run, 8 wait, the 11th is refused at once, the queue is FIFO', async () => {
    const limiter = new Limiter(2, 8)
    const gates = Array.from({ length: 10 }, gate)
    const started: number[] = []
    const jobs = gates.map((g, i) =>
      limiter.run(async () => {
        started.push(i)
        await g.promise
        return i
      })
    )
    await Promise.resolve()
    expect(limiter.active).toBe(2)
    expect(limiter.queued).toBe(8)
    expect(started).toEqual([0, 1])

    await expect(limiter.run(async () => 99)).rejects.toBeInstanceOf(BusyError)

    gates[0].open()
    await jobs[0]
    await Promise.resolve()
    expect(started).toEqual([0, 1, 2])
    gates[1].open()
    await jobs[1]
    await Promise.resolve()
    expect(started).toEqual([0, 1, 2, 3])

    gates.forEach((g) => g.open())
    expect(await Promise.all(jobs)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(limiter.active).toBe(0)
    expect(limiter.queued).toBe(0)
  })

  test('a failing job frees its slot', async () => {
    const limiter = new Limiter(1, 1)
    await expect(limiter.run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(await limiter.run(async () => 1)).toBe(1)
    expect(limiter.active).toBe(0)
  })
})
