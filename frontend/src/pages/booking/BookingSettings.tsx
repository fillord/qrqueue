import './booking.css'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiGet, apiPatch } from '../../api/client'
import { errorKey, type Service } from './common'

type Options = Service & { booking_enabled: boolean; booking_slot_minutes: number; booking_max_per_slot: number; booking_horizon_days: number }
const url = '/api/admin/bookings/settings'

export default function BookingSettings() {
  const { t } = useTranslation()
  const [queues, set] = useState<Options[]>([])
  const [selected, select] = useState('')
  const [message, show] = useState('')
  const [busy, lock] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    apiGet<Options[]>(url, undefined, c.signal).then(rows => set(rows))
      .catch(e => { if (!c.signal.aborted) show(errorKey(e)) })
    return () => c.abort()
  }, [])
  const q = queues.find(row => row.id === selected) ?? queues[0]
  return <details className="bk bk-config">
    <summary>{t('booking.title')}</summary>
    {q && <form key={q.id} onChange={() => show('')} onSubmit={async e => {
      e.preventDefault()
      const fields = new FormData(e.currentTarget)
      const options = { booking_enabled: fields.has('enabled'), booking_slot_minutes: Number(fields.get('duration')),
        booking_max_per_slot: Number(fields.get('capacity')), booking_horizon_days: Number(fields.get('horizon')) }
      lock(true)
      try {
        await apiPatch(url + '/' + q.id, options)
        set(queues.map(row => row.id === q.id ? { ...row, ...options } : row))
        show('booking.saved')
      } catch (e) { show(errorKey(e)) } finally { lock(false) }
    }}>
      <p>{t('booking.schedule')}</p>
      <fieldset disabled={busy}>
        <label>{t('booking.queue')}<select value={q.id} onChange={e => select(e.target.value)}>
          {queues.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <label>{t('booking.duration')}<select name="duration" defaultValue={q.booking_slot_minutes}>
          {[10,15,20,30,60].map(n => <option value={n} key={n}>{n} {t('booking.minutes')}</option>)}
        </select></label>
        <label>{t('booking.capacity')}<input required type="number" name="capacity" min={1} max={100} defaultValue={q.booking_max_per_slot}/></label>
        <label>{t('booking.horizon')}<input required type="number" name="horizon" min={1} max={365} defaultValue={q.booking_horizon_days}/></label>
      </fieldset>
      <div className="bk-line"><label><input disabled={busy} type="checkbox" name="enabled" defaultChecked={q.booking_enabled}/> {t('booking.enabled')}</label>
        <button disabled={busy} className="bk-main">{t('booking.save')}</button></div>
    </form>}
    {message && <p role="status">{t(message)}</p>}
  </details>
}
