import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { apiGet, apiPatch, apiPost } from '../../api/client'
import { getOrganizations } from '../../api/superadmin'
import type { Organization } from '../../api/types'
import type { Notice } from '../../api/control'
import '../control.css'

type Publication = Notice & {
  target_organization_name: string | null
  is_active: boolean
  read_count: number
  telegram_sent_count: number
}
const url = '/api/sa/announcements'
export default function AnnouncementsPage() {
  const { t, i18n } = useTranslation()
  const [params] = useSearchParams()
  const [target, setTarget] = useState(params.get('org') || '')
  const [orgs, setOrgs] = useState<Organization[]>([])
  const [list, setList] = useState<Publication[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const failed = () => setMessage('error')
  const refresh = () => apiGet<Publication[]>(url).then(setList).catch(failed)
  useEffect(() => {
    getOrganizations().then(setOrgs).catch(failed)
    void refresh()
    const timer = setInterval(refresh, 30000)
    return () => clearInterval(timer)
  }, [])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const end = data.get('expires_at')
    setMessage('')
    setBusy(true)
    try {
      await apiPost(url, { title: data.get('title'), body: data.get('body'), severity: data.get('severity'),
        target_organization_id: target || null, send_telegram: data.has('telegram'),
        expires_at: end ? new Date(String(end)).toISOString() : null })
      form.reset()
      // Native reset also resets the controlled recipient to its first option.
      const recipient = form.elements.namedItem('recipient')
      if (recipient instanceof HTMLSelectElement) recipient.value = target
      setMessage('sent')
      await refresh()
    } catch { failed() } finally { setBusy(false) }
  }
  return <div className="cp-stack">
    <h1>{t('control.news')}</h1>
    <div className="cp-grid">
      <form className="cp-card" onSubmit={submit} onChange={() => setMessage('')}>
        <h2>{t('control.compose')}</h2>
        <label>{t('control.recipient')}<select name="recipient" value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">{t('control.all')}</option>
          {orgs.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <label>{t('control.title')}<input required name="title" maxLength={160} /></label>
        <label>{t('control.body')}<textarea required name="body" rows={6} maxLength={3000} /></label>
        <div className="cp-fields">
          <label>{t('control.severity')}<select name="severity">{['info','warning','critical'].map(k =>
            <option key={k} value={k}>{t('control.' + k)}</option>)}</select></label>
          <label>{t('control.expires')}<input type="datetime-local" name="expires_at" /></label>
        </div>
        <label className="cp-check"><input type="checkbox" name="telegram" />{t('control.telegram')}</label>
        <button className="cp-primary" disabled={busy || (!!target && !orgs.some(o => o.id === target))}>{t('control.publish')}</button>
        {message && <span role="status">{t('control.' + message)}</span>}
      </form>
      <section className="cp-card"><div className="cp-line"><h2>{t('control.history')}</h2><b>{list.length}</b></div>
        {!list.length && t('control.empty')}
        {list.map(n => {
          const expired = n.expires_at && Date.parse(n.expires_at) <= Date.now()
          return <article key={n.id}>
            <div className="cp-line"><span className="cp-tag" data-level={n.severity}>{t('control.' + n.severity)}</span>
              <small>{new Date(n.created_at).toLocaleDateString(i18n.language)} · {n.target_organization_name ?? t('control.all')}</small></div>
            <h3>{n.title}</h3><p>{n.body}</p>
            <div className="cp-line"><small>{t('control.reads')} {n.read_count} · Telegram {n.telegram_sent_count}</small>
              {expired || !n.is_active ? t(expired ? 'control.expired' : 'control.off') :
                <button onClick={() => apiPatch(url + '/' + n.id, { is_active: false }).then(refresh).catch(failed)}>{t('control.revoke')}</button>}
            </div>
          </article>
        })}
      </section>
    </div>
  </div>
}
