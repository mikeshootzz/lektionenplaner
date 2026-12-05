import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { DrawioModal } from './DrawioModal'

test('cancel button closes the editor even if draw.io never loads', () => {
  const onClose = vi.fn()
  render(<DrawioModal initial={null} onSave={vi.fn()} onClose={onClose} />)
  fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
  expect(onClose).toHaveBeenCalledOnce()
})
