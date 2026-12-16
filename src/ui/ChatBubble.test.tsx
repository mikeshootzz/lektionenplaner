import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { deleteModel, generatePlan, hasWebGPU, isModelCached, loadEngine } from '../ai/engine'
import { GenerateError, type GeneratedPlan } from '../ai/generated'
import { ChatBubble } from './ChatBubble'

vi.mock('../ai/engine', () => ({
  hasWebGPU: vi.fn(),
  loadEngine: vi.fn(),
  generatePlan: vi.fn(),
  isModelCached: vi.fn(),
  deleteModel: vi.fn(),
}))

const plan: GeneratedPlan = {
  thema: 'Druckverband',
  zielsetzung: 'Jeder Tn kann einen Druckverband anlegen',
  teilnehmer: '16 Rekr',
  material: '',
  blocks: [
    { minutes: 15, title: 'Einstieg', ablauf: 'A', hinweise: '' },
    { minutes: 30, title: 'Üben', ablauf: 'B', hinweise: '' },
  ],
}

const unloadEngine = vi.fn()

beforeEach(() => {
  vi.mocked(hasWebGPU).mockReturnValue(true)
  vi.mocked(loadEngine).mockResolvedValue({ unload: unloadEngine } as unknown as Awaited<ReturnType<typeof loadEngine>>)
  vi.mocked(isModelCached).mockResolvedValue(false)
  vi.mocked(deleteModel).mockResolvedValue()
  vi.mocked(generatePlan).mockResolvedValue(plan)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

async function openAndLoad() {
  fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
  fireEvent.click(screen.getByRole('button', { name: 'Modell laden' }))
  return screen.findByRole('textbox')
}

function send(box: HTMLElement, text: string) {
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: 'Enter' })
}

