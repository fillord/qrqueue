import ConnectionNotice from '../../components/ConnectionNotice'
import QRCode from 'qrcode'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { getTvQrBatch } from '../../api/tv'
import type { QrBatch, TvActiveCall, TvQueueState, TvRecentCall, TvState } from '../../api/types'
import { useLiveQr } from '../../hooks/useLiveQr'
import { speakTvAnnouncement, useTvAnnouncer } from '../../hooks/useTvAnnouncer'
import { studioMode, studioModes, saveStudioMode, type StudioMode } from '../../lib/studioVoice'
import { useTvSpotlight } from '../../hooks/useTvSpotlight'
import { useTvState } from '../../hooks/useTvState'
import {
  getSelectedTvVoiceUri,
  isAnnouncementsEnabled,
  setAnnouncementsEnabled,
  setSelectedTvVoiceUri,
} from '../../lib/tvAnnouncements'
import { forgetDeviceToken, getRememberedDeviceToken } from '../../lib/tvDevice'
import QueueMark from '../../components/QueueMark'
import './board.css'
import MediaView from './MediaView'
import ScheduleView from './ScheduleView'

function MediaClock({ timezone, language }: { timezone: string; language: string }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000)
    return () => window.clearInterval(timer)
  }, [])
  const date = new Intl.DateTimeFormat(language, {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now)
  const time = new Intl.DateTimeFormat(language, {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(now)
  return (
    <time className="tv-media__clock" dateTime={now.toISOString()}>
      {date}
      <span>{time}</span>
    </time>
  )
}

function LiveQrCode({ token, hall = false }: { token: string | null; hall?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!token || !canvasRef.current) return
    const canvas = canvasRef.current
    const url = `${window.location.origin}/q?t=${encodeURIComponent(token)}${hall ? '&mode=hall' : ''}`
    // Draw whole modules. The white card provides the quiet zone outside the canvas.
    void QRCode.toCanvas(canvas, url, { scale: 8, margin: 0, errorCorrectionLevel: 'L' }).then(() => {
      // Let the viewport size the canvas instead of qrcode’s inline dimensions.
      canvas.style.removeProperty('width')
      canvas.style.removeProperty('height')
    })
  }, [token, hall])

  return <canvas ref={canvasRef} className="tv-screen__qr-canvas" />
}

const PAGE_SIZE = 8

function useRotation(count: number, delay: number) {
  const [index, setIndex] = useState(0)
  useEffect(() => {
    setIndex(0)
    if (count <= 1) return
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % count), delay)
    return () => window.clearInterval(timer)
  }, [count, delay])
  return index < count ? index : 0
}

function CallNumbers({ call }: { call: TvActiveCall | TvRecentCall }) {
  const room = call.cabinet_label?.replace(/^(кабинет|окно|кабинеті|терезе|room|window)\s+№?\s*/i, '')
  const length = call.display_number.length + (room?.length ?? 0)
  return (
    <div className="board-numbers" style={{ '--fit': Math.min(1, 9 / length) } as CSSProperties}>
      <strong>{call.display_number}</strong>
      {room && (
        <>
          <span aria-hidden="true">→</span>
          <b>{room}</b>
        </>
      )}
    </div>
  )
}

function QueueTile({ queue }: { queue: TvQueueState }) {
  const { t } = useTranslation()
  const index = useRotation(queue.active_calls.length, 4000)
  const call = queue.active_calls[index]
  return (
    <article className="board-tile">
      <div className="board-name">{queue.queue_name}</div>
      {call ? <CallNumbers call={call} /> : <span className="board-empty">{t('tv.screen.noOneCalled')}</span>}
      <div className="board-wait">
        <span>{t('tv.screen.waiting', { count: queue.waiting_count })}</span>
        {queue.queue_status !== 'open' && <span>{t(`tv.screen.queueStatus.${queue.queue_status}`)}</span>}
      </div>
    </article>
  )
}

interface BoardProps {
  state: TvState
  qrToken?: string | null
  preview?: boolean
  controls?: ReactNode
  children?: ReactNode
}

