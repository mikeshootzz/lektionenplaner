import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPlan } from '../model/plan'
import { getFeedUrl } from '../sync/api'
import { copyFeedUrl, readerTitle } from './feedLink'

vi.mock('../sync/api', () => ({ getFeedUrl: vi.fn() }))

class FakeClipboardItem {
  items: Record<string, Promise<Blob>>
  constructor(items: Record<string, Promise<Blob>>) {
    this.items = items
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubClipboard(write: (items: FakeClipboardItem[]) => Promise<void>) {
  vi.stubGlobal('ClipboardItem', FakeClipboardItem)
  vi.stubGlobal('navigator', { clipboard: { write: vi.fn(write) } })
}

describe('readerTitle', () => {
  it('adds Ort/Datum/Zeit so plans with the same thema differ', () => {
    expect(readerTitle({ ...createPlan(), thema: ' Wasser ', ortDatumZeit: ' Halle, 3.1. ' })).toBe('Wasser – Halle, 3.1.')
    expect(readerTitle({ ...createPlan(), thema: '', ortDatumZeit: '' })).toBe('Ohne Thema')
  })
})

describe('copyFeedUrl', () => {
  it('calls clipboard.write before the URL request resolves (Safari keeps the gesture)', async () => {
    let resolve!: (u: string) => void
    vi.mocked(getFeedUrl).mockReturnValue(new Promise((r) => (resolve = r)))
    let written: FakeClipboardItem[] = []
    stubClipboard(async (items) => {
      written = items
    })
    vi.spyOn(window, 'alert').mockImplementation(() => {})
    const done = copyFeedUrl(false)
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1)
    resolve('https://api/opds/abc')
    await done
    expect(await (await written[0].items['text/plain']).text()).toBe('https://api/opds/abc')
    expect(window.alert).toHaveBeenCalledWith('E-Reader-Link kopiert.')
  })

  it('falls back to a prompt with the URL when the clipboard refuses', async () => {
    vi.mocked(getFeedUrl).mockResolvedValue('https://api/opds/abc')
    stubClipboard(async () => {
      throw new DOMException('denied', 'NotAllowedError')
    })
    vi.spyOn(window, 'prompt').mockImplementation(() => null)
    await copyFeedUrl(false)
    expect(window.prompt).toHaveBeenCalledWith('E-Reader-Link zum Kopieren:', 'https://api/opds/abc')
  })

  it('rotates only after confirm', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await copyFeedUrl(true)
    expect(getFeedUrl).not.toHaveBeenCalled()
  })
})
