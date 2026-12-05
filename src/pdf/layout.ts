import { formatMinutes, parseAblauf, type Block } from '../model/plan'
import { TABLE } from './template'
import { toWinAnsi, wrapText, type Measure } from './text'

export interface TextLine {
  text: string
  bold: boolean
  indent: number
}

export interface Size {
  width: number
  height: number
}

export interface PreparedBlock {
  id: string
  zeit: string
  ablauf: TextLine[]
  hinweise: TextLine[]
  drawing: Size | null
}

export interface PlacedRow {
  blockId: string
  top: number
  height: number
  zeit: string
  ablauf: TextLine[]
  hinweise: TextLine[]
  drawing: Size | null
}

const { padding, lineHeight, drawingGap, bulletIndent, cols, firstArea, nextArea } = TABLE
const innerWidth = (col: { x0: number; x1: number }) => col.x1 - col.x0 - 2 * padding
const NEXT_AREA_HEIGHT = nextArea.bottom - nextArea.top
const PX_TO_PT = 0.75

function trimTrailingEmpty(lines: TextLine[]): TextLine[] {
  let end = lines.length
  while (end > 0 && lines[end - 1].text === '') end--
  return lines.slice(0, end)
}

export function prepareBlock(block: Block, measure: Measure, drawingSize: Size | null): PreparedBlock {
  const ablaufWidth = innerWidth(cols.ablauf)
  const hinweiseWidth = innerWidth(cols.hinweise)

  const ablauf: TextLine[] = []
  const title = toWinAnsi(block.title).trim()
  if (title) {
    for (const text of wrapText(title, ablaufWidth, measure, true)) ablauf.push({ text, bold: true, indent: 0 })
  }
  for (const parsed of parseAblauf(block.ablauf)) {
    const line = { ...parsed, text: toWinAnsi(parsed.text) }
    if (!line.bullet) {
      for (const text of wrapText(line.text, ablaufWidth, measure)) ablauf.push({ text, bold: false, indent: 0 })
      continue
    }
    const wrapped = wrapText(line.text, ablaufWidth - bulletIndent, measure)
    wrapped.forEach((text, i) =>
      ablauf.push(i === 0 ? { text: `• ${text}`, bold: false, indent: 0 } : { text, bold: false, indent: bulletIndent }),
    )
  }

  const hinweise: TextLine[] = []
  for (const raw of toWinAnsi(block.hinweise).split('\n')) {
    for (const text of wrapText(raw.trim(), hinweiseWidth, measure)) hinweise.push({ text, bold: false, indent: 0 })
  }

  let drawing: Size | null = null
  if (block.drawing && drawingSize) {
    const w = drawingSize.width * PX_TO_PT
    const h = drawingSize.height * PX_TO_PT
    const maxHeight = NEXT_AREA_HEIGHT - 2 * padding
    const scale = Math.min(1, hinweiseWidth / w, maxHeight / h)
    // clamp: floating point can push h * scale one step above maxHeight
    drawing = { width: Math.min(w * scale, hinweiseWidth), height: Math.min(h * scale, maxHeight) }
  }

  return {
    id: block.id,
    zeit: toWinAnsi(formatMinutes(block.minutes)),
    ablauf: trimTrailingEmpty(ablauf),
    hinweise: trimTrailingEmpty(hinweise),
    drawing,
  }
}

function hinweiseHeight(lineCount: number, drawing: Size | null): number {
  const text = lineCount * lineHeight
  if (!drawing) return text
  return text + (lineCount > 0 ? drawingGap : 0) + drawing.height
}

function rowHeight(ablaufCount: number, hinweiseCount: number, drawing: Size | null): number {
  return 2 * padding + Math.max(lineHeight, ablaufCount * lineHeight, hinweiseHeight(hinweiseCount, drawing))
}

export function layoutTable(blocks: PreparedBlock[]): { pages: PlacedRow[][]; oversized: string[] } {
  const pages: PlacedRow[][] = [[]]
  const oversized: string[] = []
  let cursor = firstArea.top
  let bottom = firstArea.bottom

  const newPage = () => {
    pages.push([])
    cursor = nextArea.top
    bottom = nextArea.bottom
  }
  const place = (row: PlacedRow) => {
    pages[pages.length - 1].push(row)
    cursor += row.height
  }

  for (const b of blocks) {
    const height = rowHeight(b.ablauf.length, b.hinweise.length, b.drawing)
    if (height <= bottom - cursor) {
      place({ blockId: b.id, top: cursor, height, zeit: b.zeit, ablauf: b.ablauf, hinweise: b.hinweise, drawing: b.drawing })
      continue
    }
    if (height <= NEXT_AREA_HEIGHT) {
      newPage()
      place({ blockId: b.id, top: cursor, height, zeit: b.zeit, ablauf: b.ablauf, hinweise: b.hinweise, drawing: b.drawing })
      continue
    }

    oversized.push(b.id)
    let ai = 0
    let hi = 0
    let drawingPlaced = b.drawing === null
    let first = true
    for (;;) {
      const avail = bottom - cursor - 2 * padding
      if (avail < lineHeight) {
        newPage()
        continue
      }
      const maxLines = Math.floor(avail / lineHeight)
      const ablauf = b.ablauf.slice(ai, ai + maxLines)
      const hinweise = b.hinweise.slice(hi, hi + maxLines)
      let drawing: Size | null = null
      const hinweiseDone = hi + hinweise.length === b.hinweise.length
      const fits = hinweiseHeight(hinweise.length, b.drawing) <= avail
      // a drawing alone always goes onto a fresh page, so the split loop is guaranteed to end
      const aloneOnFreshPage = cursor === nextArea.top && hinweise.length === 0
      if (!drawingPlaced && hinweiseDone && (fits || aloneOnFreshPage)) {
        drawing = b.drawing
        drawingPlaced = true
      }
      place({
        blockId: b.id,
        top: cursor,
        height: rowHeight(ablauf.length, hinweise.length, drawing),
        zeit: first ? b.zeit : '',
        ablauf,
        hinweise,
        drawing,
      })
      ai += ablauf.length
      hi += hinweise.length
      first = false
      if (ai >= b.ablauf.length && hi >= b.hinweise.length && drawingPlaced) break
      newPage()
    }
  }

  return { pages, oversized }
}
