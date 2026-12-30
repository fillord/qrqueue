import { useId, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import type { ServiceOption } from '../api/types'
import './service-card.css'

interface Props {
  queue: ServiceOption
  disabled: boolean
  onSelect: () => void
  buttonRef?: Ref<HTMLButtonElement>
  language?: string
}

export default function ServiceCard({ queue, disabled, onSelect, buttonRef, language }: Props) {
  const { t } = useTranslation(undefined, { lng: language })
  const info = useId()
  const { unavailable_reason: reason, estimated_wait_seconds: seconds } = queue
  const status = reason === 'queue_paused' ? 'paused' : reason ? 'closed' : (queue.status ?? 'open')
  const eta =
    seconds == null ? '—' : '≈ ' + t('ticket.pass.minutes', { count: Math.max(1, Math.round(seconds / 60)) })
  return (
    <button
      type="button"
      className="ob-service"
      ref={buttonRef}
      data-status={status}
      disabled={disabled || status !== 'open'}
      onClick={onSelect}
      aria-label={queue.name}
      aria-describedby={info}
    >
      <strong>{queue.name}</strong>
      <span id={info} className="ob-service__info">
        <span className="ob-service__status">{t('operator.queueStatus.' + status)}</span>
        <span className="ob-service__stats">
          <span>
            {t('operator.waiting.title')} <b>{queue.waiting_count ?? '—'}</b>
          </span>
          <span>
            {t('ob.wait')} <b>{eta}</b>
          </span>
        </span>
        {(reason === 'outside_schedule' || reason === 'daily_limit_reached') && (
          <span className="ob-service__reason">{t('scan.errors.' + reason)}</span>
        )}
      </span>
      {status === 'open' && (
        <span className="ob-service__arrow" aria-hidden="true">
          →
        </span>
      )}
    </button>
  )
}
