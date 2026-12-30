import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/app/i18n'
import DemoPage from '../src/pages/demo/DemoPage'
import { BoardingPass } from '../src/pages/ticket/TicketPage'
import type { TicketDetail } from '../src/api/types'

const base: TicketDetail = {
  id: 'ticket-1', queue_id: 'q', display_number: 'A-004', created_at: '', status: 'waiting', position: 2,
  queue_status: 'open', organization_name: 'Atlas', queue_name: 'Service', estimated_wait_seconds: 120,
  rating: null, cabinet: null, next_ticket_id: null, now_serving: null,
}
function pass(fields: Partial<TicketDetail>) {
  return <BoardingPass ticket={{ ...base, ...fields }} onConfirm={vi.fn()} onLeave={vi.fn()}
    onRated={vi.fn()} submitting={false} error={null} />
}

beforeEach(async () => { await i18n.changeLanguage('ru') })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each([[false, false], [true, false], [false, true], [true, true]])('shows only configured channels %s %s', (push, tg) => {
  const options = { push_available: push, telegram_bot_username: tg ? 'QueueBot' : null }
  const { container, rerender } = render(pass(options))
  expect(!!container.querySelector('.bp-stub .bp-options')).toBe(push || tg)
  expect(!!screen.queryByText('Напомнить за 1 человека')).toBe(push)
  const link = screen.queryByRole('link')
  expect(!!link).toBe(tg)
  if (tg) expect(link?.getAttribute('href')).toBe('https://t.me/QueueBot?start=ticket_ticket-1')
  rerender(pass({ ...options, status: 'called' }))
  expect(container.querySelector('.bp-options')).toBeNull()
})

it('handles unsupported push without hiding the ticket', () => {
  render(pass({ push_available: true }))
  fireEvent.click(screen.getByText('Напомнить за 1 человека'))
  screen.getByText(/Уведомления недоступны/)
  screen.getByText('A-004')
})

it('subscribes after permission and confirms only after server success', async () => {
  vi.stubGlobal('Notification', { requestPermission: vi.fn().mockResolvedValue('granted') })
  vi.stubGlobal('PushManager', {})
  const registration = { pushManager: { subscribe: async () => ({
    toJSON: () => ({ endpoint: 'https://push.example.com', keys: { auth: 'a', p256dh: 'b' } }),
  }) } }
  vi.stubGlobal('navigator', { serviceWorker: { register: async () => registration } })
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ public_key: 'abcd' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  render(pass({ push_available: true }))
  fireEvent.click(screen.getByText('Напомнить за 1 человека'))
  await screen.findByText('Уведомление включено')
  expect(fetch.mock.calls[1][0]).toBe('/api/public/push/subscribe')
})

it('links operator, ticket and display across sectors and languages without requests', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const { container } = render(<MemoryRouter><DemoPage /></MemoryRouter>)
  const click = (label: string) => fireEvent.click(screen.getByText(label))
  click('Банк')
  expect(container.querySelector('.bp-details')?.textContent).toContain('Касса')
  click('Вызвать следующего')
  screen.getByText(/Перед вами 1 человек/)
  expect(container.querySelector('.sandbox-tv strong')?.textContent).toContain('A-042')
  click('Не явился')
  expect(container.querySelector('.sandbox-check')?.textContent).toContain('A-042')
  click('Отмена')
  click('Завершить')
  click('Вызвать следующего')
  click('Завершить')
  click('Вызвать следующего')
  expect(container.querySelector('.bp-edge')).toBeTruthy()
  expect(container.querySelector('.bp-room')?.textContent).toBe('1')
  expect(container.querySelector('.sandbox-tv strong')?.textContent).toContain('A-044')
  click('ENG')
  expect(container.querySelector('.sandbox-tv')?.textContent).toContain('Cash desk')
  click('Finish')
  expect(container.querySelector('.rating-form')).toBeTruthy()
  click('Public services')
  expect(container.querySelector('.bp-details')?.textContent).toContain('Documents')
  expect(fetch).not.toHaveBeenCalled()
})
