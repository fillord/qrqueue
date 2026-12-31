import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { BellIcon } from '@phosphor-icons/react/dist/icons/Bell'
import { useTranslation } from 'react-i18next'
import { apiGet, apiPost } from '../../api/client'
import type { Notice } from '../../api/control'
import '../control.css'

const url = '/api/admin/announcements'
type Message = Notice & { is_read: boolean }

export default function Inbox() {
  const { t } = useTranslation()
  const [items, setItems] = useState<Message[]>([])
  const [open, toggle] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    const refresh = () => apiGet<Message[]>(url, undefined, ctrl.signal)
      .then(list => { setItems(list); fail(false) }).catch(() => fail(true))
    void refresh()
    const timer = setInterval(refresh, 60000)
    return () => { clearInterval(timer); ctrl.abort() }
  }, [])
  async function read(id: string) {
    try {
      await apiPost(url + '/' + id + '/read')
      setItems(old => old.map(n => n.id === id ? { ...n, is_read: true } : n))
      fail(false)
    } catch { fail(true) }
  }
  const unread = items.filter(n => !n.is_read)
  const banner = unread.find(n => n.severity === 'critical') ?? unread.find(n => n.severity === 'warning')
  const slot = document.getElementById('admin-notices')
  const bell = <div className="cp-bell" onKeyDown={e => { if (e.key === 'Escape') toggle(false) }}>
    <button aria-label={t('control.news')} aria-expanded={open} onClick={() => toggle(!open)}>
      <BellIcon size={22} />{unread.length > 0 && <b>{unread.length}</b>}
    </button>
    {open && <section className="cp-card cp-pop">
      <div className="cp-line"><h2>{t('control.news')}</h2><button onClick={() => toggle(false)}>×</button></div>
      {error ? <span role="alert">{t('control.error')}</span> : !items.length && t('control.empty')}
      {items.map(n => <article key={n.id}><small>{t('control.' + n.severity)}</small>
        <h3>{n.title}</h3><p>{n.body}</p>
        {!n.is_read && <button onClick={() => read(n.id)}>{t('control.read')}</button>}</article>)}
    </section>}
  </div>
  return <>{slot ? createPortal(bell, slot) : bell}
    {error && !open && <p role="alert">{t('control.error')}</p>}
    {banner && <aside role="alert" className="cp-alert cp-line" data-level={banner.severity}>
      <div><b>{banner.title}</b><p>{banner.body}</p></div>
      <button aria-label={t('control.read')} onClick={() => read(banner.id)}>×</button>
    </aside>}
  </>
}
