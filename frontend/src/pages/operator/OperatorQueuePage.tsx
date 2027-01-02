import ConnectionNotice from '../../components/ConnectionNotice'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { usePageBrand } from '../../app/branding'
import { ApiError } from '../../api/client'
import {
  callNext,
  finishServing,
  getCabinets,
  getOperatorQueues,
  markNoShow,
  pauseCabinet,
  recallTicket,
  resumeCabinet,
  returnTicket,
  startServing,
  transferTicket,
} from '../../api/operator'
import type { OperatorTicket } from '../../api/types'
import ToastStack from '../../components/ToastStack'
import { useElapsedSeconds } from '../../hooks/useElapsedSeconds'
import { useOperatorQueue } from '../../hooks/useOperatorQueue'
import { useToasts } from '../../hooks/useToasts'
import { forgetCabinetId, getRememberedCabinetId } from '../../lib/operatorCabinet'
import { formatDuration, minutesSince } from '../../lib/time'
import './workplace.css'
import PauseModal from './PauseModal'
import TransferModal from './TransferModal'

const KNOWN_ACTION_ERRORS = [
  'cabinet_busy',
  'queue_empty',
  'invalid_transition',
  'ticket_expired',
  'cabinet_has_no_queue',
  'active_ticket',
  'cabinet_not_paused',
  'target_queue_unavailable',
  'outside_schedule',
  'daily_limit_reached',
  'already_in_queue',
] as const

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

