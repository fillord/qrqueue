import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { Organization, TicketDetail, User } from '../src/api/types'
import { getOrganizations, updateOrganization } from '../src/api/superadmin'
import { useAuth } from '../src/app/AuthContext'
import Layout from '../src/app/Layout'
import i18n from '../src/app/i18n'
import { useTicket } from '../src/hooks/useTicket'
import { useOperatorQueue } from '../src/hooks/useOperatorQueue'
import { adminHome, adminPathAllowed } from '../src/lib/adminPermissions'
import AdminLayout from '../src/pages/admin/AdminLayout'
import OperatorQueuePage from '../src/pages/operator/OperatorQueuePage'
import RegistrarPage from '../src/pages/registrar/RegistrarPage'
import SaOrganizationsPage from '../src/pages/superadmin/SaOrganizationsPage'
import TicketPage from '../src/pages/ticket/TicketPage'

vi.mock('../src/app/AuthContext', () => ({ useAuth: vi.fn() }))
vi.mock('../src/hooks/useTicket', () => ({ useTicket: vi.fn() }))
vi.mock('../src/hooks/useOperatorQueue', () => ({ useOperatorQueue: vi.fn() }))
vi.mock('../src/api/operator', () => ({ getOperatorQueues: async () => [] }))
vi.mock('../src/api/registrar', () => ({ getRegistrarQueues: async () => [] }))
vi.mock('../src/api/superadmin', () => ({ getOrganizations: vi.fn(), updateOrganization: vi.fn() }))

const brand = { brand_color: '#3247CF', logo_url: '/mark.svg' }
function session(role: User['role'], hr_enabled: boolean) {
  const user = { role, hr_enabled, full_name: 'Demo', assistant_enabled: false } as User
  vi.mocked(useAuth).mockReturnValue({ status: 'authenticated', user } as ReturnType<typeof useAuth>)
  return user
}
beforeEach(async () => {
  await i18n.changeLanguage('ru')
  vi.mocked(useAuth).mockReturnValue({ status: 'anonymous', user: null } as ReturnType<typeof useAuth>)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

function shell(path: string) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/t/:id" element={<TicketPage />} />
          <Route path="/operator/queue" element={<OperatorQueuePage />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
}

function serving(started_at?: string) {
  const ticket: TicketDetail = {
    ...brand,
    id: 't1',
    display_number: 'D-001',
    queue_id: 'q',
    queue_name: 'Услуга',
    queue_status: 'open',
    organization_name: 'City',
    created_at: '',
    status: 'serving',
    started_at,
    cabinet: { id: 'c', label: '205' },
    estimated_wait_seconds: null,
    rating: null,
    position: null,
    now_serving: null,
    next_ticket_id: null,
  }
  vi.mocked(useTicket).mockReturnValue({ ticket, loading: false, error: null, notFound: false })
}
function checkBrand(color: string, logo: string) {
  expect(document.querySelector<HTMLElement>('.app-shell')?.style.getPropertyValue('--ob-accent')).toBe(color)
  expect(document.querySelector('.app-header .ob-logo')?.getAttribute('src')).toBe(logo)
}

it('renders the ticket brand and ticks from the actual service start, with a legacy fallback', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-10T10:00:59Z'))
  serving('2026-01-10T10:00:00Z')
  const view = render(shell('/t/t1'))
  checkBrand(brand.brand_color, brand.logo_url)
  expect(screen.getByText('00:59')).toBeTruthy()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByText('01:00')).toBeTruthy()
  serving()
  view.rerender(shell('/t/t1'))
  expect(screen.getByText('Сейчас')).toBeTruthy()
  expect(document.querySelector('.bp-stripe')).toBeTruthy()
})

it('updates operator branding on a new snapshot and falls back for a failed image', () => {
  session('operator', false)
  function snapshot(color: string, logo: string) {
    vi.mocked(useOperatorQueue).mockReturnValue({
      loading: false,
      cabinetNotSelected: false,
      refresh: vi.fn(),
      queue: {
        queue_id: 'q',
        cabinet_status: 'free',
        queue_status: 'open',
        current_ticket: null,
        waiting: [],
        waiting_count: 0,
        no_show: [],
        brand_color: color,
        logo_url: logo,
      },
    })
    return shell('/operator/queue')
  }
  const view = render(snapshot('#443322', '/first.svg'))
  checkBrand('#443322', '/first.svg')
  view.rerender(snapshot('#112233', '/second.svg'))
  checkBrand('#112233', '/second.svg')
  fireEvent.error(document.querySelector('.ob-logo')!)
  expect(document.querySelector('.ob-mark')).toBeTruthy()
})

it.each([false, true])('respects hr_enabled=%s in the sidebar and registrar', async (enabled) => {
  const user = session('org_admin', enabled)
  const nav = render(
    <MemoryRouter>
      <AdminLayout />
    </MemoryRouter>,
  )
  expect(!!document.querySelector('a[href="/admin/attendance"]')).toBe(enabled)
  expect(adminPathAllowed(user, '/admin/attendance/employees')).toBe(enabled)
  expect(adminPathAllowed(user, '/admin/organization')).toBe(true)
  expect(adminHome({ ...user, admin_modules: ['attendance'] })).toBe(
    enabled ? '/admin/attendance' : '/admin/access',
  )
  nav.unmount()
  session('registrar', enabled)
  render(
    <MemoryRouter>
      <RegistrarPage />
    </MemoryRouter>,
  )
  await screen.findByText(i18n.t('registrar.empty'))
  expect(!!document.querySelector('a[href="/attendance/kiosk"]')).toBe(enabled)
})

it('sends only the HR flag for the chosen organization and reflects the response', async () => {
  const org = {
    id: 'test',
    name: 'City',
    slug: 'city',
    plan: 'basic',
    hr_enabled: false,
    is_active: true,
  } as Organization
  vi.mocked(getOrganizations).mockResolvedValue([org])
  vi.mocked(updateOrganization).mockResolvedValue({ ...org, hr_enabled: true })
  render(
    <MemoryRouter>
      <SaOrganizationsPage />
    </MemoryRouter>,
  )
  const toggle = await screen.findByRole('switch', { name: /City/ })
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
  expect(updateOrganization).toHaveBeenCalledWith('test', { hr_enabled: true })
})
