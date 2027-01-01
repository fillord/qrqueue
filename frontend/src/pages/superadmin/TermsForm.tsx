import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { flag, modules, resourceLabel, resources, type Control } from '../../api/control'
import '../control.css'

function localTime(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export default function TermsForm({ org, save }: { org: Control; save: (data: Partial<Control>) => Promise<void> }) {
  const { t } = useTranslation()
  const [plan, setPlan] = useState(org.plan)
  const [status, setStatus] = useState(org.subscription_status)
  const initialEnd = org.subscription_ends_at ? localTime(new Date(org.subscription_ends_at)) : ''
  const [end, setEnd] = useState(initialEnd)
  const [limits, setLimits] = useState(org.limit_overrides ?? {})
  const [features, setFeatures] = useState(org.feature_overrides ?? {})
  const [hr, setHR] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const base = org.plans[plan]
  const hrEnabled = hr ?? (plan === 'enterprise' && org.plan !== plan ? true : org.hr_enabled)

  function extend(days: number) {
    const d = end && new Date(end) > new Date() ? new Date(end) : new Date()
    if (days === 365) d.setFullYear(d.getFullYear() + 1)
    else d.setDate(d.getDate() + days)
    setEnd(localTime(d))
    if (status === 'expired') setStatus('active')
  }
  return <form className="cp-grid" onSubmit={async e => {
    e.preventDefault()
    setBusy(true)
    try {
      await save({ plan, subscription_status: status, hr_enabled: hrEnabled,
        subscription_ends_at: end === initialEnd ? org.subscription_ends_at : end ? new Date(end).toISOString() : null,
        limit_overrides: Object.values(limits).some(v => v != null) ? limits : null,
        feature_overrides: Object.values(features).some(v => v != null) ? features : null })
    } finally { setBusy(false) }
  }}>
    <section className="cp-card">
      <h2>{t('billing.title')}</h2>
      <div className="cp-fields">
        <label>{t('admin.saOrganizations.columns.plan')}<select value={plan} onChange={e => setPlan(e.target.value as typeof plan)}>
          {(org.plan === 'trial' ? ['trial','basic','pro','enterprise'] : ['basic','pro','enterprise']).map(k =>
            <option value={k} key={k}>{t('admin.saOrganizations.plan.' + (k === 'trial' ? 'pro' : k))}{k === 'trial' && ' · ' + t('billing.trial')}</option>)}
        </select></label>
        <label>{t('billing.status')}<select value={status} onChange={e => setStatus(e.target.value as typeof status)}>
          {['active','trial','expired'].map(k => <option key={k} value={k}>{t('billing.'+k)}</option>)}
        </select></label>
      </div>
      <div className="cp-actions">
        <input aria-label={t('control.date')} title={t('control.date')} type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} />
        {[7,30,365].map(n => <button key={n} type="button" onClick={() => extend(n)}>{t(n === 365 ? 'control.year' : 'control.days', { n })}</button>)}
        <button type="button" onClick={() => { setEnd(''); setStatus('active') }}>{t('control.forever')}</button>
      </div>
      {resources.map(k => {
        const key = `max_${k}` as const
        const value = limits[key]
        const max = value ?? base[key]
        const mode = value == null ? 'base' : value === -1 ? 'unlimited' : 'custom'
        return <div className="cp-limit" key={k}>
          <span>{t(resourceLabel(k))}</span>
          <b className={max != null && max >= 0 && org.usage[k] > max ? 'cp-red' : ''}>{org.usage[k]} / {max == null || max === -1 ? '∞' : max}</b>
          <select aria-label={t(resourceLabel(k))} value={mode} onChange={e => setLimits({ ...limits,
            [key]: e.target.value === 'base' ? null : e.target.value === 'unlimited' ? -1 : base[key] ?? org.usage[k] })}>
            {['base','custom','unlimited'].map(m => <option key={m} value={m}>{t('control.' + m)}</option>)}
          </select>
          {mode === 'custom' && <input aria-label={t('control.custom') + ' · ' + t(resourceLabel(k))} type="number" min="0" required
            value={value ?? 0} onChange={e => setLimits({ ...limits, [key]: Number(e.target.value) })} />}
        </div>
      })}
    </section>
    <section className="cp-card">
      <h2>{t('control.modules')}</h2>
      {modules.map(k => <div className="cp-line cp-module" key={k}>
        <span>{t('control.' + k)}</span>
        <button className="cp-base" type="button" title={t('control.base')} disabled={features[k] == null} onClick={() => setFeatures({ ...features, [k]: null })}>
          {features[k] == null ? t('control.base') : t('control.override') + ' ↺'}
        </button>
        <input type="checkbox" role="switch" aria-label={t('control.' + k)} checked={features[k] ?? base[flag(k)] ?? false}
          onChange={e => setFeatures({ ...features, [k]: e.target.checked })} />
      </div>)}
      <div className="cp-line cp-module"><b>{t('control.hr')}</b>
        <input type="checkbox" role="switch" aria-label={t('control.hr')} checked={hrEnabled} onChange={e => setHR(e.target.checked)} />
      </div>
      <div className="cp-line"><small>{t('control.stats')}</small><b>{org.hr.departments} · {org.hr.employees} · {org.hr.kiosks}</b></div>
      <button className="cp-primary" disabled={busy}>{t('billing.save')}</button>
    </section>
  </form>
}
