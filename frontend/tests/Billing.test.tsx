import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Billing from '../src/pages/admin/Billing'
import i18n from '../src/app/i18n'
import { apiPost } from '../src/api/client'
import { apiErrorMessage } from '../src/lib/apiError'

const data = {
  plan: 'pro', subscription_status: 'trial', trial_ends_at: '2030-05-15T12:00:00Z',
  usage: { queues: 3, operators: 1, tv_screens: 0 },
  limits: { max_queues: 15, max_operators: 25, max_tv_screens: 5 },
  features: { telegram_digest: true }, digest_enabled: false, digest_chat_id: null, digest_time: '18:00',
}
beforeEach(async () => { await i18n.changeLanguage('ru') })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('shows trial and resource usage on the dashboard without digest controls', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(data)))
  render(<Billing />)
  await screen.findByText('Триал до 15.05')
  screen.getByText('3 / 15')
  expect(screen.queryByRole('switch')).toBeNull()
})

it('locks basic digests and displays expiration', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    ...data, plan: 'basic', subscription_status: 'expired', features: { telegram_digest: false },
  })))
  render(<Billing settings />)
  await screen.findByText('Истекла')
  screen.getByText('Доступно на тарифах Бизнес и Сеть')
  expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true)
})

it('saves the schedule and tests the current chat independently', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ ok: true }))
  vi.stubGlobal('fetch', fetch)
  render(<Billing settings />)
  fireEvent.click(await screen.findByRole('switch'))
  fireEvent.change(screen.getByLabelText('Telegram Chat ID'), { target: { value: '-123' } })
  fireEvent.click(screen.getByText('Сохранить'))
  await screen.findByText('Настройки сохранены')
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    digest_chat_id: '-123', digest_time: '18:00', digest_enabled: true,
  })
  fireEvent.click(screen.getByText('Отправить тестовый отчёт'))
  await waitFor(() => screen.getByText('Тестовый отчёт отправлен'))
  expect(fetch.mock.calls[2][0]).toBe('/api/admin/digest/test')
})

it.each(['ru', 'kk', 'en'])('translates server quota errors in %s', async lang => {
  await i18n.changeLanguage(lang)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    detail: { code: 'plan_limit_reached', resource: 'operators', limit: 25, plan: 'pro' },
  }, { status: 403 })))
  const message = await apiPost('/api/admin/users', {}).catch(err => apiErrorMessage(err, i18n.t))
  expect(message).toContain('25')
  expect(message).not.toContain('plan_limit_reached')
})

it('submits enterprise and subscription changes with an explicit HR override', async () => {
  const { default: Edit } = await import('../src/pages/superadmin/OrganizationEditModal')
  const save = vi.fn().mockResolvedValue(undefined)
  render(<Edit initial={{
    id: 'org', name: 'Atlas', slug: 'atlas', timezone: 'UTC', default_language: 'ru', plan: 'basic',
    subscription_status: 'trial', trial_ends_at: null, is_active: true, deleted_at: null, hr_enabled: false,
    brand_color: null, logo_url: null, one_ticket_per_org: false, video_large_upload_enabled: false,
  }} onClose={() => {}} onSubmit={save} />)
  fireEvent.change(screen.getByLabelText('Тариф'), { target: { value: 'enterprise' } })
  fireEvent.change(screen.getByLabelText('Статус подписки'), { target: { value: 'active' } })
  const hr = screen.getByLabelText(i18n.t('ob.hr')) as HTMLInputElement
  expect(hr.checked).toBe(true)
  fireEvent.click(hr)
  fireEvent.click(screen.getByText(i18n.t('crud.save')))
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    plan: 'enterprise', subscription_status: 'active', hr_enabled: false,
  }))
})