describe('ChatBubble', () => {
  test('without WebGPU shows the notice and no input', () => {
    vi.mocked(hasWebGPU).mockReturnValue(false)
    render(<ChatBubble onAccept={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
    screen.getByText(/unterstützt WebGPU nicht/) // throws if missing (no jest-dom)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Modell laden' })).toBeNull()
    expect(loadEngine).not.toHaveBeenCalled()
  })

  test('a failed model load shows the error and offers loading again', async () => {
    vi.mocked(loadEngine).mockRejectedValueOnce(new Error('kein Speicher'))
    render(<ChatBubble onAccept={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
    fireEvent.click(screen.getByRole('button', { name: 'Modell laden' }))
    await screen.findByText('Das Modell konnte nicht geladen werden: kein Speicher')
    screen.getByRole('button', { name: 'Modell laden' })
  })

  test('load, ask, preview, Übernehmen', async () => {
    const onAccept = vi.fn()
    render(<ChatBubble onAccept={onAccept} />)
    const box = await openAndLoad()
    send(box, '45 min Druckverband')
    expect(generatePlan).toHaveBeenCalledWith(
      expect.anything(),
      [{ role: 'user', text: '45 min Druckverband' }],
      expect.any(AbortSignal),
    )
    const acceptButton = await screen.findByRole('button', { name: 'Übernehmen' })
    screen.getByText("30' Üben")
    fireEvent.click(acceptButton)
    expect(onAccept).toHaveBeenCalledWith(plan)
    // review #6: panel closes so the new plan is visible and cannot be accepted twice
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(screen.getByLabelText('KI-Assistent öffnen'))
  })

  test('a failing Übernehmen shows an error and keeps the panel open (review #6)', async () => {
    const onAccept = vi.fn().mockRejectedValue(new Error('QuotaExceededError'))
    render(<ChatBubble onAccept={onAccept} />)
    const box = await openAndLoad()
    send(box, 'A')
    fireEvent.click(await screen.findByRole('button', { name: 'Übernehmen' }))
    await screen.findByText('Plan konnte nicht gespeichert werden: QuotaExceededError')
    screen.getByRole('dialog')
  })

  test('focus moves into the panel, Escape closes it and focus returns to the button (review #7)', async () => {
    render(<ChatBubble onAccept={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Modell laden' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('KI-Assistent öffnen'))
  })

  test('the busy row is a live status (review #7)', async () => {
    vi.mocked(generatePlan).mockImplementationOnce(() => new Promise(() => {}))
    render(<ChatBubble onAccept={vi.fn()} />)
    send(await openAndLoad(), 'A')
    expect(screen.getByRole('status').textContent).toContain('Plan wird erstellt…')
  })

  test('Shift+Enter does not send', async () => {
    render(<ChatBubble onAccept={vi.fn()} />)
    const box = await openAndLoad()
    fireEvent.change(box, { target: { value: 'A' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(generatePlan).not.toHaveBeenCalled()
  })

  test('follow-up sends the earlier plan as history', async () => {
    render(<ChatBubble onAccept={vi.fn()} />)
    const box = await openAndLoad()
    send(box, '45 min Druckverband')
    await screen.findByRole('button', { name: 'Übernehmen' })
    send(box, 'länger üben')
    await waitFor(() => expect(generatePlan).toHaveBeenCalledTimes(2))
    expect(vi.mocked(generatePlan).mock.calls[1][1]).toEqual([
      { role: 'user', text: '45 min Druckverband' },
      { role: 'assistant', plan },
      { role: 'user', text: 'länger üben' },
    ])
  })

  test('error is shown and excluded from history', async () => {
    vi.mocked(generatePlan).mockRejectedValueOnce(
      new GenerateError('Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.'),
    )
    render(<ChatBubble onAccept={vi.fn()} />)
    const box = await openAndLoad()
    send(box, 'A')
    await screen.findByText('Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.')
    send(box, 'B')
    await waitFor(() => expect(generatePlan).toHaveBeenCalledTimes(2))
    expect(vi.mocked(generatePlan).mock.calls[1][1]).toEqual([
      { role: 'user', text: 'A' },
      { role: 'user', text: 'B' },
    ])
  })

  test('Stopp aborts the running generation and frees the input', async () => {
    vi.mocked(generatePlan).mockImplementationOnce(
      (_engine, _history, signal) =>
        new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new GenerateError('Abgebrochen.')))),
    )
    render(<ChatBubble onAccept={vi.fn()} />)
    const box = await openAndLoad()
    send(box, 'A')
    screen.getByText('Plan wird erstellt…')
    expect((box as HTMLTextAreaElement).disabled).toBe(true)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Stopp' })))
    expect(vi.mocked(generatePlan).mock.calls[0][2]!.aborted).toBe(true)
    await waitFor(() => expect((box as HTMLTextAreaElement).disabled).toBe(false))
    expect(screen.queryByText('Plan wird erstellt…')).toBeNull()
  })

  test('closing the panel aborts the running generation', async () => {
    vi.mocked(generatePlan).mockImplementationOnce(() => new Promise(() => {}))
    render(<ChatBubble onAccept={vi.fn()} />)
    const box = await openAndLoad()
    send(box, 'A')
    fireEvent.click(screen.getByLabelText('KI-Assistent schliessen'))
    expect(vi.mocked(generatePlan).mock.calls[0][2]!.aborted).toBe(true)
  })

  test('no delete button while the model is not on the device', async () => {
    render(<ChatBubble onAccept={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
    await waitFor(() => expect(isModelCached).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Modell löschen' })).toBeNull()
  })

  test('a cached model can be deleted after confirming', async () => {
    vi.mocked(isModelCached).mockResolvedValue(true)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<ChatBubble onAccept={vi.fn()} />)
    await openAndLoad()
    fireEvent.click(await screen.findByRole('button', { name: 'Modell löschen' }))
    expect(confirm.mock.calls[0][0]).toContain('Deine Pläne bleiben erhalten')
    await waitFor(() => expect(deleteModel).toHaveBeenCalled())
    expect(unloadEngine).toHaveBeenCalled()
    await screen.findByRole('button', { name: 'Modell laden' })
    expect(screen.queryByRole('button', { name: 'Modell löschen' })).toBeNull()
  })

  test('cancelling the confirmation keeps the model', async () => {
    vi.mocked(isModelCached).mockResolvedValue(true)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ChatBubble onAccept={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
    fireEvent.click(await screen.findByRole('button', { name: 'Modell löschen' }))
    expect(deleteModel).not.toHaveBeenCalled()
  })

  test('the delete button appears once the model has been loaded', async () => {
    render(<ChatBubble onAccept={vi.fn()} />)
    await openAndLoad()
    await screen.findByRole('button', { name: 'Modell löschen' })
  })
})
