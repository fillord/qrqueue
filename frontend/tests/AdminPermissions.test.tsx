import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AdminModule, StaffUser, User } from '../src/api/types'
import { useAuth } from '../src/app/AuthContext'
import i18n from '../src/app/i18n'
import ProtectedRoute from '../src/app/ProtectedRoute'
import { adminHome, adminPathAllowed, ADMIN_MODULES } from '../src/lib/adminPermissions'
import { allowedAssistantAction, getAssistantAction, getAssistantActionById } from '../src/lib/assistantActions'
import AdminLayout from '../src/pages/admin/AdminLayout'
import AdminFormModal from '../src/pages/superadmin/AdminFormModal'
import AdminEditModal from '../src/pages/superadmin/AdminEditModal'
import UserFormModal from '../src/pages/superadmin/UserFormModal'

vi.mock('../src/app/AuthContext', () => ({ useAuth: vi.fn() }))
const principal = (modules: AdminModule[]): User => ({ id: 'u', email: 'test@example.com', full_name: 'Admin',
  role: 'org_admin', organization_id: 'org', admin_modules: modules, totp_enabled: true,
  has_photo: false, photo_revision: 0, assistant_enabled: true, assistant_ai_enabled: false })
beforeEach(async () => { await i18n.changeLanguage('en'); window.localStorage.clear() })
afterEach(cleanup)

it.each([
  [[], '/admin/access'], [['attendance'], '/admin/attendance'], [['tv'], '/admin/tv-screens'], [['queues'], '/admin/queues'],
  [['attendance', 'tv'], '/admin/attendance'], [['attendance', 'queues'], '/admin/attendance'],
  [['tv', 'queues'], '/admin/queues'], [ADMIN_MODULES, '/admin'],
] as [AdminModule[], string][])('restricts navigation for %j', (modules, home) => {
  const user = principal(modules)
  expect(adminHome(user)).toBe(home)
  expect(adminPathAllowed(user, '/admin/attendance/employees')).toBe(modules.includes('attendance'))
  expect(adminPathAllowed(user, '/admin/signage')).toBe(modules.includes('tv'))
  expect(adminPathAllowed(user, '/admin/queues/123/schedule')).toBe(modules.includes('queues'))
  expect(adminPathAllowed(user, '/admin/tv-screens')).toBe(modules.includes('tv') || modules.includes('queues'))
  expect(adminPathAllowed(user, '/profile')).toBe(true)
  expect(adminPathAllowed(user, '/admin/organization')).toBe(modules.length === 3)
  vi.mocked(useAuth).mockReturnValue({ status: 'authenticated', user } as ReturnType<typeof useAuth>)
  render(<MemoryRouter initialEntries={[home]}><AdminLayout /></MemoryRouter>)
  const hrefs = [...document.querySelectorAll('a')].map((element) => element.getAttribute('href'))
  expect(hrefs.includes('/admin/attendance/employees')).toBe(modules.includes('attendance'))
  expect(hrefs.includes('/admin/signage')).toBe(modules.includes('tv'))
  expect(hrefs.includes('/admin/queues')).toBe(modules.includes('queues'))
})

function Location() { return <output data-testid="location">{useLocation().pathname}</output> }
it.each(['/admin/queues', '/admin/organization', '/admin/signage', '/tv/preview/123'])('blocks direct URL %s', (path) => {
  vi.mocked(useAuth).mockReturnValue({ status: 'authenticated', user: principal(['attendance']) } as ReturnType<typeof useAuth>)
  render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path={path} element={<ProtectedRoute role="org_admin"><span>Forbidden content</span></ProtectedRoute>} />
    <Route path="/admin/attendance" element={<span>Attendance home</span>} />
  </Routes><Location /></MemoryRouter>)
  expect(screen.getByTestId('location').textContent).toBe('/admin/attendance')
  expect(screen.queryByText('Forbidden content')).toBeNull()
})

it('sends selected modules when creating an administrator', async () => {
  const submit = vi.fn().mockResolvedValue(undefined)
  render(<AdminFormModal onSubmit={submit} onClose={vi.fn()} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'New Admin' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'new@example.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'TV: screens, schedules and media' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Queues and queue boards' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ admin_modules: ['attendance'] })))
})

it('keeps existing restricted grants when editing and permits removal of all grants', async () => {
  const submit = vi.fn().mockResolvedValue(undefined)
  render(<AdminEditModal initial={{ ...principal(['queues']), is_active: true, deleted_at: null } as StaffUser} onSubmit={submit} onClose={vi.fn()} />)
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Check-in and attendance' }).checked).toBe(false)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Queues and queue boards' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ admin_modules: [] })))
})

it('shows module selection only for administrators in the general users form', async () => {
  const submit = vi.fn().mockResolvedValue(undefined)
  render(<UserFormModal initial={{ ...principal(['tv']), is_active: true, deleted_at: null, organization_name: 'Test' } as never}
    organizations={[]} onSubmit={submit} onClose={vi.fn()} />)
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'TV: screens, schedules and media' }).checked).toBe(true)
  fireEvent.change(screen.getByRole('combobox', { name: 'Role' }), { target: { value: 'operator' } })
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ role: 'operator' })))
  expect(submit.mock.calls[0][0]).not.toHaveProperty('admin_modules')
})

it('filters local and AI assistant actions by actual grants', () => {
  const user = principal(['attendance'])
  expect(allowedAssistantAction(getAssistantActionById('queue.create', '/admin/attendance', 'org_admin'), user)).toBeUndefined()
  expect(allowedAssistantAction(getAssistantAction('create queue', '/admin/attendance', 'org_admin', []), user)).toBeUndefined()
  expect(allowedAssistantAction(getAssistantActionById('attendance.employee.create', '/admin/attendance', 'org_admin'), user)).toBeDefined()
})
