// Geometry of public/vorlage.pdf (A5), measured in pt with a top-left origin.
// pdf-lib uses a bottom-left origin: pdfY = PAGE_HEIGHT - y.
import type { HeaderFieldName } from '../model/planReducer'

export const PAGE_HEIGHT = 595.276

export interface HeaderField {
  xs: number[]
  yTop: number
  xMax: number
  maxLines: number
}

const repeat = (x: number, n: number) => Array.from({ length: n }, () => x)

export const HEADER_FIELDS: Record<HeaderFieldName, HeaderField> = {
  thema: { xs: repeat(62, 3), yTop: 104, xMax: 390, maxLines: 3 },
  ortDatumZeit: { xs: [143, 155, 151, 30], yTop: 144, xMax: 277, maxLines: 4 },
  dauer: { xs: repeat(314, 4), yTop: 144, xMax: 388, maxLines: 4 },
  zielsetzung: { xs: repeat(76, 4), yTop: 195, xMax: 390, maxLines: 4 },
  teilnehmer: { xs: repeat(77, 4), yTop: 235, xMax: 207, maxLines: 4 },
  material: { xs: [296, 298, 324, 213], yTop: 235, xMax: 390, maxLines: 4 },
}

export const HEADER_FONT_SIZE = 9
export const HEADER_LINE_HEIGHT = 9.6

export const TABLE = {
  cols: {
    zeit: { x0: 28.3, x1: 79.3 },
    ablauf: { x0: 79.3, x1: 280.3 },
    hinweise: { x0: 280.3, x1: 390.7 },
  },
  firstArea: { top: 430.3, bottom: 560.6 },
  nextArea: { top: 73.9, bottom: 560.6 },
  fontSize: 9,
  lineHeight: 11,
  padding: 3,
  drawingGap: 4,
  bulletIndent: 8,
}
