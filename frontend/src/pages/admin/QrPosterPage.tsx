import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiError, apiGet } from '../../api/client'
import type { Branding } from '../../api/types'
import { brandStyle } from '../../app/branding'
import LoadError from '../../components/LoadError'
import QueueMark from '../../components/QueueMark'
import VectorQr from '../../components/VectorQr'
import './poster.css'

type Target = { name: string; token: string }
type Poster = Target & Branding & { queues: (Target & { id: string })[] }
const paths = [
  'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  'M3 6l2 2 4-5M12 6h9M3 16l2 2 4-5M12 16h9',
  'M8 2h8q3 0 3 3v14q0 3-3 3H8q-3 0-3-3V5q0-3 3-3 M11 18h2 M10 5h4',
]

function Builder({ config }: { config: Poster }) {
  const { t, i18n } = useTranslation()
  const [size, setSize] = useState<'A4' | 'A5'>('A4')
  const [queue, setQueue] = useState('')
  const [language, setLanguage] = useState('both')
  const target = config.queues.find(q => q.id === queue)
  const url = new URL('/q', window.location.origin)
  url.searchParams.set('t', (target ?? config).token)
  url.searchParams.set('mode', 'hall')
  const languages = language === 'both' ? ['kk', 'ru'] : [language]
  const lines = (key: string) => languages.map(lang =>
    <span key={lang} lang={lang}>{i18n.getFixedT(lang)('poster.' + key)}</span>)
  return <div className="poster-builder">
    <div className="poster-settings">
      <fieldset>
        <legend>{t('poster.size')}</legend>
        {(['A4','A5'] as const).map(format => <button type="button" key={format}
          aria-pressed={size === format} onClick={() => setSize(format)}>
          {format}<small>{format === 'A4' ? '210 × 297' : '148 × 210'} mm</small>
        </button>)}
      </fieldset>
      <label>{t('poster.target')}
        <select value={queue} onChange={e => setQueue(e.target.value)}>
          <option value="">{t('poster.all')}</option>
          {config.queues.map(q => <option key={q.id} value={q.id}>{q.name}</option>)}
        </select>
      </label>
      <label>{t('poster.language')}
        <select value={language} onChange={e => setLanguage(e.target.value)}>
          <option value="both">ҚАЗ + РУС</option>
          <option value="kk">ҚАЗ</option><option value="ru">РУС</option><option value="en">ENG</option>
        </select>
      </label>
      <button className="poster-print" type="button" onClick={() => window.print()}>{t('poster.print')}</button>
      <small>{t('poster.hint')}</small>
    </div>
    <section className="poster-preview" aria-label={t('poster.preview')}>
      <div className="poster-paper" data-size={size} style={brandStyle(config)}>
        <style>{`@page { size: ${size} portrait; margin: 0; }`}</style>
        <article className="poster-sheet">
          <div className="poster-brand"><QueueMark logo={config.logo_url}/><strong>{config.name}</strong></div>
          <div className="poster-head">{lines('heading')}</div>
          {target && <div className="poster-service">{target.name}</div>}
          <div className="poster-code"><VectorQr url={url.href}/></div>
          <ol>
            {['camera', target ? 'confirm' : 'choose', 'track'].map((step, index) =>
              <li key={step}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={paths[index]}/>
                </svg>
                <b>{index + 1}</b><div>{lines(step)}</div>
              </li>)}
          </ol>
          <div className="poster-by"><QueueMark/>OmniBook Queue</div>
        </article>
      </div>
    </section>
  </div>
}

export default function QrPosterPage() {
  const { t } = useTranslation()
  const [config, setConfig] = useState<Poster>()
  const [error, setError] = useState<'locked' | 'failed'>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setError(undefined)
    apiGet<Poster>('/api/admin/organization/qr-poster', undefined, controller.signal)
      .then(setConfig).catch(e => {
        if (!controller.signal.aborted) setError(e instanceof ApiError && e.status === 403 ? 'locked' : 'failed')
      })
    return () => controller.abort()
  }, [retry])
  return <div className="admin-page poster-page">
    <Link to="/admin/organization">← {t('admin.organization.title')}</Link>
    <h1>{t('poster.title')}</h1>
    {error === 'failed' ? <LoadError retry={() => setRetry(n => n + 1)} />
      : error === 'locked' ? <p className="poster-settings">{t('poster.locked')}</p>
      : !config ? <div className="spinner" />
      : !config.queues.length ? <p className="poster-settings">{t('poster.empty')}</p>
      : <Builder config={config}/>}
  </div>
}
