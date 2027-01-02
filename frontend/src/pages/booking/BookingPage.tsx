import { waitMessage } from '../../lib/waitMessage'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiGet, apiPost, ApiError } from '../../api/client'
import { Shell, clock, errorKey, type Brand, type Service, type Slot } from './common'

type Option = Service & { horizon: number; minutes: number }
type Catalog = Brand & { today: string; queues: Option[] }

export default function BookingPage() {
  const { orgSlug } = useParams()
  const url = '/api/public/orgs/' + encodeURIComponent(orgSlug ?? '') + '/booking'
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [org, setOrg] = useState<Catalog>()
  const [queue, select] = useState<Option>()
  const [date, setDate] = useState('')
  const [slots, setSlots] = useState<Slot[]>()
  const [chosen, choose] = useState<Slot>()
  const [error, fail] = useState('')
  const [consent, setConsent] = useState(false)
  const [seconds, setSeconds] = useState(60)
  const [busy, setBusy] = useState(false)
  const [refresh, reload] = useState(0)
  const step = chosen ? 3 : queue ? 2 : 1
  useEffect(() => {
    const c = new AbortController()
    setConsent(false); setOrg(undefined); select(undefined); choose(undefined); fail('')
    apiGet<Catalog>(url, undefined, c.signal).then(data => { setOrg(data); setDate(data.today) })
      .catch(e => { if (!c.signal.aborted) fail(errorKey(e)) })
    return () => c.abort()
  }, [url])
  useEffect(() => {
    setSlots(undefined)
    if (!queue) return
    const c = new AbortController()
    apiGet<Slot[]>(url + '/slots?queue_id=' + queue.id + '&date=' + date, undefined, c.signal)
      .then(data => { if (!c.signal.aborted) setSlots(data) })
      .catch(e => { if (!c.signal.aborted) fail(errorKey(e)) })
    return () => c.abort()
  }, [url, queue, date, refresh])
  const dateAt = (i: number) => new Date(Date.parse(org!.today) + i * 86400000).toISOString().slice(0, 10)
  const offset = org ? Math.floor((Date.parse(date) - Date.parse(org.today)) / 86400000 / 5) * 5 : 0
  function changeDate(day: string) {
    if (day && day !== date) { fail(''); setSlots(undefined); setDate(day) }
  }
  const dayLabel = (day: string) => new Date(day).toLocaleDateString(i18n.language,
    { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'short' })
  return <Shell brand={org}>
    <section className="bk-card">
      <div className="bk-line"><strong>{t('booking.title')}</strong><small>{t('booking.step', { n: step })}</small></div>
      <div className="bk-steps">{[1,2,3].map(n => <i key={n} data-on={step >= n}/>)}</div>
      {error && <p role="alert">{error === 'rate_limited' ? waitMessage(i18n.language, seconds) : t(error)}</p>}
      {!org ? !error && <div className="spinner"/> : <>
        {queue && <button disabled={busy} className="bk-back" onClick={() => {
          fail(''); if (chosen) choose(undefined); else select(undefined)
        }}>← {chosen ? dayLabel(date) + ' · ' + clock(chosen.slot_start, org.timezone) : t('booking.back')}</button>}
        <h1>{queue?.name ?? t('booking.choose')}</h1>
        {!queue ? <>
          {!org.queues.length && <p>{t('booking.none')}</p>}
          {org.queues.map(q => <button key={q.id} className="bk-service" onClick={() => select(q)}>
            <b>{q.name}</b><small>{q.minutes} {t('booking.minutes')}</small><span>→</span>
          </button>)}
        </> : !chosen ? <>
          {queue.horizon > 5 && <label className="bk-calendar">{t('booking.date')}
            <input type="date" value={date} min={org.today} max={dateAt(queue.horizon - 1)}
              onChange={e => { if (e.target.validity.valid) changeDate(e.target.value) }}/>
          </label>}
          <div className="bk-days" aria-label={t('booking.date')}>
            {Array.from({length:Math.min(5,queue.horizon - offset)}, (_, i) => {
              const day = dateAt(offset + i)
              return <button key={day} aria-label={dayLabel(day)} aria-pressed={date === day} onClick={() => changeDate(day)}><small>{new Date(day).toLocaleDateString(i18n.language, { weekday:'short', timeZone:'UTC' })}</small>
                {day.slice(8)}.{day.slice(5,7)}</button>
            })}
          </div>
          <div className="bk-line"><b>{t('booking.time')}</b><small>{queue.minutes} {t('booking.minutes')}</small></div>
          <p>{t('booking.local')} · {org.timezone}</p>
          {!slots ? !error && <div className="spinner"/> : !slots.length ? <p>{t('booking.empty')}</p> :
            <div className="bk-slots">{slots.map(s => <button key={s.slot_start} onClick={() => {
              fail(''); setConsent(false); choose(s)
            }}>{clock(s.slot_start, org.timezone)}</button>)}</div>}
        </> : <form onSubmit={async e => {
          e.preventDefault()
          if (!consent || busy) return
          const fields = new FormData(e.currentTarget)
          setBusy(true); fail('')
          try {
            const result = await apiPost<{ management_url: string }>(url, {
              consent_accepted: consent, queue_id: queue.id, slot_start: chosen.slot_start, visitor_name: fields.get('name'),
              visitor_phone: fields.get('phone') || null, note: fields.get('note') || null,
            })
            navigate(result.management_url, { replace:true })
          } catch (err) {
            if (err instanceof ApiError && err.status === 429) {
              setSeconds(err.retryAfter ?? 60)
              fail('rate_limited')
            } else fail(errorKey(err))
            if (err instanceof ApiError && err.status === 409) { choose(undefined); reload(n => n+1) }
          } finally { setBusy(false) }
        }}>
          <label>{t('booking.name')}<input name="name" autoComplete="name" maxLength={120} required pattern=".*\S.*"/></label>
          <label>{t('booking.phone')}<input type="tel" name="phone" autoComplete="tel" maxLength={32}/></label>
          <label>{t('booking.note')}<textarea name="note" rows={3} maxLength={240}/></label>
          <label className="bk-consent">
            <input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/>
            <span>{t('legal.consent')} <a href="/privacy" target="_blank" rel="noopener noreferrer">{t('legal.privacy')}</a></span>
          </label>
          <button className="bk-main" disabled={busy || !consent}>{t('booking.submit')}</button>
        </form>}
      </>}
    </section>
  </Shell>
}
