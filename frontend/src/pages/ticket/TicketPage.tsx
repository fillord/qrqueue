import ConnectionNotice from '../../components/ConnectionNotice'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import { usePageBrand } from '../../app/branding'
import { useElapsedSeconds } from '../../hooks/useElapsedSeconds'
import { formatDuration } from '../../lib/time'
import { confirmTicket, getMyTickets, leaveTicket } from '../../api/public'
import type { TicketDetail } from '../../api/types'
import PushOptInBanner from '../../components/PushOptInBanner'
import RatingForm from '../../components/RatingForm'
import { useTicket } from '../../hooks/useTicket'
import { forgetTicketId, rememberTicketId } from '../../lib/ticketStorage'
import './boarding-pass.css'

/**
 * /t/:id — ticket page. Live updates via useTicket (WebSocket, see that
 * hook's docstring). `ticket` here is a local shadow of the hook's value —
 * synced from it on every change, but also settable directly from the
 * confirm/leave response for instant feedback instead of waiting on the
 * round trip back through the socket.
 */
export default function TicketPage() {
  const { id } = useParams<{ id: string }>()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { ticket: liveTicket, offline, loading, notFound, error: loadError } = useTicket(id)
  const [ticket, setTicket] = useState<TicketDetail | null>(null)
  usePageBrand(ticket?.id === id ? ticket : null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (liveTicket?.status === 'transferred' && liveTicket.next_ticket_id) {
      navigate(`/t/${liveTicket.next_ticket_id}`, { replace: true })
      return
    }
    if (liveTicket) setTicket(liveTicket)
  }, [liveTicket, navigate])

  useEffect(() => {
    if (id) rememberTicketId(id)
  }, [id])

  async function handleCheckMyTickets() {
    try {
      const tickets = await getMyTickets()
      if (tickets.length > 0) {
        navigate(`/t/${tickets[0].id}`, { replace: true })
        return
      }
    } catch {
      // ignore — fall through to landing
    }
    forgetTicketId()
    navigate('/', { replace: true })
  }

  async function handleConfirm() {
    if (!id) return
    setSubmitting(true)
    setActionError(null)
    try {
      const result = await confirmTicket(id)
      // A subsequent WS update (e.g. serving) can arrive before the HTTP response.
      setTicket((current) => (current?.id === id && current.status === 'called' ? result : current))
    } catch {
      setActionError(t('ticket.actions.error'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleLeave() {
    if (!id) return
    setSubmitting(true)
    setActionError(null)
    try {
      const result = await leaveTicket(id)
      setTicket((current) => (current?.id === id ? result : current))
    } catch {
      setActionError(t('ticket.actions.error'))
    } finally {
      setSubmitting(false)
    }
  }

  if (notFound) {
    return (
      <div className="ticket-page ticket-page--not-found">
        <p className="ticket-page__message">{t('ticket.notFound.message')}</p>
        <button type="button" onClick={() => void handleCheckMyTickets()}>
          {t('ticket.notFound.checkButton')}
        </button>
      </div>
    )
  }

  if (loading || !ticket || ticket.id !== id) {
    return (
      <div className="ticket-page">
        {loadError && !loading ? (
          <div className="ticket-pass ticket-pass__load-error" role="alert">
            <p>{t('ticket.pass.loadError')}</p>
            <button type="button" onClick={() => window.location.reload()}>
              {t('ticket.pass.retry')}
            </button>
          </div>
        ) : (
          <div className="spinner" aria-hidden="true" />
        )}
      </div>
    )
  }

  return (
    <>
      {offline && <ConnectionNotice/>}
      <BoardingPass
        key={ticket.id}
        ticket={ticket}
        submitting={submitting}
        error={actionError}
        onLeave={handleLeave}
        onConfirm={handleConfirm}
        onRated={setTicket}
      />
    </>
  )
}

const TEAR_MS = 560
const holes = Array.from({ length: 28 }, (_, i) => {
  const x = 18 + i * 12
  return `H${x - 3.2}a3.2 3.2 0 0 1 6.4 0`
}).join(' ')

function TornEdge() {
  return (
    <svg
      className="bp-edge"
      aria-hidden="true"
      viewBox="0 0 360 13"
      preserveAspectRatio="none"
      width="100%"
      height="13"
    >
      <path
        d={`M0 0V2a9.5 9.5 0 0 1 9.5 9.5 ${holes} H350.5a9.5 9.5 0 0 1 9.5-9.5V0`}
        fill="#FFFFFF"
        stroke="#D4D4D8"
        strokeWidth="1"
      />
    </svg>
  )
}

function PassContext({ ticket }: { ticket: TicketDetail }) {
  const { t } = useTranslation()
  const { status, position, estimated_wait_seconds: seconds } = ticket
  const elapsed = useElapsedSeconds(status === 'serving' ? (ticket.started_at ?? null) : null)
  if (elapsed !== null && Number.isFinite(elapsed)) {
    return (
      <>
        <span>{t('ob.time')}</span>
        <strong className="bp-timer">{formatDuration(elapsed)}</strong>
      </>
    )
  }
  if (status === 'waiting') {
    const ahead = position === null ? null : t('ob.people', { count: Math.max(0, position - 1) })
    const eta =
      seconds === null
        ? null
        : '~' + t('ticket.pass.minutes', { count: Math.max(1, Math.round(seconds / 60)) })
    return (
      <>
        <span>{t('ob.ahead')}</span>
        <strong>{[ahead, eta].filter(Boolean).join(' · ') || '—'}</strong>
      </>
    )
  }
  const [label, value] =
    status === 'called'
      ? ['action', 'confirm']
      : status === 'confirmed'
        ? ['status', 'door']
        : status === 'serving'
          ? ['time', 'now']
          : status === 'served'
            ? ['status', 'done']
            : ['status', 'void']
  return (
    <>
      <span>{t('ob.' + label)}</span>
      <strong>{t('ob.' + value)}</strong>
    </>
  )
}

interface PassProps {
  demo?: boolean
  ticket: TicketDetail
  submitting: boolean
  error: string | null
  onConfirm: () => void
  onLeave: () => void
  onRated: (ticket: TicketDetail) => void
}

export function BoardingPass({ demo = false, ticket, submitting, error, onConfirm, onLeave, onRated }: PassProps) {
  const { t } = useTranslation()
  const { status } = ticket
  const attached = status === 'waiting' || (!demo && status === 'called')
  const [ask, setAsk] = useState(false)
  // The final snapshot releases the cabinet. Keep the last destination on this pass only.
  const [destination, setDestination] = useState(ticket.cabinet?.label)
  useEffect(() => {
    if (status === 'waiting') setDestination(undefined)
    else if (ticket.cabinet) setDestination(ticket.cabinet.label)
  }, [status, ticket.cabinet])
  const previous = useRef(ticket)
  const [tearing, setTearing] = useState<TicketDetail | null>(null)

  // Retain the actual stub for one animation, even when duplicate snapshots arrive.
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = ticket
    if (attached || (last.status !== status && (last.status === 'confirmed' || last.status === 'serving')))
      setTearing(null)
    else if (last.status === 'waiting' || (!demo && last.status === 'called')) {
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) setTearing(last)
    }
    if (last.status !== status && status !== 'left') setAsk(false)
  }, [ticket, attached, status, demo])
  useEffect(() => {
    if (!tearing) return
    const timer = window.setTimeout(() => setTearing(null), TEAR_MS)
    return () => window.clearTimeout(timer)
  }, [tearing])

  const cancelled = status === 'left' || status === 'no_show'
  const stub = attached ? ticket : tearing
  const showVoid = cancelled && !tearing
  const paper = cancelled && tearing ? tearing : ticket
  const room =
    paper.status === 'waiting'
      ? null
      : (paper.cabinet?.label ?? (cancelled || status === 'served' ? destination : null))
  const shortStatus =
    paper.status === 'expired'
      ? t('ob.void')
      : ['no_show', 'transferred'].includes(paper.status)
        ? t('ticket.status.' + paper.status)
        : t('ob.' + paper.status)
  const leave = ask ? (
    <div className="bp-confirm">
      <p>
        <strong>{t('ob.question')}</strong> {t('ob.lost')}
      </p>
      <div>
        <button disabled={submitting || !!tearing} onClick={() => setAsk(false)}>
          {t('ob.stay')}
        </button>
        <button className="bp-danger" disabled={submitting || !!tearing} onClick={onLeave}>
          {t('ob.cancel')}
        </button>
      </div>
    </div>
  ) : (
    <button
      type="button"
      className="ticket-page__leave-btn bp-leave"
      disabled={submitting || !!tearing}
      onClick={() => setAsk(true)}
    >
      {t('ticket.actions.leave')}
    </button>
  )

  return (
    <div className={`bp-page ticket-page--${status}`}>
      <div className="bp-stack">
        <article
          className={`bp-ticket${showVoid ? ' is-void' : ''}`}
          aria-label={t('ticket.pass.numberLabel')}
        >
          <div className="bp-paper">
            <div className="bp-upper" data-state={showVoid ? 'left' : paper.status}>
              <div className="bp-line">
                <div className="bp-stripe" aria-hidden="true" />
                <strong role="status" aria-live="polite" title={shortStatus}>
                  {shortStatus}
                </strong>
                <span title={ticket.organization_name}>{ticket.organization_name}</span>
              </div>
              <div className="bp-numbers">
                <div>
                  <span>{t('ob.ticket')}</span>
                  <strong
                    className="bp-number"
                    data-long={ticket.display_number.length > 5}
                    title={ticket.display_number}
                  >
                    {ticket.display_number}
                  </strong>
                </div>
                <span className="bp-arrow" aria-hidden="true">
                  →
                </span>
                <div>
                  <span>{t(demo && ticket.queue_id === 'window' ? 'visitor.window' : 'ob.room')}</span>
                  <strong
                    className={room ? 'bp-room' : 'bp-placeholder'}
                    data-long={(room?.length ?? 0) > 5}
                    title={room ?? undefined}
                  >
                    {room || '—'}
                  </strong>
                </div>
              </div>
              <div className="bp-details">
                <div>
                  <span>{t('ob.queue')}</span>
                  <strong title={ticket.queue_name}>{ticket.queue_name}</strong>
                </div>
                <div>
                  <PassContext ticket={paper} />
                </div>
              </div>
            </div>
            {!attached && <TornEdge />}
          </div>
          {(showVoid || status === 'served') && (
            <span aria-hidden="true" className="bp-stamp">
              {t(showVoid ? 'ob.left' : 'ob.served').toUpperCase()}
            </span>
          )}
          {stub && (
            <div
              className={tearing ? 'bp-tail bp-tearing' : 'bp-tail'}
              aria-hidden={tearing ? true : undefined}
              onAnimationEnd={(e) => {
                if (e.animationName === 'bpTear') setTearing(null)
              }}
            >
              <div className="bp-seam" aria-hidden="true" />
              <div className="bp-stub ticket-page__actions">
                {!ask &&
                  (stub.status === 'called' ? (
                    <button className="bp-primary" disabled={submitting || !!tearing} onClick={onConfirm}>
                      {t('ticket.actions.imHere')}
                    </button>
                  ) : (
                    <>
                      <div className="bp-progress">
                        {stub.position !== null && (
                          <span>
                            {t('ticket.pass.position')} <b>{stub.position}</b>
                          </span>
                        )}
                        {stub.now_serving && (
                          <span>
                            {t('ticket.pass.nowServing')} <b>{stub.now_serving}</b>
                          </span>
                        )}
                      </div>
                      {!!stub.transfer_count && (
                        <p role="status" className="bp-transfer">{t('operator.transferModal.notice', { name: stub.queue_name })}</p>
                      )}
                      <p>{t('ob.auto')}</p>
                      {status === 'waiting' && (ticket.push_available || ticket.telegram_bot_username) && (
                        <div className="bp-options">
                          {ticket.push_available && <PushOptInBanner />}
                          {ticket.telegram_bot_username && (
                            <a href={`https://t.me/${ticket.telegram_bot_username}?start=ticket_${ticket.id}`}
                              target="_blank" rel="noopener noreferrer">{t('visitor.telegram')}</a>
                          )}
                        </div>
                      )}
                    </>
                  ))}
                {leave}
              </div>
            </div>
          )}
        </article>
        {error && (
          <p role="alert" className="bp-card bp-error">
            {error}
          </p>
        )}
        {(status === 'confirmed' || (demo && (status === 'called' || status === 'serving'))) && !tearing &&
          <div className="bp-after">
            {demo && status === 'called' && !ask && <button className="bp-primary" onClick={onConfirm}>{t('ticket.actions.imHere')}</button>}
            {leave}
          </div>}
        {status === 'served' && (
          <div className="bp-card">
            {ticket.rating == null ? (
              <RatingForm ticketId={ticket.id} onSubmitted={onRated}
                submit={demo ? async (_, rating) => ({ ...ticket, rating }) : undefined} />
            ) : (
              <p className="ticket-page__rating-thanks">{t('ticket.rating.thanks')}</p>
            )}
          </div>
        )}
        {showVoid && <p className="bp-card">{t(status === 'no_show' ? 'ob.missed' : 'ob.again')}</p>}
        {status === 'expired' && (
          <div className="bp-card">
            <strong>{t('ticket.status.expired')}</strong>
            <p>{t('ticket.expiredHint')}</p>
          </div>
        )}
        {(attached || status === 'confirmed') && (
          <>
            {ticket.queue_status !== 'open' && (
              <p role="alert" className="bp-card">
                {t('ticket.queueStatus.' + ticket.queue_status)}
              </p>
            )}
            {status === 'called' && !room && <p className="bp-card">{t('ticket.pass.waitForCabinet')}</p>}
          </>
        )}
      </div>
    </div>
  )
}
