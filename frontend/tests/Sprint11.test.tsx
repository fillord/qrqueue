import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/app/i18n'
import { openReconnectingSocket, reconnectDelay } from '../src/lib/reconnectingWebSocket'
import ConnectionNotice from '../src/components/ConnectionNotice'
import LegalPage from '../src/pages/legal/LegalPage'
import { apiPost } from '../src/api/client'
import { waitMessage } from '../src/lib/waitMessage'

afterEach(()=>{ cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

it('caps retries with jitter',()=>{
  expect([0,1,2,3,4,5,6].map(i=>reconnectDelay(i,1))).toEqual([1000,2000,4000,8000,15000,30000,30000])
  expect(reconnectDelay(2,0)).toBeLessThan(4000)
})
it('resyncs after retry, online and foreground and ignores stale sockets',()=>{
  vi.useFakeTimers()
  const sockets: Fake[] = []
  class Fake {
    constructor(){ sockets.push(this) }
    onopen = vi.fn()
    onclose = vi.fn()
    close = vi.fn()
  }
  vi.stubGlobal('WebSocket', Fake)
  const resync=vi.fn(), lost=vi.fn()
  const client=openReconnectingSocket({url:'ws://localhost/',onOpen:resync,onClose:lost,onMessage:vi.fn()})
  try {
    sockets[0].onopen()
    sockets[0].onclose()
    vi.advanceTimersByTime(1000)
    sockets[1].onopen()
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    sockets[2].onopen()
    document.dispatchEvent(new Event('visibilitychange'))
    sockets[3].onopen()
    sockets[2].onopen()
    expect(resync).toHaveBeenCalledTimes(4)
    expect(lost).toHaveBeenCalledTimes(2)
  } finally {client.close()}
  window.dispatchEvent(new Event('online'))
  expect(sockets).toHaveLength(4)
})
it('offers a manual operator retry and a compact visitor indicator',async()=>{
  await i18n.changeLanguage('ru')
  const retry=vi.fn()
  const {rerender}=render(<ConnectionNotice retry={retry}/>)
  fireEvent.click(screen.getByText('Обновить'))
  expect(retry).toHaveBeenCalledOnce()
  rerender(<ConnectionNotice/>)
  expect(screen.getByRole('status').textContent).toContain('Переподключение')
})
it.each(['privacy','terms'] as const)('renders %s in all languages',async page=>{
  for(const locale of ['ru','kk','en']){
    await i18n.changeLanguage(locale)
    render(<MemoryRouter><LegalPage page={page}/></MemoryRouter>)
    expect(screen.getByRole('heading',{level:1}).textContent).toBe(i18n.t('legal.'+page))
    expect(screen.getByText('support@omni-book.site')).toBeTruthy()
    cleanup()
  }
})
it('reads Retry-After and renders seconds in each language',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({detail:'Too many requests',code:'rate_limited',retry_after:41},{status:429,headers:{'Retry-After':'41'}})))
  await expect(apiPost('/api/auth/login')).rejects.toMatchObject({code:'rate_limited',retryAfter:41})
  for(const lang of ['ru','kk','en']) expect(waitMessage(lang,41)).toContain('41')
})
