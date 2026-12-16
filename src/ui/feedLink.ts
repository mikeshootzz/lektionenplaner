import type { Plan } from '../model/plan'
import { getFeedUrl } from '../sync/api'
import { planLabel } from './usePlanEditor'

// Entry title in the e-reader; Ort/Datum/Zeit keeps plans with the same thema apart.
export function readerTitle(plan: Plan): string {
  const when = plan.ortDatumZeit.trim()
  return when ? `${planLabel(plan)} – ${when}` : planLabel(plan)
}

// Copies the feed URL. clipboard.write gets a promise synchronously, so Safari keeps
// the user gesture across the request; if the clipboard refuses, show the URL instead.
export async function copyFeedUrl(rotate: boolean): Promise<void> {
  if (rotate && !window.confirm('Der alte E-Reader-Link funktioniert danach nicht mehr. Fortfahren?')) return
  const url = getFeedUrl(rotate)
  try {
    const blob = url.then((u) => new Blob([u], { type: 'text/plain' }))
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    window.alert('E-Reader-Link kopiert.')
  } catch {
    try {
      window.prompt('E-Reader-Link zum Kopieren:', await url)
    } catch (e) {
      window.alert(`E-Reader-Link nicht verfügbar: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
