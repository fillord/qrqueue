import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { apiGet, apiPost } from '../../api/client'
import { CopyLink, clock, errorKey, type Pass, type Service } from './common'

type Entry = Pass & { visitor_name: string; visitor_phone: string | null; note: string | null }
type List = { items: Entry[]; queues: Service[]; date: string; slug: string }

export default function AdminBookings() {
  const { t } = useTranslation()
  const [data, set] = useState<List>()
  const [date, day] = useState('')
  const [queue, select] = useState('')
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  const [confirm, ask] = useState('')
  const [version, refresh] = useState(0)
  useEffect(() => {
    const c = new AbortController()
    const params = new URLSearchParams()
    if (date) params.set('date', date)
    if (queue) params.set('queue_id', queue)
    async function load() {
      try {
        const list = await apiGet<List>('/api/admin/bookings?' + params, undefined, c.signal)
        if (!c.signal.aborted) set(list)
      } catch (e) { if (!c.signal.aborted) { set(undefined); fail(errorKey(e)) } }
    }
    void load()
    const timer = setInterval(load, 30000)
    return () => { c.abort(); clearInterval(timer) }
  }, [queue, date, version])
  function reset() { set(undefined); ask(''); fail('') }
  async function act(id: string, action: string) {
    lock(true); fail('')
    try {
      await apiPost('/api/admin/bookings/' + id + '/' + action)
      refresh(v => v + 1)
    } catch (e) { fail(errorKey(e)) } finally { lock(false); ask('') }
  }
  return <div className="admin-page bk bk-admin">
    <div className="bk-line"><h1>{t('booking.title')}</h1>
      {data && <CopyLink url={location.origin + '/book/' + encodeURIComponent(data.slug)}/>}
    </div>
    {error && <p role="alert">{t(error)}</p>}
    {!data ? !error && <div className="spinner"/> : <>
      <div className="bk-filters">
        <label>{t('booking.date')}<input type="date" value={date || data.date} onChange={e => { reset(); day(e.target.value) }}/></label>
        <label>{t('booking.queue')}<select value={queue} onChange={e => { reset(); select(e.target.value) }}>
          <option value="">{t('booking.all')}</option>
          {data.queues.map(q => <option key={q.id} value={q.id}>{q.name}</option>)}
        </select></label>
        <Link to="/admin/queues">{t('booking.settings')} →</Link>
      </div>
      <div className="bk-grid bk-head">{['when','visitor','service','status','actions'].map(k => <span key={k}>{t('booking.'+k)}</span>)}</div>
      {!data.items.length && <p>{t('booking.noRows')}</p>}
      {data.items.map(b => <article className="bk-grid" key={b.id}>
        <div><b>{clock(b.slot_start, b.timezone)} – {clock(b.slot_end, b.timezone)}</b><small>{b.booking_code}</small></div>
        <div><strong>{b.visitor_name}</strong><small>{b.visitor_phone}</small></div>
        <div>{b.queue_name}<small>{b.note}</small></div>
        <div><span className={'bk-status ' + b.status}>{t('booking.'+b.status)}</span></div>
        {b.status === 'confirmed' && <div className="bk-actions">
          {confirm === b.id ? <><strong>{t('booking.sure')}</strong>
            <button disabled={busy} onClick={() => ask('')}>{t('booking.keep')}</button>
            <button disabled={busy} className="bk-danger" onClick={() => act(b.id, 'cancel')}>{t('booking.cancel')}</button>
          </> : <>
            <button className="bk-register" disabled={busy || !b.can_check_in}
              title={b.can_check_in ? undefined : t('booking.check_in_window')} onClick={() => act(b.id, 'check-in')}>{t('booking.register')}</button>
            <button disabled={busy} className="bk-back" onClick={() => ask(b.id)}>{t('booking.cancel')}</button>
          </>}
        </div>}
      </article>)}
    </>}
  </div>
}
