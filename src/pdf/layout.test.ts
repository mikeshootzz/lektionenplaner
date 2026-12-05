import { describe, expect, test } from 'vitest'
import { createBlock } from '../model/plan'
import { layoutTable, prepareBlock, type PreparedBlock, type TextLine } from './layout'
import type { Measure } from './text'

const m: Measure = (t) => t.length * 5

function lines(n: number): TextLine[] {
  return Array.from({ length: n }, (_, i) => ({ text: `Zeile ${i}`, bold: false, indent: 0 }))
}

function block(id: string, ablaufLines: number, extra: Partial<PreparedBlock> = {}): PreparedBlock {
  return { id, zeit: "5'", ablauf: lines(ablaufLines), hinweise: [], drawing: null, ...extra }
}

describe('layoutTable', () => {
  test('zero blocks give one empty page', () => {
    expect(layoutTable([])).toEqual({ pages: [[]], oversized: [] })
  })

  test('seven one-line rows fit page 1, the eighth goes to page 2', () => {
    const blocks = Array.from({ length: 8 }, (_, i) => block(`b${i}`, 1))
    const { pages } = layoutTable(blocks)
    expect(pages[0]).toHaveLength(7)
    expect(pages[0][0]).toMatchObject({ top: 430.3, height: 17 })
    expect(pages[1]).toHaveLength(1)
    expect(pages[1][0].top).toBe(73.9)
  })

  test('a block that does not fit the remaining space moves whole', () => {
    const blocks = [...Array.from({ length: 5 }, (_, i) => block(`b${i}`, 1)), block('big', 10)]
    const { pages, oversized } = layoutTable(blocks)
    expect(pages[0].map((r) => r.blockId)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4'])
    expect(pages[1]).toHaveLength(1)
    expect(pages[1][0]).toMatchObject({ blockId: 'big', top: 73.9, height: 116 })
    expect(pages[1][0].ablauf).toHaveLength(10)
    expect(oversized).toEqual([])
  })

  test('a block taller than a page is reported and split', () => {
    const { pages, oversized } = layoutTable([block('huge', 60)])
    expect(oversized).toEqual(['huge'])
    const rows = pages.flat()
    expect(rows.length).toBeGreaterThanOrEqual(2)
    expect(rows.every((r) => r.blockId === 'huge')).toBe(true)
    expect(rows.reduce((n, r) => n + r.ablauf.length, 0)).toBe(60)
    expect(rows[0].zeit).toBe("5'")
    expect(rows.slice(1).every((r) => r.zeit === '')).toBe(true)
    for (const [i, page] of pages.entries()) {
      const bottom = 560.6
      for (const r of page) expect(r.top + r.height).toBeLessThanOrEqual(bottom + 0.001)
      if (i > 0) expect(page[0]?.top ?? 73.9).toBe(73.9)
    }
  })

  test('split keeps the drawing whole after the hinweise lines', () => {
    const b = block('huge', 60, { hinweise: lines(3), drawing: { width: 100, height: 200 } })
    const rows = layoutTable([b]).pages.flat()
    expect(rows.filter((r) => r.drawing)).toHaveLength(1)
    expect(rows.reduce((n, r) => n + r.hinweise.length, 0)).toBe(3)
  })

  test('drawing-only block is as tall as the drawing plus padding', () => {
    const { pages } = layoutTable([block('d', 0, { zeit: '', drawing: { width: 100, height: 80 } })])
    expect(pages[0][0].height).toBe(86)
  })

  test('hinweise text plus drawing adds a gap', () => {
    const { pages } = layoutTable([block('d', 0, { hinweise: lines(2), drawing: { width: 100, height: 50 } })])
    expect(pages[0][0].height).toBe(6 + 22 + 4 + 50)
  })
})

describe('prepareBlock', () => {
  test('empty minutes give empty zeit and empty text gives no lines', () => {
    const p = prepareBlock(createBlock(), m, null)
    expect(p).toMatchObject({ zeit: '', ablauf: [], hinweise: [], drawing: null })
  })

  test('title is bold first line and dashes become bullets', () => {
    const p = prepareBlock({ ...createBlock(), minutes: 5, title: 'Einführung', ablauf: '- Ziel' }, m, null)
    expect(p.zeit).toBe("5'")
    expect(p.ablauf).toEqual([
      { text: 'Einführung', bold: true, indent: 0 },
      { text: '• Ziel', bold: false, indent: 0 },
    ])
  })

  test('wrapped bullet continuation lines are indented', () => {
    const long = 'wort '.repeat(20).trim()
    const p = prepareBlock({ ...createBlock(), ablauf: `- ${long}` }, m, null)
    expect(p.ablauf.length).toBeGreaterThan(1)
    expect(p.ablauf[0].text.startsWith('• ')).toBe(true)
    expect(p.ablauf.slice(1).every((l) => l.indent === 8)).toBe(true)
  })

  test('hinweise lines are wrapped to the hinweise column', () => {
    const p = prepareBlock({ ...createBlock(), hinweise: 'x'.repeat(30) }, m, null)
    expect(p.hinweise.map((l) => l.text)).toEqual(['x'.repeat(20), 'x'.repeat(10)])
  })

  test('drawing is scaled to the column width keeping aspect', () => {
    const p = prepareBlock({ ...createBlock(), drawing: 'data:image/png;base64,' }, m, { width: 400, height: 300 })
    expect(p.drawing!.width).toBeCloseTo(104.4)
    expect(p.drawing!.height).toBeCloseTo(104.4 * 0.75)
  })

  test('small drawing is not upscaled', () => {
    const p = prepareBlock({ ...createBlock(), drawing: 'data:image/png;base64,' }, m, { width: 40, height: 20 })
    expect(p.drawing).toEqual({ width: 30, height: 15 })
  })

  test('sanitizes text for the pdf font', () => {
    const p = prepareBlock({ ...createBlock(), ablauf: 'A → B' }, m, null)
    expect(p.ablauf[0].text).toBe('A -> B')
  })
})

describe('tall drawings', () => {
  const maxDrawing = 560.6 - 73.9 - 2 * 3

  test('a tall narrow drawing never exceeds the page table area', () => {
    const p = prepareBlock({ ...createBlock(), drawing: 'data:image/png;base64,' }, m, { width: 100, height: 762 })
    expect(p.drawing!.height).toBeLessThanOrEqual(maxDrawing)
  })

  test('every drawing size fits a page and layout places it', () => {
    for (let height = 600; height <= 2000; height += 7) {
      for (const width of [40, 100, 140, 300]) {
        const p = prepareBlock({ ...createBlock(), hinweise: 'a\nb\nc', drawing: 'data:image/png;base64,' }, m, { width, height })
        expect(p.drawing!.height).toBeLessThanOrEqual(maxDrawing)
        const rows = layoutTable([p]).pages.flat()
        expect(rows.filter((r) => r.drawing)).toHaveLength(1)
      }
    }
  })
})

test('ablauf lines starting with an arrow are not bullets', () => {
  const p = prepareBlock({ ...createBlock(), ablauf: 'Übung:\n→ Bezug ziehen\n- Punkt' }, m, null)
  expect(p.ablauf.map((l) => l.text)).toEqual(['Übung:', '-> Bezug ziehen', '• Punkt'])
})

test('split places the drawing right after the hinweise, before the ablauf ends', () => {
  const b: PreparedBlock = { id: 'x', zeit: '', ablauf: lines(60), hinweise: lines(2), drawing: { width: 100, height: 50 } }
  const rows = layoutTable([b]).pages.flat()
  expect(rows[0].drawing).not.toBeNull()
})
