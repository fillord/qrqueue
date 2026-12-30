import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getVapidPublicKey, subscribePush } from '../api/push'
import { isPushSupported, registerServiceWorker, subscribeToPush } from '../lib/push'

export default function PushOptInBanner() {
  const { t } = useTranslation()
  const [state, setState] = useState<'ready' | 'busy' | 'enabled' | 'unavailable'>('ready')

  async function enable() {
    setState('busy')
    try {
      // Request permission directly in the click handler, before any network await.
      if (!isPushSupported() || await Notification.requestPermission() !== 'granted') {
        setState('unavailable')
        return
      }
      const [{ public_key }, registration] = await Promise.all([getVapidPublicKey(), registerServiceWorker()])
      const subscription = registration && public_key && await subscribeToPush(registration, public_key)
      if (!subscription) {
        setState('unavailable')
        return
      }
      await subscribePush(subscription)
      setState('enabled')
    } catch {
      setState('unavailable')
    }
  }

  if (state === 'enabled' || state === 'unavailable') {
    return <span role="status">{t('visitor.' + state)}</span>
  }
  return <button type="button" disabled={state === 'busy'} onClick={() => void enable()}>
    {t('visitor.remind')}
  </button>
}
