import { readFileSync } from 'node:fs'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, test } from 'vitest'
import { createBlock, createPlan } from '../model/plan'
import { samplePlan } from './fixtures/sample-plan'
import { analyzePlan, fitHeaderLines, pdfFileName, pngSize, renderPlanPdf } from './render'
import { HEADER_FIELDS, HEADER_FONT_SIZE } from './template'

const template = new Uint8Array(readFileSync('public/vorlage.pdf'))

async function pageCount(bytes: Uint8Array) {
  return (await PDFDocument.load(bytes)).getPageCount()
}

describe('renderPlanPdf', () => {
  test('sample plan renders onto at least two pages', async () => {
    const bytes = await renderPlanPdf(samplePlan(), template)
    expect(await pageCount(bytes)).toBeGreaterThanOrEqual(2)
  })

  test('long plan adds continuation pages', async () => {
    const plan = samplePlan()
    plan.blocks = [...plan.blocks, ...plan.blocks, ...plan.blocks, ...plan.blocks].map((b, i) => ({ ...b, id: `x${i}` }))
    expect(await pageCount(await renderPlanPdf(plan, template))).toBeGreaterThanOrEqual(3)
  })

  test('plan without blocks renders a single page', async () => {
    const plan = { ...createPlan(), blocks: [] }
    expect(await pageCount(await renderPlanPdf(plan, template))).toBe(1)
  })

  test('unsupported characters do not break rendering', async () => {
    const plan = createPlan()
    plan.thema = 'Ziel → 😀'
    plan.blocks[0] = { ...createBlock(), title: '✓ ok', ablauf: '- a → b 😀', hinweise: '≥ 3' }
    expect(await pageCount(await renderPlanPdf(plan, template))).toBe(1)
  })
})

describe('fitHeaderLines', () => {
  test('cuts overflowing text with an ellipsis', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const measure = (t: string) => font.widthOfTextAtSize(t, HEADER_FONT_SIZE)
    const field = HEADER_FIELDS.thema
    const lines = fitHeaderLines('Lorem ipsum dolor sit amet '.repeat(20), field, measure)
    expect(lines).toHaveLength(3)
    expect(lines[2].endsWith('…')).toBe(true)
    lines.forEach((l, i) => expect(measure(l)).toBeLessThanOrEqual(field.xMax - field.xs[i]))
  })

  test('uses per-line widths and keeps paragraphs', () => {
    const measure = (t: string) => t.length * 5
    const field = { xs: [40, 0], yTop: 0, xMax: 100, maxLines: 4 }
    expect(fitHeaderLines('aaaa bbbb cccc dddd eeee\nf', field, measure)).toEqual(['aaaa bbbb', 'cccc dddd eeee', 'f'])
  })

  test('empty text gives no lines', () => {
    expect(fitHeaderLines('', HEADER_FIELDS.thema, (t) => t.length)).toEqual([])
  })
})

describe('pdfFileName', () => {
  test('strips characters not allowed in file names', () => {
    expect(pdfFileName({ ...createPlan(), thema: 'Karte/Kompass' })).toBe('Lektionsplan KarteKompass.pdf')
  })
  test('falls back without thema', () => {
    expect(pdfFileName(createPlan())).toBe('Lektionsplan.pdf')
  })
})

describe('pngSize', () => {
  test('reads dimensions from the header', async () => {
    const { SAMPLE_PNG } = await import('./fixtures/sample-plan')
    expect(pngSize(SAMPLE_PNG)).toEqual({ width: 200, height: 150 })
  })
})

describe('analyzePlan', () => {
  test('reports oversized blocks', async () => {
    const plan = createPlan()
    plan.blocks[0].ablauf = Array.from({ length: 60 }, (_, i) => `- Punkt ${i}`).join('\n')
    expect((await analyzePlan(plan)).oversized).toEqual([plan.blocks[0].id])
  })
})
