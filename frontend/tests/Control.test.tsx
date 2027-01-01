import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import TermsForm from '../src/pages/superadmin/TermsForm'
import ProfilePage from '../src/pages/profile/ProfilePage'
import AdminLayout from '../src/pages/admin/AdminLayout'
import AnnouncementsPage from "../src/pages/superadmin/AnnouncementsPage"
import i18n from '../src/app/i18n'
import type { Control } from '../src/api/control'

vi.mock('../src/app/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'org_admin', full_name: 'Admin', email: 'admin@example.com' } }),
}))
const limits = { max_cabinets: 5, max_operators: 5, max_tv_screens: 1, max_queues: 3 }
const features = { online_booking: true, qr_poster: true, tv_voice_studio: true, custom_branding: true, kiosk_enabled: false, advanced_analytics: false, telegram_digest: false }
const org = {
  plan: 'basic', subscription_status: 'active', subscription_ends_at: null,
  usage: { queues: 2, cabinets: 1, operators: 3, tv_screens: 0 },
  hr_enabled: true, hr: { departments: 1, employees: 12, kiosks: 1 },
  plans: { basic: { ...limits, ...features } }, limits, features,
} as Control
beforeEach(async () => { await i18n.changeLanguage('ru') })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('previews custom and unlimited quotas, sends HR separately', async () => {
  const save = vi.fn()
  render(<TermsForm org={org} save={save} />)
  fireEvent.change(screen.getByLabelText('Кабинеты'), { target: { value: 'custom' } })
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '9' } })
  screen.getByText('1 / 9')
  fireEvent.change(screen.getByLabelText('Очереди'), { target: { value: 'unlimited' } })
  screen.getByText('2 / ∞')
  fireEvent.click(screen.getByLabelText('Учёт времени HR'))
  fireEvent.click(screen.getByLabelText('Киоск'))
  fireEvent.click(screen.getByText('Сохранить'))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
    limit_overrides: { max_queues: -1, max_cabinets: 9 }, feature_overrides: { kiosk: true }, hr_enabled: false,
  })))
})

it('shows all four meters and warns before expiration in profile', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...org, days_remaining: 3,
    subscription_ends_at: '2030-01-04T12:00:00Z', has_custom_overrides: true })))
  render(<MemoryRouter><ProfilePage /></MemoryRouter>)
  await screen.findByText('Индивидуальные условия')
  screen.getByText('Учёт времени HR')
  screen.getByText('QR-стенд (A4/A5 PDF)')
  screen.getByText("Онлайн-запись")
  screen.getByText('Дикторская озвучка ТВ (KK + RU)')
  screen.getByText(/менее чем через неделю/)
  expect(screen.getAllByRole('progressbar')).toHaveLength(4)
})

it('closes the warning and updates the unread count in AdminLayout', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([
    { id: 'a', title: 'Maintenance', severity: 'warning', body: 'Tonight', is_read: false },
    { id: 'b', title: 'Hello', severity: 'info', body: 'News', is_read: false },
  ])).mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter><AdminLayout /></MemoryRouter>)
  await screen.findByText('Maintenance')
  const bell = screen.getByLabelText('Уведомления')
  expect(bell.textContent).toBe('2')
  fireEvent.click(screen.getByLabelText('Прочитано'))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(bell.textContent).toBe('1')
  expect(fetch.mock.calls[1][0]).toBe('/api/admin/announcements/a/read')
  fireEvent.click(bell)
  screen.getByText('Hello')
})

it('keeps the addressed tenant after publishing and does not widen the audience', async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    Response.json(url.endsWith('organizations') ? [{ id: 'abc', name: 'Atlas' }] : init?.method === 'POST' ? {} : []))
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter initialEntries={['/sa/announcements?org=abc']}><AnnouncementsPage /></MemoryRouter>)
  await screen.findByText('Atlas')
  const select = screen.getByLabelText('Получатель') as HTMLSelectElement
  expect(select.value).toBe('abc')
  fireEvent.change(screen.getByLabelText('Заголовок'), { target: { value: 'Title' } })
  fireEvent.change(screen.getByLabelText('Текст сообщения'), { target: { value: 'Body' } })
  fireEvent.click(screen.getByText('Отправить уведомление'))
  await screen.findByText('Уведомление опубликовано')
  const body = fetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body
  expect(JSON.parse(String(body))).toMatchObject({ target_organization_id: 'abc', send_telegram: false })
  expect(select.value).toBe('abc')
})

it('can make a subscription perpetual and revert custom limits', async () => {
  const save = vi.fn()
  render(<TermsForm org={{ ...org, subscription_status: 'expired', limit_overrides: { max_cabinets: 1 },
    subscription_ends_at: '2025-01-01T12:00:00Z' }} save={save} />)
  fireEvent.change(screen.getByLabelText('Кабинеты'), { target: { value: 'base' } })
  screen.getByText('1 / 5')
  fireEvent.click(screen.getByText('Бессрочно'))
  fireEvent.click(screen.getByText('Сохранить'))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
    limit_overrides: null, subscription_ends_at: null, subscription_status: 'active',
  })))
})

it('lets SA override both poster and voice, then restore the poster default', async () => {
  const save = vi.fn()
  render(<TermsForm org={org} save={save} />)
  const poster = screen.getByRole('switch', { name: /QR-стенд/ })
  fireEvent.click(poster)
  fireEvent.click(screen.getByText(/Переопределено/))
  expect((poster as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('switch', { name: /Дикторская озвучка/ }))
  fireEvent.click(screen.getByText('Сохранить'))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
    feature_overrides: { qr_poster: null, tv_voice_studio: false },
  })))
})

it('disables online booking independently from poster and voice', async () => {
  const save = vi.fn()
  render(<TermsForm org={org} save={save}/>)
  fireEvent.click(screen.getByRole('switch', {name:'Онлайн-запись на слот'}))
  fireEvent.click(screen.getByText('Сохранить'))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
    feature_overrides: { online_booking:false },
  })))
})
