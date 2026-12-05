import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { beforeEach, expect, test } from 'vitest'
import App from './App'
import { clearPlans } from './storage/planStore'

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
