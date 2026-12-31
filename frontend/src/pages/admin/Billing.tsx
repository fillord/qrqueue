import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiGet, apiPost, apiPut } from '../../api/client'
import type { Organization } from '../../api/types'
import { apiErrorMessage } from '../../lib/apiError'
import './billing.css'

const resources = ['queues', 'cabinets', 'operators', 'tv_screens'] as const
type Resource = typeof resources[number]
interface Usage {
  plan: Organization['plan']
  subscription_status: NonNullable<Organization['subscription_status']>
  trial_ends_at: string | null
  usage: Record<Resource, number>
  limits: Record<`max_${Resource}`, number | null>
  features: { telegram_digest: boolean }
  digest_enabled: boolean
  digest_chat_id: string | null
  digest_time: string
}

function Digest({ data }: { data: Usage }) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(data.digest_enabled)
  const [chat, setChat] = useState(data.digest_chat_id ?? '')
  const [time, setTime] = useState(data.digest_time)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>()
  const locked = !data.features.telegram_digest
  const expired = data.subscription_status === 'expired'

  async function submit(test: boolean) {
    const id = chat.trim()
    if ((id || enabled || test) && !/^-?[1-9][0-9]{0,18}$/.test(id)) {
      setFeedback({ message: t('billing.digest_chat_required'), error: true })
      return
    }
    setBusy(true)
    setFeedback(undefined)
    try {
      const body = { digest_enabled: enabled, digest_chat_id: id || null, digest_time: time }
      if (test) await apiPost('/api/admin/digest/test', body)
      else await apiPut('/api/admin/digest', body)
      setFeedback({ message: t(test ? 'billing.sent' : 'billing.saved'), error: false })
    } catch (err) {
      setFeedback({ message: apiErrorMessage(err, t), error: true })
    } finally { setBusy(false) }
  }

  return <form className="ob-bill-card" onChange={() => setFeedback(undefined)}
    onSubmit={e => { e.preventDefault(); void submit(false) }}>
    <div className="ob-bill-row">
      <h2>{t('billing.digest')}</h2>
      <button type="button" aria-label={t('billing.digest')} role="switch" aria-checked={enabled}
        disabled={busy || locked || (expired && !enabled)} className="ob-bill-switch"
        onClick={() => { setEnabled(!enabled); setFeedback(undefined) }} />
    </div>
    {locked ? <span>{t('billing.locked')}</span> : <>
      <div className="ob-bill-fields">
        <label>{t('billing.chat')}<input value={chat} disabled={busy} maxLength={20}
          placeholder="-1001234567890" onChange={e => setChat(e.target.value)} /></label>
        <label>{t('billing.time')}<input type="time" required value={time}
          disabled={busy} onChange={e => setTime(e.target.value)} /></label>
      </div>
      <div className="ob-bill-actions">
        <button disabled={busy || (expired && enabled)} type="submit">{t('billing.save')}</button>
        <button type="button" disabled={busy || expired || !time} onClick={() => void submit(true)}>{t('billing.test')}</button>
      </div>
      {feedback && <span role={feedback.error ? 'alert' : 'status'}>{feedback.message}</span>}
    </>}
  </form>
}

export default function Billing({ settings = false }: { settings?: boolean }) {
  const { t } = useTranslation()
  const [data, setData] = useState<Usage>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    apiGet<Usage>('/api/admin/usage', undefined, controller.signal)
      .then(setData).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [retry])
  if (failed) return <button onClick={() => setRetry(n => n + 1)}>{t('billing.title')} · {t('billing.retry')}</button>
  if (!data) return null
  const status = data.subscription_status
  const date = data.trial_ends_at && new Date(data.trial_ends_at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  return <div className={settings ? 'ob-billing ob-billing--settings' : 'ob-billing'}>
    <section className="ob-bill-card">
      <div className="ob-bill-row">
        <h2>{t('billing.title')}</h2>
        <span data-status={status}>{status === 'trial' && date ? t('billing.until', { date }) : t('billing.' + status)}</span>
      </div>
      <strong>{t('admin.saOrganizations.plan.' + (data.plan === 'trial' ? 'pro' : data.plan))}</strong>
      <div className="ob-bill-meters">{resources.map(key => {
        const limit = data.limits[`max_${key}`]
        const count = data.usage[key]
        return <div key={key}>{t(key === 'cabinets' ? 'control.cabinets' : 'billing.' + key)}
          <b>{count} / {limit ?? '∞'}</b>
          {limit !== null && <progress aria-label={t(key === 'cabinets' ? 'control.cabinets' : 'billing.' + key)} max={limit || 1} value={limit === 0 ? 1 : Math.min(count, limit)} />}
        </div>
      })}</div>
    </section>
    {settings && <Digest data={data} />}
  </div>
}
