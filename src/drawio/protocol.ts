export const DRAWIO_ORIGIN = 'https://embed.diagrams.net'
export const DRAWIO_URL = `${DRAWIO_ORIGIN}/?embed=1&proto=json&spin=1&saveAndExit=1&noSaveBtn=1&lang=de`

export interface DrawioOutcome {
  send?: object
  result?: string
  close?: boolean
}

function parse(msg: unknown): Record<string, unknown> | null {
  if (typeof msg !== 'string') return null
  try {
    const data: unknown = JSON.parse(msg)
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function handleDrawioMessage(msg: unknown, current: string | null): DrawioOutcome {
  const data = parse(msg)
  if (!data) return {}
  switch (data.event) {
    case 'init':
      return { send: current ? { action: 'load', xmlpng: current } : { action: 'load', xml: '' } }
    case 'save':
      return { send: { action: 'export', format: 'xmlpng', spinKey: 'saving' } }
    case 'export':
      if (typeof data.data === 'string' && data.data.startsWith('data:image/png')) return { result: data.data, close: true }
      return {}
    case 'exit':
      return { close: true }
    default:
      return {}
  }
}
