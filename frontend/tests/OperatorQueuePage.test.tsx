import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import i18n from '../src/app/i18n'
import { markNoShow, startServing, callNext, finishServing } from '../src/api/operator'
import { useOperatorQueue } from '../src/hooks/useOperatorQueue'
import OperatorQueuePage from '../src/pages/operator/OperatorQueuePage'

vi.mock('../src/hooks/useOperatorQueue', () => ({ useOperatorQueue: vi.fn() }))
vi.mock('../src/api/operator', () => ({
  getOperatorQueues: async () => [],
  markNoShow: vi.fn(),
  startServing: vi.fn(),
  callNext: vi.fn(),
  finishServing: vi.fn(),
}))

beforeEach(async () => {
  await i18n.changeLanguage('ru')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function operator(id = '1', status: 'called' | 'serving' = 'called') {
  const ticket = {
    id,
    display_number: 'D-00' + id,
    status,
    queue_id: 'q',
    created_at: new Date().toISOString(),
    called_at: null,
    call_count: 1,
  }
  vi.mocked(useOperatorQueue).mockReturnValue({
    queue: {
      queue_id: 'q',
      queue_status: 'open',
      cabinet_status: id ? 'busy' : 'free',
      current_ticket: id ? ticket : null,
      waiting: [],
      waiting_count: 1,
      no_show: [],
    },
    loading: false,
    cabinetNotSelected: false,
    refresh: vi.fn(),
  })
  return (
    <MemoryRouter>
      <OperatorQueuePage />
    </MemoryRouter>
  )
}

it('requires inline confirmation for the current ticket and blocks Enter until resolved', async () => {
  const view = render(operator())
  const click = () => fireEvent.click(screen.getByRole('button', { name: 'Не явился' }))
  click()
  expect(screen.getByText('Зафиксировать неявку для D-001?')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(startServing).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Отмена'))
  click()
  view.rerender(operator('2'))
  expect(screen.queryByText('Отмена')).toBeNull()
  click()
  expect(markNoShow).not.toHaveBeenCalled()
  click()
  expect(markNoShow).toHaveBeenCalledExactlyOnceWith('2')
  await screen.findByText('Начать приём')
})

it('preserves Space, Enter and F for the matching states', async () => {
  const view = render(operator(''))
  fireEvent.keyDown(window, { code: 'Space' })
  expect(callNext).toHaveBeenCalledOnce()
  await Promise.resolve()
  view.rerender(operator())
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(startServing).toHaveBeenCalledWith('1')
  await Promise.resolve()
  view.rerender(operator('1', 'serving'))
  fireEvent.keyDown(window, { key: 'F' })
  expect(finishServing).toHaveBeenCalledWith('1')
})
