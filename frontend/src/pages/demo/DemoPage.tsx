import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Bank, BellRinging, Buildings, Desktop, DeviceMobile, Headset, Hospital, ArrowCounterClockwise } from '@phosphor-icons/react'
import LanguageSwitcher from '../../components/LanguageSwitcher'
import QueueMark from '../../components/QueueMark'
import { BoardingPass } from '../ticket/TicketPage'
import type { TicketDetail } from '../../api/types'
import { copy } from './copy'
import './demo.css'

const sectors = [Hospital, Buildings, Bank]
const panels = [Headset, DeviceMobile, Desktop]
const rooms = [[104, 205, 112], [3, 7, 12], [1, 4, 8]]

function initial() {
  return {
    waiting: [42, 43, 44, 45], mine: 44, last: 45, active: 0, recent: 41, previous: 40,
    status: 'waiting' as TicketDetail['status'], started: null as string | null, rating: null as number | null,
  }
}

export default function DemoPage() {
  const { i18n, t } = useTranslation()
  const text = copy[i18n.language as keyof typeof copy] ?? copy.ru
  const [sector, setSector] = useState(0)
  const [service, setService] = useState(0)
  const [tab, setTab] = useState(0)
  const [ask, setAsk] = useState(false)
  const [state, setState] = useState(initial)
  const { waiting, active, mine, recent, previous, status } = state
  const ahead = waiting.indexOf(mine)
  const services = text.services[sector]
  const room = rooms[sector][service]
  const roomLabel = t(sector === 0 ? 'ob.room' : 'visitor.window')
  const format = (n: number) => n ? 'ABC'[service] + '-' + String(n).padStart(3, '0') : '—'
  const ended = ['served', 'left', 'no_show'].includes(status)
  const ticket: TicketDetail = {
    id: String(mine), queue_id: sector ? 'window' : 'room', created_at: '', display_number: format(mine),
    queue_name: services[service], organization_name: text.sectors[sector], queue_status: 'open',
    now_serving: active ? format(active) : null, position: ahead < 0 ? null : ahead + 1, status,
    estimated_wait_seconds: ahead > 0 ? ahead * 240 : null, rating: state.rating, next_ticket_id: null,
    started_at: state.started, cabinet: active === mine ? { id: String(room), label: String(room) } : null,
  }

  function reset() {
    setState(initial())
    setAsk(false)
  }

  function call() {
    const [next, ...rest] = waiting
    if (!next) return
    setState({ ...state, waiting: rest, active: next, previous: recent, recent: next,
      status: next === mine ? 'called' : status })
  }

  function complete(outcome: 'served' | 'no_show') {
    setAsk(false)
    setState({ ...state, active: 0, status: active === mine ? outcome : status })
  }

  function add() {
    const n = state.last + 1
    setState({ ...state, waiting: [...waiting, n], last: n,
      ...(ended && { mine: n, status: 'waiting' as const, started: null, rating: null }) })
  }

  const badges = [waiting.length, ahead === 1 ? '1' : active === mine ? '!' : '', format(recent)]
  return <main className="sandbox ob-visitor">
    <header className="sandbox-nav">
      <Link to="/"><QueueMark />omnibook</Link>
      <LanguageSwitcher />
    </header>
    <div className="sandbox-body">
      <div className="sandbox-intro">
        <div><h1>{text.title}</h1><p>{text.intro}</p></div>
        <div className="sandbox-sectors">
          {sectors.map((Icon, i) => <button key={i} aria-pressed={i === sector}
            onClick={() => { setSector(i); setService(0); reset() }}><Icon size={19} />{text.sectors[i]}</button>)}
        </div>
      </div>
      <div className="sandbox-tabs">
        {text.panels.map((title, i) => <button key={i} aria-pressed={tab === i} onClick={() => setTab(i)}>
          {title} {badges[i] !== '' && <b>{badges[i]}</b>}
        </button>)}
      </div>
      <div className="sandbox-grid">
        {panels.map((Icon, i) => <section key={i} className="sandbox-panel" data-open={tab === i} aria-label={text.panels[i]}>
          <h2><Icon size={21} />{text.panels[i]}</h2>
          {i === 0 && <>
            <div className="sandbox-card sandbox-console">
              <div className="sandbox-row">
                <select aria-label={t('ob.queue')} value={service} onChange={e => { setService(Number(e.target.value)); reset() }}>
                  {services.map((label, n) => <option value={n} key={n}>{label}</option>)}
                </select>
                <span>{roomLabel} {room}</span>
              </div>
              <p>{active ? text.current : text.later}</p>
              <strong>{format(active || waiting[0])}</strong>
              {ask ? <div className="sandbox-check">
                <p>{text.sure} {format(active)}?</p>
                <button onClick={() => setAsk(false)}>{text.cancel}</button>
                <button className="sandbox-red" onClick={() => complete('no_show')}>{text.missed}</button>
              </div> : <>
                <button className="sandbox-primary" disabled={!active && !waiting.length}
                  onClick={() => active ? complete('served') : call()}>{active ? text.finish : text.next}</button>
                {active !== 0 && <button className="sandbox-red" onClick={() => setAsk(true)}>{text.missed}</button>}
              </>}
            </div>
            <div className="sandbox-card sandbox-list">
              <div className="sandbox-row"><b>{text.waiting} · {waiting.length}</b><button onClick={add}>+ {text.add}</button></div>
              {waiting.length === 0 && <p>{text.empty}</p>}
              {waiting.map((n, j) => <div className="sandbox-person" key={n} data-mine={n === mine}>
                <span>{j + 1}</span><b>{format(n)}</b>{n === mine && <small>{text.yours}</small>}
              </div>)}
            </div>
          </>}
          {i === 1 && <div className="sandbox-phone">
            <BoardingPass key={sector + '-' + service + '-' + mine} demo ticket={ticket} submitting={false} error={null}
              onConfirm={() => setState({ ...state, status: 'serving', started: new Date().toISOString() })}
              onLeave={() => { setAsk(false); setState({ ...state, status: 'left', active: active === mine ? 0 : active,
                waiting: waiting.filter(n => n !== mine) }) }}
              onRated={rated => setState(last => ({ ...last, rating: rated.rating }))} />
            {(ahead === 1 || status === 'called') && <div className="sandbox-alert" role="status">
              <BellRinging size={22} weight="fill" /><div><b>OmniBook · Telegram</b><br />
                {ahead === 1 ? text.notice : text.ready + ' · ' + roomLabel + ' ' + room}</div>
            </div>}
          </div>}
          {i === 2 && <>
            <div className="sandbox-tv">
              <div className="sandbox-row"><b><QueueMark /> {text.sectors[sector]}</b><time>09:41</time></div>
              <p>{text.current}</p>
              <strong>{format(recent)} <span>→</span> <em>{room}</em></strong>
              <p>{text.previous} · {format(previous)} → {room}</p>
              <div className="sandbox-sheet">{services.map((label,j) => <div key={j}>
                {label}<b>{j === service ? waiting.length : [4, 6, 2][j]}</b>
              </div>)}</div>
            </div>
            <div className="sandbox-card sandbox-guide">
              <b>{text.hint}</b>
              {text.steps.map((step,j) => <p key={j} data-done={[ahead < 0 && status !== 'left', !!state.started, !!state.rating][j]}>
                <span>{j + 1}</span>{step}</p>)}
            </div>
          </>}
        </section>)}
      </div>
      <footer>
        <button onClick={reset}><ArrowCounterClockwise size={18} />{text.reset}</button>
        <Link to="/#request">{text.pilot} →</Link>
      </footer>
    </div>
  </main>
}
