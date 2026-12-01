import { readFile } from 'node:fs/promises'
import type { StyleSpecification } from './renderer.ts'
import type { MapTone } from './mapColors.generated.ts'

const FILES: Record<MapTone, URL> = {
  light: new URL('../styles/cycling-road.json', import.meta.url),
  dark: new URL('../styles/cycling-road-dark.json', import.meta.url),
}

/** Reads both basemap styles. Throws when one is missing: the service must not start without. */
export async function loadStyles(): Promise<Record<MapTone, StyleSpecification>> {
  const [light, dark] = await Promise.all(
    (['light', 'dark'] as const).map(async (tone) =>
      JSON.parse(await readFile(FILES[tone], 'utf8'))
    )
  )
  return { light, dark }
}
