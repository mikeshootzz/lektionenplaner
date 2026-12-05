import { describe, expect, test } from 'vitest'
import { toWinAnsi, wrapText, type Measure } from './text'

const m: Measure = (t) => t.length * 5

describe('toWinAnsi', () => {
  test('replaces arrows, check marks and unsupported chars', () => {
    expect(toWinAnsi('Zug → Ziel ✓ 😀')).toBe('Zug -> Ziel v ?')
  })
  test('keeps German, French and typographic chars', () => {
    const text = 'Übung «Durchführen» – Schütze’s • Thème €'
    expect(toWinAnsi(text)).toBe(text)
  })
  test('turns tabs into spaces and keeps newlines', () => {
    expect(toWinAnsi('a\tb\nc')).toBe('a b\nc')
  })
})

describe('wrapText', () => {
  test('wraps greedily at spaces', () => {
    expect(wrapText('aaa bbb ccc', 40, m)).toEqual(['aaa bbb', 'ccc'])
  })
  test('hard-breaks words wider than the column', () => {
    expect(wrapText('x'.repeat(25), 50, m)).toEqual(['xxxxxxxxxx', 'xxxxxxxxxx', 'xxxxx'])
  })
  test('empty input gives one empty line', () => {
    expect(wrapText('', 50, m)).toEqual([''])
  })
  test('passes bold flag to measure', () => {
    const bold: Measure = (t, b) => t.length * (b ? 10 : 5)
    expect(wrapText('aa bb', 40, bold, true)).toEqual(['aa', 'bb'])
  })
})

test('decomposed accents are composed instead of becoming ?', () => {
  expect(toWinAnsi('Übung été')).toBe('Übung été')
  expect(toWinAnsi('Übung')).toBe('Übung')
})

test('carriage returns are dropped', () => {
  expect(toWinAnsi('a\r\nb\rc')).toBe('a\nb\nc')
})
