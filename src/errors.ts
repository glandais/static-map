/** A request the service refuses to render: answered 422. */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

/** The render queue is full: answered 503 with Retry-After. */
export class BusyError extends Error {
  constructor() {
    super('busy')
    this.name = 'BusyError'
  }
}

/** The body exceeds the limit: answered 413. */
export class PayloadTooLargeError extends Error {
  constructor() {
    super('payload-too-large')
    this.name = 'PayloadTooLargeError'
  }
}

export interface Failure {
  url: string
  reason: string
}

/** An outgoing request (tile, sprite, glyphs, TileJSON) failed during the render: answered 502. */
export class IncompleteRenderError extends Error {
  readonly failures: Failure[]
  constructor(failures: Failure[]) {
    super('incomplete-render')
    this.name = 'IncompleteRenderError'
    this.failures = failures
  }
}
