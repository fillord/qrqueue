import { useEffect, useState } from 'react'

import { ApiError, apiPost } from '../api/client'
import { getTicket } from '../api/public'
import type { TicketDetail } from '../api/types'
import { openReconnectingSocket, wsBaseUrl } from '../lib/reconnectingWebSocket'

export interface UseTicketResult {
  ticket: TicketDetail | null
  loading: boolean
  offline: boolean
  notFound: boolean
  error: string | null
}

/**
 * WS /ws/ticket/:id for live updates (reconnects with exponential backoff —
 * see lib/reconnectingWebSocket), with a REST GET fired on mount and on
 * every (re)connect as a belt-and-suspenders safety net against a missed
 * push. External shape is unchanged from the step-3/4b polling version, so
 * TicketPage didn't need to change at all for this swap.
 */
export function useTicket(ticketId: string | undefined): UseTicketResult {
  const [ticket, setTicket] = useState<TicketDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!ticketId) return undefined

    let cancelled = false
    let revision = 0
    setTicket(null)
    setLoading(true)
    setNotFound(false)
    setError(null)

    async function fetchOnce() {
      const requestRevision = ++revision
      try {
        const data = await getTicket(ticketId as string)
        if (cancelled || requestRevision !== revision) return
        setTicket(data)
        setNotFound(false)
        setError(null)
      } catch (err) {
        if (cancelled || requestRevision !== revision) return
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true)
        } else {
          setError(err instanceof Error ? err.message : 'unknown_error')
        }
      } finally {
        if (!cancelled && requestRevision === revision) setLoading(false)
      }
    }

    // Claim before opening the socket so its handshake carries the new visitor cookie.
    const claim = new URLSearchParams(window.location.hash.slice(1)).get('claim')
    let handle: ReturnType<typeof openReconnectingSocket> | undefined
    function connect() {
      void fetchOnce()
      handle = openReconnectingSocket({
        url: `${wsBaseUrl()}/ws/ticket/${ticketId}`,
        onOpen: () => { setOffline(false); void fetchOnce() },
        onClose: () => setOffline(true),
        onMessage: (data) => {
          if (cancelled) return
          revision += 1
          setTicket(data as TicketDetail)
          setNotFound(false)
          setError(null)
          setLoading(false)
        },
      })
    }
    if (claim) {
      // Defer one microtask to avoid a duplicate POST on a StrictMode remount.
      void Promise.resolve().then(async () => {
        if (cancelled) return
        try {
          await apiPost(`/api/public/tickets/${ticketId}/claim`, { claim_id: claim })
          if (!cancelled) history.replaceState(history.state, '', location.pathname + location.search)
        } catch {
          // Fall back to the standard ownership check and unavailable-ticket view.
        }
        if (!cancelled) connect()
      })
    } else connect()

    return () => {
      cancelled = true
      handle?.close()
    }
  }, [ticketId])

  return { ticket, loading, notFound, error, offline }
}
