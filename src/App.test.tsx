import { cleanup, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { isAiSupported } from './ai/engine'
import App from './App'
import { clearPlans } from './storage/planStore'

vi.mock('./ai/engine', async (orig) => ({ ...(await orig<typeof import('./ai/engine')>()), isAiSupported: vi.fn() }))

afterEach(cleanup)

beforeEach(async () => {
  await clearPlans()
  localStorage.clear()
})

test('app leaves the loading state under StrictMode', async () => {
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  expect(await screen.findByText('PDF erstellen', {}, { timeout: 3000 })).toBeTruthy()
})

test('AI button only where the assistant is supported', async () => {
  vi.mocked(isAiSupported).mockReturnValue(false)
  const { unmount } = render(<App />)
  await screen.findByText('PDF erstellen', {}, { timeout: 3000 })
  expect(screen.queryByLabelText('KI-Assistent öffnen')).toBeNull()
  unmount()

  vi.mocked(isAiSupported).mockReturnValue(true)
  render(<App />)
  await screen.findByText('PDF erstellen', {}, { timeout: 3000 })
  screen.getByLabelText('KI-Assistent öffnen')
})
