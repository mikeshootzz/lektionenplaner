import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { effectiveDauer, type Plan } from '../model/plan'
import type { HeaderFieldName } from '../model/planReducer'
import { layoutTable, prepareBlock, type PlacedRow, type Size } from './layout'
import { HEADER_FIELDS, HEADER_FONT_SIZE, HEADER_LINE_HEIGHT, PAGE_HEIGHT, TABLE, type HeaderField } from './template'
import { toWinAnsi, wrapText, type Measure } from './text'

const ELLIPSIS = '…'

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Width/height in px from a PNG data URL's IHDR chunk, or null if it isn't a PNG. */
export function pngSize(dataUrl: string): Size | null {
  try {
    const bytes = dataUrlToBytes(dataUrl)
    if (bytes.length < 24 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null
    const view = new DataView(bytes.buffer, bytes.byteOffset)
    return { width: view.getUint32(16), height: view.getUint32(20) }
  } catch {
    return null
  }
}

export function fitHeaderLines(text: string, field: HeaderField, measure: Measure): string[] {
  const widthFor = (i: number) => field.xMax - field.xs[Math.min(i, field.xs.length - 1)]
  const lines: string[] = []
  const paragraphs = text.split('\n').map((p) => p.split(' ').filter(Boolean).join(' '))
  while (paragraphs.length && paragraphs[paragraphs.length - 1] === '') paragraphs.pop()
  for (let rest of paragraphs) {
    if (rest === '') lines.push('')
    while (rest !== '') {
      const first = wrapText(rest, widthFor(lines.length), measure)[0]
      lines.push(first)
      rest = rest.slice(first.length).trimStart()
    }
  }
  if (lines.length <= field.maxLines) return lines

  const cut = lines.slice(0, field.maxLines)
  const lastIndex = field.maxLines - 1
  let last = cut[lastIndex]
  while (last && measure(last + ELLIPSIS, false) > widthFor(lastIndex)) last = last.slice(0, -1).trimEnd()
  cut[lastIndex] = last + ELLIPSIS
  return cut
}

export function pdfFileName(plan: Plan): string {
  const thema = plan.thema.replace(/[/\\:*?"<>|\n\r\t]/g, '').trim()
  return thema ? `Lektionsplan ${thema}.pdf` : 'Lektionsplan.pdf'
}

function tableMeasure(regular: PDFFont, bold: PDFFont): Measure {
  return (text, isBold) => (isBold ? bold : regular).widthOfTextAtSize(text, TABLE.fontSize)
}

function layoutPlan(plan: Plan, measure: Measure) {
  const prepared = plan.blocks.map((b) => prepareBlock(b, measure, b.drawing ? pngSize(b.drawing) : null))
  return layoutTable(prepared)
}

export async function analyzePlan(plan: Plan): Promise<{ oversized: string[] }> {
  const doc = await PDFDocument.create()
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  return { oversized: layoutPlan(plan, tableMeasure(regular, bold)).oversized }
}

const HEADER_ORDER: HeaderFieldName[] = ['thema', 'ortDatumZeit', 'dauer', 'zielsetzung', 'teilnehmer', 'material']

function headerValue(plan: Plan, field: HeaderFieldName): string {
  return field === 'dauer' ? effectiveDauer(plan) : plan[field]
}

function drawHeader(page: PDFPage, plan: Plan, font: PDFFont) {
  const measure: Measure = (t) => font.widthOfTextAtSize(t, HEADER_FONT_SIZE)
  for (const name of HEADER_ORDER) {
    const field = HEADER_FIELDS[name]
    fitHeaderLines(toWinAnsi(headerValue(plan, name)), field, measure).forEach((text, i) => {
      if (!text) return
      const x = field.xs[Math.min(i, field.xs.length - 1)]
      const baseline = field.yTop + 7 + i * HEADER_LINE_HEIGHT
      page.drawText(text, { x, y: PAGE_HEIGHT - baseline, size: HEADER_FONT_SIZE, font })
    })
  }
}

function drawRow(page: PDFPage, row: PlacedRow, fonts: { regular: PDFFont; bold: PDFFont }, image: PDFImage | undefined) {
  const { padding, fontSize, lineHeight, drawingGap, cols } = TABLE
  const baseline = (i: number) => PAGE_HEIGHT - (row.top + padding + fontSize + i * lineHeight)
  const text = (value: string, x: number, i: number, bold = false) =>
    page.drawText(value, { x, y: baseline(i), size: fontSize, font: bold ? fonts.bold : fonts.regular })

  if (row.zeit) text(row.zeit, cols.zeit.x0 + padding, 0)
  row.ablauf.forEach((l, i) => text(l.text, cols.ablauf.x0 + padding + l.indent, i, l.bold))
  row.hinweise.forEach((l, i) => text(l.text, cols.hinweise.x0 + padding + l.indent, i, l.bold))

  if (row.drawing && image) {
    const top = row.top + padding + row.hinweise.length * lineHeight + (row.hinweise.length ? drawingGap : 0)
    page.drawImage(image, {
      x: cols.hinweise.x0 + padding,
      y: PAGE_HEIGHT - (top + row.drawing.height),
      width: row.drawing.width,
      height: row.drawing.height,
    })
  }

  const y = PAGE_HEIGHT - (row.top + row.height)
  page.drawLine({ start: { x: cols.zeit.x0, y }, end: { x: cols.hinweise.x1, y }, thickness: 0.5, color: rgb(0, 0, 0) })
}

export async function renderPlanPdf(plan: Plan, templateBytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(templateBytes)
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const { pages } = layoutPlan(plan, tableMeasure(regular, bold))

  if (pages.length === 1) {
    doc.removePage(1)
  } else if (pages.length > 2) {
    const source = await PDFDocument.load(templateBytes)
    const copies = await doc.copyPages(source, Array.from({ length: pages.length - 2 }, () => 1))
    copies.forEach((p) => doc.addPage(p))
  }

  const images = new Map<string, PDFImage>()
  for (const block of plan.blocks) {
    if (block.drawing && pngSize(block.drawing)) images.set(block.id, await doc.embedPng(dataUrlToBytes(block.drawing)))
  }

  drawHeader(doc.getPage(0), plan, regular)
  pages.forEach((rows, i) => {
    const page = doc.getPage(i)
    for (const row of rows) drawRow(page, row, { regular, bold }, images.get(row.blockId))
  })

  return doc.save()
}
