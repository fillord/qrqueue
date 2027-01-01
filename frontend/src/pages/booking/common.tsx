import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../../api/client'
import type { Branding } from '../../api/types'
import { brandStyle } from '../../app/branding'
import QueueMark from '../../components/QueueMark'
import LanguageSwitcher from '../../components/LanguageSwitcher'
import './booking.css'

export type Service = { id: string; name: string }
export type Slot = { slot_start: string; slot_end: string }
export type Brand = Branding & { organization_name: string; timezone: string }
export type Pass = Slot & Brand & {
  id: string; queue_name: string; booking_code: string; can_check_in: boolean; check_in_available?: boolean
  ticket_id: string | null; status: 'confirmed' | 'checked_in' | 'cancelled' | 'expired'
  can_open_ticket?: boolean
}
export const clock = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone })

export function errorKey(e: unknown) {
  if (e instanceof ApiError) {
    if (e.code === 'subscription_expired') return 'billing.subscription_expired'
    if (e.status === 403) return 'booking.locked'
    if (['booking_not_found','booking_inactive','check_in_window','slot_unavailable','already_in_queue'].includes(e.code))
      return 'booking.' + e.code
    if (e.status === 422 || e.code === 'queue_unavailable') return 'booking.queue_unavailable'
  }
  return 'booking.error'
}

export function Shell({ brand, children }: { brand?: Brand; children: ReactNode }) {
  return <main className="bk bk-public" style={brandStyle(brand)}>
    <header><QueueMark logo={brand?.logo_url}/><strong>{brand?.organization_name ?? 'OmniBook'}</strong><LanguageSwitcher/></header>
    {children}
  </main>
}

export function CopyLink({ url, pass = false }: { url: string; pass?: boolean }) {
  const { t } = useTranslation()
  const [state, set] = useState('')
  return <div className="bk-copy">
    <button type="button" className={pass ? 'bk-soft' : 'bk-main'} onClick={async () => {
      try { await navigator.clipboard.writeText(url); set('ok'); setTimeout(() => set(''), 2500) }
      catch { set('manual') }
    }}>{t(state === 'ok' ? 'booking.copied' : pass ? 'booking.copyPass' : 'booking.copy')}</button>
    {state === 'manual' && <input readOnly onFocus={e => e.target.select()} value={url}/>}
  </div>
}
