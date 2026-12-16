import { cleanup, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { isAiSupported } from './ai/engine'
import App from './App'
import { clearPlans } from './storage/planStore'

vi.mock('./ai/engine', async (orig) => ({ ...(await orig<typeof import('./ai/engine')>()), isAiSupported: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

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

function stubApi(handler: (path: string) => Response | Promise<Response>) {
  vi.stubEnv('VITE_API_URL', 'https://api.test')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://api.test')) return handler(url.replace('https://api.test', ''))
      return new Response('', { status: 404 })
    }),
  )
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

test('no login button without API URL', async () => {
  vi.stubEnv('VITE_API_URL', '')
  render(<App />)
  await screen.findByText('PDF erstellen', {}, { timeout: 3000 })
  expect(screen.queryByText('Anmelden')).toBeNull()
})

test('app loads when backend unreachable', async () => {
  vi.stubEnv('VITE_API_URL', 'https://api.test')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
  render(<App />)
  await screen.findByText('PDF erstellen', {}, { timeout: 3000 })
  expect(await screen.findByRole('button', { name: 'Anmelden' })).toBeTruthy()
  expect(screen.queryByText('Offline')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Abmelden' })).toBeNull()
  screen.getByText(/nur in diesem Browser gespeichert/)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('shows login when logged out', async () => {
  stubApi(() => new Response('', { status: 401 }))
  render(<App />)
  expect(await screen.findByRole('button', { name: 'Anmelden' })).toBeTruthy()
})

test('shows name and status when logged in', async () => {
  stubApi((path) => (path.startsWith('/api/me') ? json({ sub: 'u1', name: 'Mike' }) : json([])))
  render(<App />)
  expect(await screen.findByText('Mike')).toBeTruthy()
  expect((await screen.findByText('Synchronisiert')).getAttribute('role')).toBe('status')
  screen.getByRole('button', { name: 'Abmelden', hidden: true })
})

test('shows offline once a session exists in this tab', async () => {
  let up = true
  stubApi((path) => {
    if (!up) throw new TypeError('network')
    return path.startsWith('/api/me') ? json({ sub: 'u1', name: 'Mike' }) : json([])
  })
  render(<App />)
  await screen.findByText('Synchronisiert')
  up = false
  window.dispatchEvent(new Event('online'))
  expect(await screen.findByText('Offline')).toBeTruthy()
  screen.getByRole('button', { name: 'Abmelden', hidden: true })
  screen.getByText(/mit deinem Konto synchronisiert/)
})
