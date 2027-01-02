const delays = [1000, 2000, 4000, 8000, 15000, 30000]

export function reconnectDelay(attempt: number, random = Math.random()) {
  return Math.round(delays[Math.min(attempt, delays.length - 1)] * (.9 + random * .1))
}

export interface ReconnectingSocketOptions {
  url: string
  onMessage: (data: unknown) => void
  onOpen?: () => void
  onClose?: () => void
}

export interface ReconnectingSocketHandle {
  close: () => void
  retry: () => void
}

export function openReconnectingSocket(options: ReconnectingSocketOptions): ReconnectingSocketHandle {
  let socket: WebSocket | undefined
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  function release() {
    clearTimeout(timer)
    const old = socket
    socket = undefined
    old?.close()
  }

  function lost() {
    release()
    if (stopped) return
    options.onClose?.()
    if (navigator.onLine !== false) timer = setTimeout(connect, reconnectDelay(attempt++))
  }

  function connect() {
    if (stopped) return
    if (navigator.onLine === false) return lost()
    release()
    let ws: WebSocket
    try { ws = new WebSocket(options.url) }
    catch { lost(); return }
    socket = ws
    timer = setTimeout(lost, 12000)
    ws.onopen = () => {
      if (ws !== socket) return
      clearTimeout(timer)
      attempt = 0
      options.onOpen?.()
    }
    ws.onmessage = event => {
      if (ws !== socket) return
      let data: unknown
      try { data = JSON.parse(event.data as string) } catch { return }
      options.onMessage(data)
    }
    ws.onclose = ws.onerror = () => { if (socket === ws) lost() }
  }

  // A suspended device can retain an OPEN socket after its NAT mapping is gone.
  function resume() {
    if (document.visibilityState === 'visible') connect()
  }
  function offline() { release(); options.onClose?.() }
  window.addEventListener('online', connect)
  window.addEventListener('offline', offline)
  document.addEventListener('visibilitychange', resume)
  connect()
  return {
    retry: connect,
    close() {
      stopped = true
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', resume)
      release()
    },
  }
}

export function wsBaseUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return protocol + '//' + window.location.host
}