export default function OperatorQueuePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { queue, loading, cabinetNotSelected, refresh, offline, retry } = useOperatorQueue()
  usePageBrand(queue)
  const { toasts, push, dismiss } = useToasts()
  const [cabinetLabel, setCabinetLabel] = useState<string | null>(null)
  const [queueName, setQueueName] = useState<string | null>(null)
  const [transferTarget, setTransferTarget] = useState<OperatorTicket | null>(null)
  const [pauseModalOpen, setPauseModalOpen] = useState(false)
  const [pending, setBusy] = useState(false)
  const busy = pending || offline
  const [noShowId, setNoShowId] = useState<string | null>(null)
  const ticket = queue?.current_ticket
  const paused = queue?.cabinet_status === 'paused'
  const canStart = ticket?.status === 'called' || ticket?.status === 'confirmed'
  const canTransfer = ticket?.status === 'called' || ticket?.status === 'serving'
  useEffect(() => {
    if (!canTransfer || ticket?.id !== transferTarget?.id || paused) setTransferTarget(null)
  }, [ticket?.id, transferTarget?.id, canTransfer, paused])
  const confirming = canStart && noShowId === ticket.id
  useEffect(() => setNoShowId(null), [ticket?.id, canStart, queue?.cabinet_status])
  const calledSeconds = useElapsedSeconds(queue?.current_ticket?.called_at ?? null)

  useEffect(() => {
    if (cabinetNotSelected) {
      forgetCabinetId()
      navigate('/operator', { replace: true })
    }
  }, [cabinetNotSelected, navigate])

  useEffect(() => {
    const rememberedId = getRememberedCabinetId()
    if (!rememberedId) return
    void getCabinets()
      .then((cabinets) => {
        const match = cabinets.find((c) => c.id === rememberedId)
        if (match) setCabinetLabel(match.label)
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!queue) return
    void getOperatorQueues()
      .then((queues) => {
        const match = queues.find((q) => q.id === queue.queue_id)
        if (match) setQueueName(match.name)
      })
      .catch(() => undefined)
  }, [queue?.queue_id])

  const actionInFlight = useRef(false)
  const runAction = useCallback(
    async (action: () => Promise<unknown>) => {
      if (offline || actionInFlight.current) return
      actionInFlight.current = true
      setBusy(true)
      try {
        await action()
      } catch (err) {
        if (err instanceof ApiError) {
          const code = (KNOWN_ACTION_ERRORS as readonly string[]).includes(err.code)
            ? err.code
            : 'unknown_error'
          push(err.code === 'subscription_expired' ? t('billing.subscription_expired') : t(`operator.errors.${code}`))
        } else {
          push(t('operator.errors.unknown_error'))
        }
      } finally {
        actionInFlight.current = false
        refresh()
        setBusy(false)
      }
    },
    [push, refresh, t, offline],
  )

  const primary = useMemo(
    () =>
      paused
        ? { label: t('operator.header.resume'), key: '', action: () => resumeCabinet() }
        : !ticket
          ? { label: t('operator.actions.callNext'), key: 'Space', action: () => callNext() }
          : ticket.status === 'serving'
            ? { label: t('ob.finish'), key: 'F', action: () => finishServing(ticket.id) }
            : { label: t('operator.actions.start'), key: 'Enter', action: () => startServing(ticket.id) },
    [paused, ticket, t],
  )
  const disabled = busy || (!paused && !ticket && !queue?.waiting_count)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && transferTarget) setTransferTarget(null)
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || transferTarget || pauseModalOpen || confirming)
        return
      if (e.target instanceof HTMLElement && e.target.closest('select,summary,a,button:not(.op-primary)'))
        return
      if (disabled || paused || isTypingTarget(e.target)) return
      const key = e.code === 'Space' ? 'Space' : e.code === 'KeyF' || e.key === 'f' ? 'F' : e.key
      if (key === primary.key) {
        e.preventDefault()
        void runAction(primary.action)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [primary, disabled, paused, runAction, transferTarget, pauseModalOpen, confirming])

  if (loading || !queue) {
    return (
      <div className="operator-queue">
      {offline && <ConnectionNotice retry={retry}/>}
        <div className="spinner" aria-hidden="true" />
      </div>
    )
  }

  const next = queue.waiting[0]
  return (
    <div className="operator-queue">
      {offline && <ConnectionNotice retry={retry}/>}
      <header className="operator-queue__header">
        <div>
          <span className="operator-queue__queue-name">{queueName ?? t('ob.queue')}</span>
          <h1>
            {t('ob.room')} {cabinetLabel ?? '—'}
          </h1>
        </div>
        <button
          type="button"
          className={paused ? 'operator-queue__resume-btn' : 'operator-queue__pause-btn'}
          disabled={busy || confirming}
          onClick={() => (paused ? void runAction(resumeCabinet) : setPauseModalOpen(true))}
        >
          {!paused && <span aria-hidden="true" className="op-pause" />}
          {t(paused ? 'operator.header.resume' : 'operator.header.pause')}
        </button>
      </header>
      <div className="op-grid">
        <section className="operator-queue__current">
          <div className="op-focus" aria-live="polite">
            {paused ? (
              <h2 className="operator-queue__paused-banner">{t('operator.header.paused')}</h2>
            ) : (
              <>
                <div
                  className={
                    ticket?.status === 'confirmed'
                      ? 'op-state operator-queue__confirmed-badge'
                      : ticket
                        ? 'op-state'
                        : 'op-next'
                  }
                >
                  {ticket
                    ? t(`operator.current.status.${ticket.status}`)
                    : t(next ? 'ob.next' : 'operator.current.empty')}
                </div>
                <strong className="op-number">{ticket?.display_number ?? next?.display_number ?? '—'}</strong>
              </>
            )}
          </div>
          {ticket && !paused && (
            <div className="op-stats">
              {calledSeconds !== null && (
                <span>{t('operator.current.calledFor', { time: formatDuration(calledSeconds) })}</span>
              )}
              <span>{t('operator.current.callCount', { count: Math.max(0, ticket.call_count - 1) })}</span>
            </div>
          )}
          {confirming && ticket && !paused ? (
            <div className="op-confirm" role="group" aria-label={t('operator.actions.noShow')}>
              <strong>{t('ob.noShow', { number: ticket.display_number })}</strong>
              <button type="button" disabled={busy} onClick={() => setNoShowId(null)}>
                {t('ob.back')}
              </button>
              <button
                type="button"
                className="op-danger"
                disabled={busy}
                onClick={() => {
                  setNoShowId(null)
                  void runAction(() => markNoShow(ticket.id))
                }}
              >
                {t('operator.actions.noShow')}
              </button>
            </div>
          ) : (
            <>
              <div className="operator-queue__actions">
                <button
                  type="button"
                  className="op-primary"
                  disabled={disabled}
                  onClick={() => void runAction(primary.action)}
                >
                  {primary.label}
                  {primary.key && <kbd aria-hidden="true">{primary.key}</kbd>}
                </button>
                {ticket && canTransfer && !paused && (
                  <>
                    {ticket.status === 'called' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runAction(() => recallTicket(ticket.id))}
                      >
                        {t('operator.actions.recall')}
                      </button>
                    )}
                    <button type="button" disabled={busy} onClick={() => setTransferTarget(ticket)}>
                      {t('operator.actions.transfer')}
                    </button>
                  </>
                )}
              </div>
              {ticket && canStart && !paused && (
                <button
                  type="button"
                  className="op-danger"
                  disabled={busy}
                  onClick={() => setNoShowId(ticket.id)}
                >
                  {t('operator.actions.noShow')}
                </button>
              )}
            </>
          )}
        </section>
        <aside className="op-side">
          <h2>
            {t('operator.waiting.title')} <span>{queue.waiting_count}</span>
          </h2>
          {queue.waiting.length === 0 ? (
            <p>{t('operator.waiting.empty')}</p>
          ) : (
            <ul>
              {queue.waiting.map((item) => (
                <li key={item.id}>
                  <strong>{item.display_number}</strong>
                  {!!item.transfer_count && <small className="op-transfer-badge">{t('operator.transferModal.badge')}</small>}
                  <span>{t('operator.waiting.waitingFor', { minutes: minutesSince(item.created_at) })}</span>
                </li>
              ))}
            </ul>
          )}
          <details className="operator-queue__no-show">
            <summary>
              {t('operator.noShow.title')} · {queue.no_show.length}
            </summary>
            {queue.no_show.length === 0 ? (
              <p>{t('operator.noShow.empty')}</p>
            ) : (
              <ul>
                {queue.no_show.map((item) => (
                  <li key={item.id}>
                    <strong>{item.display_number}</strong>
                    <button
                      type="button"
                      disabled={busy || paused}
                      onClick={() => void runAction(() => returnTicket(item.id))}
                    >
                      {t('operator.noShow.return')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </details>
          <footer>{t('operator.hotkeys')}</footer>
        </aside>
      </div>

      {transferTarget && (
        <TransferModal
          currentQueueId={queue.queue_id}
          onClose={() => setTransferTarget(null)}
          onConfirm={(queueId, placement) => {
            const target = transferTarget
            setTransferTarget(null)
            void runAction(() => transferTicket(target.id, queueId, placement))
          }}
        />
      )}

      {pauseModalOpen && (
        <PauseModal
          onClose={() => setPauseModalOpen(false)}
          onConfirm={(reason) => {
            setPauseModalOpen(false)
            void runAction(() => pauseCabinet(reason))
          }}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  )
}
