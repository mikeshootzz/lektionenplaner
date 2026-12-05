import { describe, expect, test } from 'vitest'
import { handleDrawioMessage } from './protocol'

const PNG = 'data:image/png;base64,AAAA'

describe('handleDrawioMessage', () => {
  test('init loads the existing drawing', () => {
    expect(handleDrawioMessage(JSON.stringify({ event: 'init' }), PNG)).toEqual({ send: { action: 'load', xmlpng: PNG } })
  })

  test('init starts empty without a drawing', () => {
    expect(handleDrawioMessage(JSON.stringify({ event: 'init' }), null)).toEqual({ send: { action: 'load', xml: '' } })
  })

  test('save requests an xmlpng export', () => {
    expect(handleDrawioMessage(JSON.stringify({ event: 'save', xml: '<x/>' }), null)).toEqual({
      send: { action: 'export', format: 'xmlpng', spinKey: 'saving' },
    })
  })

  test('export returns the data and closes', () => {
    expect(handleDrawioMessage(JSON.stringify({ event: 'export', data: PNG }), null)).toEqual({ result: PNG, close: true })
  })

  test('exit closes without result', () => {
    expect(handleDrawioMessage(JSON.stringify({ event: 'exit' }), PNG)).toEqual({ close: true })
  })

  test('ignores garbage and unknown events', () => {
    expect(handleDrawioMessage('garbage', null)).toEqual({})
    expect(handleDrawioMessage(42, null)).toEqual({})
    expect(handleDrawioMessage(JSON.stringify({ event: 'autosave' }), null)).toEqual({})
  })

  test('ignores export payloads that are not png data urls', () => {
    expect(handleDrawioMessage(JSON.stringify({ event: 'export', data: '<svg/>' }), null)).toEqual({})
  })
})
