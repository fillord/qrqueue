import VectorQr from '../../components/VectorQr'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KioskReceipt } from '../../api/queueKiosk'

export default function ThermalReceipt({ receipt, width, language }: {
  receipt: KioskReceipt; width: 58 | 80; language?: string
}) {
  const { i18n } = useTranslation()
  const locale = language || receipt.language
  const t = i18n.getFixedT(locale)
  const ref = useRef<HTMLElement>(null)
  const [height, setHeight] = useState(150)
  useLayoutEffect(() => {
    // Chromium needs two lengths for custom paper. Measure the roll length before printing.
    if (ref.current) setHeight(Math.ceil(ref.current.offsetHeight * 25.4 / 96) + 2)
  }, [receipt, width, locale])
  const url = new URL('/t/' + receipt.ticket_id, window.location.origin)
  if (receipt.claim_id) url.hash = 'claim=' + receipt.claim_id
  return <article ref={ref} className="queue-kiosk-receipt" aria-hidden="true" style={{ width: width + 'mm' }}>
    <style>{`@page { size: ${width}mm ${height}mm; size: ${width}mm auto; margin: 0; }`}</style>
    <h1>{receipt.organization_name}</h1>
    <p>{receipt.queue_name}</p>
    <strong>{receipt.display_number}</strong>
    <p>{new Date(receipt.created_at).toLocaleString(locale, { timeZone: receipt.timezone })}</p>
    <p>{t('queueKiosk.ahead', { count: receipt.ahead })}</p>
    <VectorQr url={url.href} />
    <p>{t('queueKiosk.track')}</p>
    <hr />
  </article>
}
