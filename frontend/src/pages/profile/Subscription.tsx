import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiGet } from '../../api/client'
import { resources, modules, flag, resourceLabel, type Terms } from '../../api/control'
import '../control.css'

export default function Subscription() {
  const { t, i18n } = useTranslation()
  const [data, setData] = useState<Terms & { days_remaining: number | null }>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    apiGet<NonNullable<typeof data>>('/api/admin/subscription', undefined, ctrl.signal)
      .then(setData).catch(() => { if (!ctrl.signal.aborted) fail(true) })
    return () => ctrl.abort()
  }, [])
  if (!data) return failed ? <p role="alert">{t('control.error')}</p> : null
  const urgent = data.subscription_status === 'expired' || (data.subscription_ends_at !== null &&
    (Date.parse(data.subscription_ends_at) - Date.now() < 7 * 86400000 || (data.days_remaining !== null && data.days_remaining < 7)))
  return <section className="cp-card cp-profile">
    <div className="cp-line"><h2>{t('control.profile')}</h2>
      {data.has_custom_overrides && <span className="cp-tag">{t('control.terms')}</span>}
    </div>
    <div className="cp-line"><strong>{t('admin.saOrganizations.plan.' + (data.plan === 'trial' ? 'pro' : data.plan))}</strong>
      <b className={urgent ? 'cp-red' : 'cp-green'}>{t('billing.' + data.subscription_status)} · {data.subscription_ends_at
        ? new Date(data.subscription_ends_at).toLocaleDateString(i18n.language) : t('control.forever')}</b></div>
    {urgent && <div role="alert" className="cp-alert">{t(data.subscription_status === 'expired' ? 'billing.subscription_expired' : 'control.soon')}</div>}
    <div className="cp-meters">{resources.map(key => {
      const max = data.limits[`max_${key}`], used = data.usage[key]
      return <div key={key}><div className="cp-line">{t(resourceLabel(key))}<b>{used} / {max ?? '∞'}</b></div>
        <progress aria-label={t(resourceLabel(key))} max={max || 1} value={max === null ? 0 : max === 0 ? 1 : used} /></div>
    })}</div>
    <div className="cp-actions">{modules.filter(k => data.features[flag(k)]).map(k => <span key={k} className="cp-tag">{t(k === 'online_booking' ? 'booking.title' : 'control.' + k)}</span>)}
      {data.hr_enabled && <span className="cp-tag">{t('control.hr')}</span>}</div>
  </section>
}
