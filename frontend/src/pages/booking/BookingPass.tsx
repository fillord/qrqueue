import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiGet, apiPost } from '../../api/client'
import { clock, CopyLink, errorKey, Shell, type Pass } from './common'

export default function BookingPass() {
  const { bookingId } = useParams()
  const { hash, search } = useLocation()
  const token = new URLSearchParams(hash.slice(1) || search).get('token') ?? ''
  const url = '/api/public/bookings/' + bookingId
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [pass, set] = useState<Pass>()
  const [error, fail] = useState('')
  const [confirm, ask] = useState(false)
  const [busy, lock] = useState(false)
  useEffect(() => {
    set(undefined); fail(''); ask(false)
    const c = new AbortController()
    apiGet<Pass>(url, { 'X-Booking-Token': token }, c.signal)
      .then(data => { if (!c.signal.aborted) set(data) })
      .catch(e => { if (!c.signal.aborted) fail(errorKey(e)) })
    return () => c.abort()
  }, [url, token])
  useEffect(() => {
    if (pass?.status !== 'confirmed' || busy) return
    const c = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const data = await apiGet<Pass>(url, { 'X-Booking-Token': token }, c.signal)
        if (!c.signal.aborted) { set(data); fail(previous => previous === 'booking.error' ? '' : previous) }
      } catch (e) {
        if (c.signal.aborted) return
        fail(errorKey(e))
        if (errorKey(e) === 'booking.error') timer = setTimeout(refresh, 15000)
        else set(undefined)
      }
    }
    const untilOpen = Date.parse(pass.slot_start) - Date.now() - 30 * 60000
    timer = setTimeout(refresh, untilOpen > 0 ? Math.min(15000, untilOpen + 100) : 15000)
    return () => { clearTimeout(timer); c.abort() }
  }, [url, token, busy, pass])
  async function act(action: 'cancel'|'check-in') {
    lock(true); fail('')
    try {
      const result = await apiPost<Pass>(url + '/' + action, undefined, { 'X-Booking-Token': token })
      set(result)
      if (result.ticket_id && result.can_open_ticket === false) fail('booking.device')
      else if (result.ticket_id) navigate('/t/' + result.ticket_id)
    } catch (e) { fail(errorKey(e)) } finally { lock(false); ask(false) }
  }
  return <Shell brand={pass}><section className="bk-card bk-pass">
    {error && <p role="alert">{t(error)}</p>}
    {!pass ? !error && <div className="spinner"/> : <>
      <div className={'bk-status ' + pass.status}>{t('booking.' + pass.status)}</div>
      <p>{t('booking.code')}</p><h1>{pass.booking_code}</h1>
      <h2>{pass.queue_name}</h2>
      <div className="bk-date">{new Date(pass.slot_start).toLocaleDateString(i18n.language,
        { timeZone:pass.timezone, day:'numeric', month:'long', year:'numeric' })}<br/>
        <b>{clock(pass.slot_start, pass.timezone)} – {clock(pass.slot_end, pass.timezone)}</b>
        <small>{pass.timezone}</small>
      </div>
      {pass.status === 'confirmed' && (confirm ? <>
        <b>{t('booking.sure')}</b>
        <button disabled={busy} onClick={() => ask(false)}>{t('booking.keep')}</button>
        <button className="bk-danger" disabled={busy} onClick={() => act('cancel')}>{t('booking.cancel')}</button>
      </> : <>
        <button className="bk-main" disabled={busy || !pass.can_check_in} onClick={() => act('check-in')}>{t('booking.check')}</button>
        {!pass.can_check_in && <p>{t(pass.check_in_available === false ? 'booking.queue_unavailable' : 'booking.check_in_window')}</p>}
        <button className="bk-back" disabled={busy} onClick={() => ask(true)}>{t('booking.cancel')}</button>
        <footer><p>{t('booking.saveLink')}</p><CopyLink pass url={window.location.href}/></footer>
      </>)}
      {pass.status === 'checked_in' && pass.ticket_id && <button className="bk-main" disabled={busy}
        onClick={() => act('check-in')}>{t('booking.open')}</button>}
    </>}
  </section></Shell>
}
