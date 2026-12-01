import { BusyError } from './errors.ts'

/** At most `maxActive` jobs at once, `maxQueued` waiting (FIFO); beyond that, BusyError at once. */
export class Limiter {
  active = 0
  queued = 0
  private readonly maxActive: number
  private readonly maxQueued: number
  private readonly waiting: (() => void)[] = []

  constructor(maxActive = 2, maxQueued = 8) {
    this.maxActive = maxActive
    this.maxQueued = maxQueued
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxActive) {
      if (this.waiting.length >= this.maxQueued) throw new BusyError()
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve)
        this.queued = this.waiting.length
      })
      // The releasing job handed its slot over: `active` was not decremented.
    } else {
      this.active++
    }
    try {
      return await fn()
    } finally {
      const next = this.waiting.shift()
      this.queued = this.waiting.length
      if (next) next()
      else this.active--
    }
  }
}