function QueueBoard({ state, qrToken, preview, controls, children }: BoardProps) {
  const { t } = useTranslation()
  const { queues, recent_calls: recent } = state
  const pages = Math.ceil(queues.length / PAGE_SIZE)
  const page = useRotation(pages, 9000)
  const visible = queues.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const columns = visible.length <= 4 ? visible.length : visible.length <= 6 ? 3 : 4
  const hall = state.is_hall_screen || queues.length > 1
  const active = queues.flatMap((q) => q.active_calls.map((call) => ({ ...call, queue_name: q.queue_name })))
  const latest = recent[0] ?? active[0]
  const previous = recent[1] ?? active.find((call) => call.ticket_id !== latest?.ticket_id)
  const live = latest && active.some((call) => call.ticket_id === latest.ticket_id)
  const style = state.brand_color ? ({ '--ob-accent-dark': state.brand_color } as CSSProperties) : undefined

  return (
    <div className="tv-screen ob-tv" style={style}>
      <div className="board-dark">
        <header className="board-top">
          <QueueMark logo={state.logo_url} />
          <strong>{state.organization_name}</strong>
          {preview && <span className="board-preview">{t('adminTv.preview.badge')}</span>}
          {controls}
          {pages > 1 && <span className="board-page">{t('ob.page', { page: page + 1, total: pages })}</span>}
          <MediaClock timezone={state.timezone} language={state.language} />
        </header>
        <section aria-label={t('tv.screen.recentCalls')} className="board-calls">
          <div className="board-hero">
            {latest ? (
              <>
                <div className={live ? 'board-live' : undefined}>
                  {t(live ? 'ob.current' : 'tv.screen.latestCall')}
                </div>
                <CallNumbers call={latest} />
                <div className="board-name">{latest.queue_name}</div>
              </>
            ) : (
              <strong>{t('tv.screen.noOneCalled')}</strong>
            )}
          </div>
          <div className="board-side">
            {previous && (
              <div className="board-previous">
                <div>{t('tv.screen.previousCall')}</div>
                <CallNumbers call={previous} />
                {hall && <div className="board-name">{previous.queue_name}</div>}
              </div>
            )}
            {queues.length > 0 && (
              <aside className={hall ? 'tv-screen__hall-qr board-qr' : 'board-qr'}>
                {qrToken && <LiveQrCode token={qrToken} hall={hall} />}
                <span>
                  {t(preview ? 'adminTv.preview.noQr' : qrToken ? 'ob.phone' : 'tv.screen.qrUnavailable')}
                </span>
              </aside>
            )}
          </div>
        </section>
      </div>
      {visible.length > 0 && (
        <div
          className="board-sheet"
          data-rows={visible.length > 4 ? 2 : 1}
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0,1fr))` }}
        >
          {visible.map((queue) => (
            <QueueTile key={queue.queue_id} queue={queue} />
          ))}
        </div>
      )}
      {children}
    </div>
  )
}

export function TvDisplay({ state, preview = false }: { state: TvState; preview?: boolean }) {
  const style = state.brand_color ? ({ '--tv-brand': state.brand_color } as CSSProperties) : undefined
  if (state.display_mode === 'media')
    return (
      <div className="tv-screen tv-screen--media" style={style}>
        <header className="tv-media__header">
          <span className="tv-media__organization">{state.organization_name}</span>
          <MediaClock timezone={state.timezone} language={state.language} />
        </header>
        <MediaView state={state} />
      </div>
    )
  if (state.display_mode === 'schedule')
    return (
      <div className="tv-screen tv-screen--schedule" style={style}>
        <header className="tv-screen__header">
          {state.logo_url && <img className="tv-screen__logo" src={state.logo_url} alt="" />}
          <span className="tv-screen__org">{state.organization_name}</span>
        </header>
        <ScheduleView state={state} />
      </div>
    )
  return <QueueBoard state={state} preview={preview} />
}

export default function TvPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const deviceToken = getRememberedDeviceToken()

  useEffect(() => {
    if (!deviceToken) navigate('/tv/pair', { replace: true })
  }, [deviceToken, navigate])

  const { state, loading, rejected, offline } = useTvState(deviceToken ?? '')
  useEffect(() => {
    if (state) void i18n.changeLanguage(state.language)
  }, [state?.language, i18n])

  useEffect(() => {
    if (rejected) {
      forgetDeviceToken()
      navigate('/tv/pair', { replace: true })
    }
  }, [rejected, navigate])

  const [announcementsEnabled, setAnnouncementsEnabledState] = useState(isAnnouncementsEnabled)
  const [selectedVoiceUri, setSelectedVoiceUriState] = useState(getSelectedTvVoiceUri)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const synth = window.speechSynthesis
    const refresh = () => setVoices(synth.getVoices?.() ?? [])
    refresh()
    synth.addEventListener?.('voiceschanged', refresh)
    return () => synth.removeEventListener?.('voiceschanged', refresh)
  }, [])

  const voiceOptions = voices.filter((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === state?.language)
  const voiceChoice = voiceOptions.some((voice) => voice.voiceURI === selectedVoiceUri)
    ? selectedVoiceUri
    : ''
  const [mode, setMode] = useState(studioMode)
  const announcer = useTvAnnouncer(state?.display_mode === 'queue' ? state : null, announcementsEnabled, voiceChoice, mode)
  const spotlight = useTvSpotlight(state?.display_mode === 'queue' ? state : null)

  function toggleAnnouncements() {
    const next = !announcementsEnabled
    if (next && state?.tv_voice_studio) announcer.unlock()
    setAnnouncementsEnabledState(next)
    setAnnouncementsEnabled(next)
  }

  function changeVoice(voiceUri: string) {
    setSelectedVoiceUriState(voiceUri)
    setSelectedTvVoiceUri(voiceUri)
  }

  function previewVoice() {
    if (state?.tv_voice_studio) return announcer.preview()
    if (!state || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    speakTvAnnouncement(
      t('tv.announce.calledWithCabinet', { number: 'А001', cabinet: '108' }),
      state.language,
      voiceChoice,
    )
  }

  const singleQueue = state && state.queues.length === 1 ? state.queues[0] : null
  const showQr = state != null && state.display_mode === 'queue' && state.queues.length > 0
  const qrTarget =
    state?.display_mode === 'queue' ? (state.is_hall_screen ? 'hall' : (singleQueue?.queue_id ?? '')) : ''

  const fetchQrBatch = useCallback((): Promise<QrBatch> => {
    if (!deviceToken || !showQr || !qrTarget) {
      return Promise.reject(new Error('this screen has no queue to show a QR for'))
    }
    return getTvQrBatch(deviceToken)
  }, [deviceToken, showQr, qrTarget])

  const { token: qrToken, offline: qrOffline } = useLiveQr(fetchQrBatch, !!deviceToken && showQr)

  if (!deviceToken) return null

  if (loading || !state) {
    return (
      <div className="tv-screen tv-screen--loading">
        <div className="spinner" aria-hidden="true" />
        {offline && <p role="status">{t('tv.screen.offline')}</p>}
      </div>
    )
  }

  if (state.display_mode !== 'queue') return <>{offline && <ConnectionNotice/>}<TvDisplay state={state} /></>
  return (
    <QueueBoard
      state={state}
      qrToken={qrToken}
      controls={
        <div className="board-controls">
          {offline && <ConnectionNotice/>}
          {(!offline && qrOffline) && <span role="status">{t('tv.screen.offline')}</span>}
          <button type="button" className="tv-screen__announce-toggle" onClick={toggleAnnouncements}>
            {t(announcementsEnabled ? 'tv.announce.toggleOn' : 'tv.announce.toggleOff')}
          </button>
          <details className="tv-screen__voice-settings">
            <summary>{t('tv.announce.voiceSettings')}</summary>
            <div className="tv-screen__voice-menu">
              {state.tv_voice_studio ? <>
                <strong>{t('poster.voice')}</strong>
                <div className="studio-options">
                  {(Object.keys(studioModes) as StudioMode[]).map(key =>
                    <button key={key} type="button" aria-pressed={mode === key}
                      onClick={() => { setMode(key); saveStudioMode(key) }}>{studioModes[key]}</button>
                  )}
                </div>
                {mode === 'both' && <small>{t('poster.order')}</small>}
              </> : <label>
                {t('tv.announce.voiceChoice')}
                <select value={voiceChoice} onChange={(event) => changeVoice(event.target.value)}>
                  <option value="">{t('tv.announce.automaticVoice')}</option>
                  {voiceOptions.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.name}
                    </option>
                  ))}
                </select>
              </label>}
              <button type="button" disabled={state.tv_voice_studio && !announcementsEnabled} onClick={previewVoice}>
                {t('tv.announce.previewVoice')}
              </button>
            </div>
          </details>
        </div>
      }
    >
      {spotlight && (
        <div className="tv-spotlight" role="status" aria-live="assertive" aria-atomic="true">
          <div className="tv-spotlight__card" key={`${spotlight.ticket_id}-${spotlight.call_count}`}>
            <span className="tv-spotlight__label">{t('tv.screen.newCall')}</span>
            <strong className="tv-spotlight__number">{spotlight.display_number}</strong>
            {(state.is_hall_screen || state.queues.length > 1) && (
              <span className="tv-spotlight__queue">{spotlight.queue_name}</span>
            )}
            {spotlight.cabinet_label && (
              <span className="tv-spotlight__cabinet">
                {t('tv.screen.cabinet', { label: spotlight.cabinet_label })}
              </span>
            )}
          </div>
        </div>
      )}
    </QueueBoard>
  )
}
