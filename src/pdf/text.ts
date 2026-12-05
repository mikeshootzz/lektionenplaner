export type Measure = (text: string, bold: boolean) => number

const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'

const REPLACEMENTS: Record<string, string> = {
  '→': '->',
  '⇒': '->',
  '←': '<-',
  '≥': '>=',
  '≤': '<=',
  '✓': 'v',
  '\t': ' ',
}

function isWinAnsi(ch: string): boolean {
  const code = ch.codePointAt(0)!
  if (ch === '\n') return true
  if (code >= 0x20 && code <= 0x7e) return true
  if (code >= 0xa0 && code <= 0xff) return true
  return CP1252_EXTRA.includes(ch)
}

export function toWinAnsi(text: string): string {
  let out = ''
  for (const ch of text.normalize('NFC').replace(/\r\n?/g, '\n')) {
    if (ch in REPLACEMENTS) out += REPLACEMENTS[ch]
    else out += isWinAnsi(ch) ? ch : '?'
  }
  return out
}

function breakWord(word: string, maxWidth: number, measure: Measure, bold: boolean): string[] {
  const parts: string[] = []
  let current = ''
  for (const ch of word) {
    if (current && measure(current + ch, bold) > maxWidth) {
      parts.push(current)
      current = ch
    } else {
      current += ch
    }
  }
  parts.push(current)
  return parts
}

export function wrapText(text: string, maxWidth: number, measure: Measure, bold = false): string[] {
  const words = text.split(' ').filter((w) => w !== '')
  if (words.length === 0) return ['']
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (measure(candidate, bold) <= maxWidth) {
      current = candidate
      continue
    }
    if (current) lines.push(current)
    if (measure(word, bold) <= maxWidth) {
      current = word
    } else {
      const parts = breakWord(word, maxWidth, measure, bold)
      lines.push(...parts.slice(0, -1))
      current = parts[parts.length - 1]
    }
  }
  lines.push(current)
  return lines
}
