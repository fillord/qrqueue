import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { getOperatorQueues } from '../../api/operator'
import type { QueueSummary } from '../../api/types'
import Modal from '../../components/Modal'

export default function TransferModal({
  currentQueueId,
  onConfirm,
  onClose,
}: {
  currentQueueId: string
  onConfirm: (queueId: string, placement: 'front' | 'end') => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [queues, setQueues] = useState<QueueSummary[] | null>(null)
  const [placement, setPlacement] = useState<'front' | 'end'>('front')
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void getOperatorQueues().then((list) => {
      if (!cancelled) setQueues(list.filter((q) => q.id !== currentQueueId && q.status === 'open'))
    }).catch(() => { if (!cancelled) setFailed(true) })
    return () => {
      cancelled = true
    }
  }, [currentQueueId])

  return (
    <Modal title={t('operator.transferModal.title')} onClose={onClose}>
      {failed ? <p role="alert">{t('operator.transferModal.error')}</p> : queues === null ? (
        <div className="spinner" aria-hidden="true" />
      ) : queues.length === 0 ? (
        <p>{t('operator.transferModal.empty')}</p>
      ) : (
        <ul className="modal__list op-destinations">
          {queues.map((queue) => (
            <li key={queue.id}>
              <label className="modal__radio">
                <input
                  autoFocus={queue.id === queues[0].id}
                  type="radio"
                  name="transfer-queue"
                  checked={selected === queue.id}
                  onChange={() => setSelected(queue.id)}
                />
                <span>{queue.name}</span>
                <small>{t('operator.transferModal.waiting', { count: queue.waiting_count ?? 0 })}</small>
              </label>
            </li>
          ))}
        </ul>
      )}

      {!!queues?.length && (
        <div className="op-placement">
          {(['front', 'end'] as const).map(mode => (
            <button key={mode} type="button" aria-pressed={placement === mode} onClick={() => setPlacement(mode)}>
              {t(`operator.transferModal.${mode}`)}
            </button>
          ))}
        </div>
      )}
      <div className="modal__actions">
        <button type="button" className="modal__cancel" onClick={onClose}>
          {t('operator.transferModal.cancel')}
        </button>
        <button
          type="button"
          disabled={!selected}
          onClick={() => selected && onConfirm(selected, placement)}
        >
          {t('operator.transferModal.confirm')}
        </button>
      </div>
    </Modal>
  )
}
