import { describe, expect, test } from 'vitest'
import { GenerateError, parseGenerated, targetMinutesFrom, toPlan } from './generated'

const valid = {
  thema: 'Druckverband',
  zielsetzung: 'Jeder Tn kann …',
  teilnehmer: '16 Rekr',
  material: 'Flipchart',
  blocks: [
    { minutes: 10, title: 'Einstieg', ablauf: 'Ziel nennen', hinweise: '' },
    { minutes: 20, title: 'Üben', ablauf: '- A\n\n- B', hinweise: 'Zweiergruppen' },
  ],
}
const raw = JSON.stringify(valid)

describe('parseGenerated', () => {
  test('parses plain JSON', () => expect(parseGenerated(raw, null).thema).toBe('Druckverband'))

  test('strips think tags and surrounding text', () =>
    expect(parseGenerated(`<think>\n</think>\nHier: ${raw} fertig`, null).blocks).toHaveLength(2))

  test('rejects garbage and truncated JSON', () => {
    expect(() => parseGenerated('1000000', null)).toThrow(GenerateError)
    expect(() => parseGenerated(raw.slice(0, 80), null)).toThrow(GenerateError)
  })

  test('rejects a plan without blocks', () =>
    expect(() => parseGenerated(JSON.stringify({ ...valid, blocks: [] }), null)).toThrow(GenerateError))

  test('rejects a block without usable minutes', () =>
    expect(() =>
      parseGenerated(JSON.stringify({ ...valid, blocks: [{ ...valid.blocks[0], minutes: 'zehn' }] }), null),
    ).toThrow(GenerateError))

  test('replaces ß with ss everywhere', () => {
    const g = parseGenerated(raw.replace('Druckverband', 'Grösse ß').replace('Ziel nennen', 'Gruß'), null)
    expect(g.thema).toBe('Grösse ss')
    expect(g.blocks[0].ablauf).toBe('Gruss')
  })

  test('removes blank lines in ablauf', () => expect(parseGenerated(raw, null).blocks[1].ablauf).toBe('- A\n- B'))

  test('drops completely empty blocks', () => {
    const blocks = [...valid.blocks, { minutes: 5, title: '', ablauf: '', hinweise: '' }]
    expect(parseGenerated(JSON.stringify({ ...valid, blocks }), null).blocks).toHaveLength(2)
  })

  test('coerces minutes to integers', () => {
    const blocks = [
      { ...valid.blocks[0], minutes: '10' },
      { ...valid.blocks[1], minutes: 7.5 },
    ]
    expect(parseGenerated(JSON.stringify({ ...valid, blocks }), null).blocks.map((b) => b.minutes)).toEqual([10, 8])
  })

  test('missing string fields become empty strings', () => {
    const { material: _, ...rest } = valid
    expect(parseGenerated(JSON.stringify(rest), null).material).toBe('')
  })

  test('scales minutes to the target, remainder on the longest block', () => {
    expect(parseGenerated(raw, 45).blocks.map((b) => b.minutes)).toEqual([15, 30])
    const three = { ...valid, blocks: [valid.blocks[0], valid.blocks[0], valid.blocks[0]] }
    expect(parseGenerated(JSON.stringify(three), 31).blocks.reduce((a, b) => a + b.minutes, 0)).toBe(31)
  })

  test('keeps minutes when no target or already matching', () => {
    expect(parseGenerated(raw, 30).blocks.map((b) => b.minutes)).toEqual([10, 20])
    expect(parseGenerated(raw, null).blocks.map((b) => b.minutes)).toEqual([10, 20])
  })
})

test('targetMinutesFrom', () => {
  expect(targetMinutesFrom(['45 Minuten Druckverband'])).toBe(45)
  expect(targetMinutesFrom(['30 min Stgw'])).toBe(30)
  expect(targetMinutesFrom(["Lektion 90'"])).toBe(90)
  expect(targetMinutesFrom(['2 Stunden Theorie'])).toBe(120)
  expect(targetMinutesFrom(['1.5 h Theorie'])).toBe(90)
  expect(targetMinutesFrom(['1,5 Std. Theorie'])).toBe(90)
  expect(targetMinutesFrom(['Druckverband für 16 Rekr'])).toBeNull()
  expect(targetMinutesFrom(['Stgw 90 Ladetätigkeiten'])).toBeNull()
  expect(targetMinutesFrom(['45 min Druckverband', 'Übungsteil länger'])).toBe(45)
  expect(targetMinutesFrom(['45 min', 'mach daraus 60 Minuten'])).toBe(60)
})

test('targetMinutesFrom ignores phase durations in follow-ups (review #1)', () => {
  expect(targetMinutesFrom(['45 min Druckverband', 'Einstieg nur 3 min'])).toBe(45)
  expect(targetMinutesFrom(['Einstieg 5 min, Vormachen 10 min, Üben 25 min, Kontrolle 5 min'])).toBeNull()
  expect(targetMinutesFrom(['45 min Druckverband', 'Einstieg 5 min, Üben 25 min'])).toBe(45)
})

test('targetMinutesFrom handles Swiss numbers and times (review #2)', () => {
  expect(targetMinutesFrom(["Distanz 1'000 m, 45 min"])).toBe(45)
  expect(targetMinutesFrom(['Dienstag 13.30 h, 45 min'])).toBe(45)
  expect(targetMinutesFrom(['0800 h Antreten'])).toBeNull()
  expect(targetMinutesFrom(['1 Stunde 30 min Theorie'])).toBe(90)
})

test('scaling is skipped when it would leave a block below 1 minute', () => {
  const five = { ...valid, blocks: Array.from({ length: 5 }, () => valid.blocks[0]) }
  expect(parseGenerated(JSON.stringify(five), 3).blocks.map((b) => b.minutes)).toEqual([10, 10, 10, 10, 10])
})

test('toPlan creates a fresh plan', () => {
  const p = toPlan(parseGenerated(raw, null))
  expect(p).toMatchObject({ schemaVersion: 1, thema: 'Druckverband', ortDatumZeit: '', dauer: null })
  expect(p.blocks[0]).toMatchObject({ minutes: 10, title: 'Einstieg', drawing: null })
  expect(new Set(p.blocks.map((b) => b.id)).size).toBe(2)
})
