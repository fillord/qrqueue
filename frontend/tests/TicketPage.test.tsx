import { act, fireEvent, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { TicketDetail } from '../src/api/types'
import i18n from '../src/app/i18n'
import { useTicket } from '../src/hooks/useTicket'
import TicketPage from '../src/pages/ticket/TicketPage'

vi.mock('../src/hooks/useTicket', () => ({ useTicket: vi.fn() }))
vi.mock('../src/components/PushOptInBanner', () => ({ default: () => null }))

const ticket: TicketDetail = {
  id: 'ticket-1', queue_id: 'queue-1', display_number: 'T-024', status: 'waiting',
  created_at: '2026-09-25T09:00:00Z', organization_name: 'Клиника', queue_name: 'Терапия',
  position: 3, queue_status: 'open', now_serving: 'T-021', estimated_wait_seconds: 600,
  cabinet: null, rating: null, next_ticket_id: null,
}

beforeEach(async () => { await i18n.changeLanguage('ru') })
afterEach(cleanup)

function mount() {
  return render(<MemoryRouter initialEntries={['/t/ticket-1']}><Routes>
    <Route path="/t/:id" element={<TicketPage />} />
  </Routes></MemoryRouter>)
}

it('keeps the queue, ticket number and waiting position readable on one pass', async () => {
  vi.mocked(useTicket).mockReturnValue({ ticket, loading: false, notFound: false, error: null })
  mount()
  expect(screen.getByText('Клиника')).toBeTruthy()
  expect(screen.getByText('Терапия')).toBeTruthy()
  expect(screen.getByText('T-024')).toBeTruthy()
  expect(screen.getByText('Ваше место в очереди')).toBeTruthy()
  expect(screen.getByText('T-021')).toBeTruthy()
})

it('shows the destination and confirmation action when called', () => {
  vi.mocked(useTicket).mockReturnValue({ ticket: { ...ticket, status: 'called', cabinet: { id: 'c-1', label: 'Кабинет 3' } }, loading: false, notFound: false, error: null })
  mount()
  expect(screen.getByText('Кабинет 3')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Я здесь' })).toBeTruthy()
})

it('shows expired tickets as closed without queue actions or waiting position', () => {
  vi.mocked(useTicket).mockReturnValue({ ticket: { ...ticket, status: 'expired', position: null }, loading: false, notFound: false, error: null })
  mount()
  expect(screen.getByText('Рабочий день закончился. Талон закрыт.')).toBeTruthy()
  expect(screen.getByText('Этот талон больше не действует. Для посещения в новый рабочий день получите новый талон.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Выйти из очереди' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Я здесь' })).toBeNull()
  expect(screen.queryByText('Ваше место в очереди')).toBeNull()
})

function passAt(status: TicketDetail['status']) {
  vi.mocked(useTicket).mockReturnValue({
    ticket: { ...ticket, status },
    loading: false,
    notFound: false,
    error: null,
  })
  return (
    <MemoryRouter initialEntries={['/t/ticket-1']}>
      <Routes>
        <Route path="/t/:id" element={<TicketPage />} />
      </Routes>
    </MemoryRouter>
  )
}

afterEach(() => vi.useRealTimers())

it('retains one upper body through all states and tears the stub only once on confirmation', () => {
  vi.useFakeTimers()
  const view = render(passAt('waiting'))
  const body = document.querySelector('.bp-upper')!
  const rows = Array.from(body.children)
  expect(rows).toHaveLength(3)
  for (const status of ['called', 'confirmed', 'serving', 'served', 'left'] as const) {
    view.rerender(passAt(status))
    expect(document.querySelector('.bp-upper')).toBe(body)
    rows.forEach((row, i) => expect(body.children[i]).toBe(row))
    expect(!!document.querySelector('.bp-tearing')).toBe(status === 'confirmed')
    act(() => vi.advanceTimersByTime(560))
    expect(!!document.querySelector('.bp-stub')).toBe(status === 'called')
    expect(!!document.querySelector('.bp-edge')).toBe(status !== 'called')
  }
})

it.each(['waiting', 'called'] as const)(
  'keeps the upper body in place and delays cancellation from %s',
  (status) => {
    vi.useFakeTimers()
    const view = render(passAt(status))
    const upper = document.querySelector('.bp-upper')
    fireEvent.click(screen.getByRole('button', { name: 'Выйти из очереди' }))
    expect(document.querySelector('.bp-upper')).toBe(upper)
    expect(document.querySelector('.bp-stub')?.contains(screen.getByText('Отменить талон'))).toBe(true)
    fireEvent.click(screen.getByText('Остаться'))
    expect(screen.queryByText('Отменить талон')).toBeNull()
    view.rerender(passAt('left'))
    act(() => vi.advanceTimersByTime(559))
    expect(document.querySelector('.bp-tearing')).toBeTruthy()
    expect(document.querySelector('.is-void, .bp-stamp')).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(document.querySelector('.bp-stub')).toBeNull()
    expect(document.querySelector('.is-void .bp-stamp')?.textContent).toBe('АННУЛИРОВАН')
  },
)

it.each(['confirmed', 'serving'] as const)(
  'stamps cancellation immediately after %s without another tear',
  (status) => {
    const view = render(passAt(status))
    view.rerender(passAt('left'))
    expect(document.querySelector('.bp-tearing, .bp-stub')).toBeNull()
    expect(document.querySelector('.is-void .bp-stamp')).toBeTruthy()
  },
)

it('keeps the last assigned room on a completed ticket when the cabinet is released', () => {
  vi.mocked(useTicket).mockReturnValue({
    ticket: { ...ticket, status: 'serving', cabinet: { id: 'cab-1', label: '205' } },
    loading: false,
    notFound: false,
    error: null,
  })
  const view = mount()
  view.rerender(passAt('served'))
  expect(screen.getByText('205')).toBeTruthy()
  expect(document.querySelector('.bp-ticket .rating-form')).toBeNull()
  expect(document.querySelector('.bp-ticket + .bp-card .rating-form')).toBeTruthy()
})

it('shows the transfer notice in the stub with the same number', () => {
  vi.mocked(useTicket).mockReturnValue({ ticket: { ...ticket, transfer_count: 1, queue_name: 'Касса' },
    loading: false, notFound: false, error: null })
  mount()
  expect(screen.getByText('Вы переведены в очередь: Касса').closest('.bp-stub')).toBeTruthy()
  expect(screen.getByText('T-024')).toBeTruthy()
})
