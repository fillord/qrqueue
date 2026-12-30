import { useEffect } from 'react'
import { BrowserRouter, useLocation } from 'react-router-dom'

import { registerServiceWorker } from '../lib/push'
import './i18n'
import AppRouter from './router'
import { AuthProvider } from './AuthContext'

function Screens() {
  const demo = useLocation().pathname.replace(/\/+$/, '').toLowerCase() === '/demo'
  useEffect(() => {
    // No-op on unsupported browsers (see isPushSupported inside) — this
    // just gets the worker installed early so it's ready by the time
    // PushOptInBanner asks to subscribe.
    if (!demo) void registerServiceWorker()
  }, [demo])
  return demo ? <AppRouter /> : <AuthProvider><AppRouter /></AuthProvider>
}

export default function App() {

  return (
    <BrowserRouter>
      <Screens />
    </BrowserRouter>
  )
}
