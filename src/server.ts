import { createApp } from './app.ts'
import { Limiter } from './limiter.ts'
import { createRenderService } from './renderer.ts'
import { loadStyles } from './styles.ts'
import { createFetch } from './tilesFile.ts'

const port = Number(process.env.PORT ?? 8080)
const DRAIN_TIMEOUT_MS = 30_000

const styles = await loadStyles()
const tilesFile = process.env.TILES_FILE
const baseFetch = await createFetch(tilesFile).catch((error: Error) => {
  console.error(error.message)
  process.exit(1)
})
if (tilesFile) console.log(`tiles read from ${tilesFile}, then from the network`)
const service = createRenderService({ styles, baseFetch })
const app = createApp(service, new Limiter(2, 8))

app.listen(port, '0.0.0.0', () => console.log(`static-map listening on ${port}`))

let stopping = false
function shutdown(signal: string): void {
  if (stopping) return
  stopping = true
  console.log(`${signal}: draining`)
  app.setDraining()
  // Exit once the renders in flight are answered, whatever happens within 30 s.
  setTimeout(() => process.exit(1), DRAIN_TIMEOUT_MS).unref()
  app.close(() => process.exit(0))
  app.closeIdleConnections()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
