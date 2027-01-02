import LegalLinks from '../../components/LegalLinks'
import { waitMessage } from '../../lib/waitMessage'
import Lock from './Lock'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import QRCode from 'qrcode'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { ApiError } from '../../api/client'
import type { TotpSetup } from '../../api/types'
import { useAuth } from '../../app/AuthContext'
import { roleHome } from '../../app/roleHome'

import QueueMark from '../../components/QueueMark'
import LanguageSwitcher from '../../components/LanguageSwitcher'
import './login.css'

function LoginHeader() {
  return (
    <header className="login-form__header">
      <Link className="app-header__brand" to="/" aria-label="OmniBook">
        <QueueMark />
        <span className="app-header__brand-name">omni<span>book</span></span>
      </Link>
      <LanguageSwitcher />
    </header>
  )
}

const KNOWN_ERRORS = [
  'invalid_credentials',
  'organization_inactive',
  'rate_limited',
  'invalid_totp',
  'totp_expired',
  'unknown_error',
] as const
type LoginErrorCode = (typeof KNOWN_ERRORS)[number]

function toErrorCode(err: unknown): LoginErrorCode {
  if (err instanceof ApiError) {
    if ((KNOWN_ERRORS as readonly string[]).includes(err.code)) return err.code as LoginErrorCode
    if (err.status === 401) return 'invalid_credentials'
    if (err.status === 429) return 'rate_limited'
  }
  return 'unknown_error'
}

/** Enrollment: the authenticator app scans the otpauth QR (or the secret is
 * typed by hand); nothing is saved server-side until a code is confirmed. */
function TotpSetupBlock({ setup }: { setup: TotpSetup }) {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (canvasRef.current) void QRCode.toCanvas(canvasRef.current, setup.otpauth_uri, { width: 200, margin: 1 })
  }, [setup.otpauth_uri])

  return (
    <div className="login-form__totp-setup">
      <p>{t('login.totp.setupHint')}</p>
      <canvas ref={canvasRef} className="login-form__totp-qr" />
      <p className="login-form__totp-secret">
        <span>{t('login.totp.secret')}</span>
        <code>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
      </p>
    </div>
  )
}

function Otp({ code, change }: { code: string; change: (value: string) => void }) {
  const { t } = useTranslation()
  const cells = useRef<(HTMLInputElement | null)[]>([])
  function write(index: number, input: string) {
    const value = input.replace(/\D/g, '').slice(0, 6)
    if (input && !value) return
    const start = value.length === 6 ? 0 : Math.min(index, code.length)
    change((code.slice(0, start) + value + code.slice(start + (value.length || 1))).slice(0, 6))
    cells.current[Math.min(5, start + value.length)]?.focus()
  }
  return <div className="vault-otp">
    {Array.from({length:6}, (_,i) => <input key={i} ref={el=>{cells.current[i]=el}}
      autoComplete={i ? 'off' : 'one-time-code'} inputMode="numeric" autoFocus={!i}
      aria-label={t('login.totp.code') + ' ' + (i+1)} value={code[i] ?? ''}
      onFocus={e=>e.target.select()} onClick={e=>e.currentTarget.select()}
      onPaste={e=>{e.preventDefault(); write(i, e.clipboardData.getData('text'))}}
      onKeyDown={e=>{
        if(e.key==='Backspace'){
          e.preventDefault()
          write(code[i] ? i : Math.max(0,i-1), '')
        }
      }}
      onChange={e=>write(i,e.target.value.length === 2 && code[i] ? e.target.value.slice(-1) : e.target.value)} />)}
  </div>
}

export default function LoginPage() {
  const { t, i18n } = useTranslation()
  const [seconds, setSeconds] = useState(60)
  const { login, completeTotp, status, user } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [code, setCode] = useState('')
  const [step, setStep] = useState<{ setup: TotpSetup | null; reason?: string | null } | null>(null)
  const [error, setError] = useState<LoginErrorCode | null>(null)
  const [busy, setBusy] = useState(false)
  const [destination, setDestination] = useState('')
  const opening = !!destination
  const [open, setOpen] = useState(false)
  const markOpened = useCallback(() => setOpen(true), [])
  const progress = step ? code.length : Math.min(2,email.length/5) + Math.min(4,password.length/2)

  useEffect(() => {
    if (!destination && !busy && status === 'authenticated' && user) {
      navigate(roleHome(user.role), { replace: true })
    }
  }, [destination, busy, status, user, navigate])

  function back() {
    setStep(null)
    setCode('')
    setError(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || opening || (step && code.length !== 6)) return
    setBusy(true)
    setError(null)
    try {
      if (step) {
        setDestination(roleHome((await completeTotp(code)).role))
      } else {
        const outcome = await login(email, password)
        if (outcome.kind === 'totp') {
          setPassword('')
          setVisible(false)
          setStep(outcome)
        } else setDestination(roleHome(outcome.user.role))
      }
    } catch (err) {
      if (err instanceof ApiError) setSeconds(err.retryAfter ?? 60)
      const reason = toErrorCode(err)
      if (reason === 'totp_expired') back()
      setError(reason)
      setCode('')
      document.querySelector<HTMLInputElement>('.vault-otp input')?.focus()
    } finally {
      setBusy(false)
    }
  }

  return <div className="login-page">
    <div className="vault-card" data-open={open}>
      <LoginHeader />
      <div className="vault-grid">
        <div className="vault-stage">
          <Lock progress={opening ? 6 : progress} open={opening} onOpened={markOpened} error={!!error}
            onFinish={()=>navigate(destination,{replace:true})}/>
          <span role="status">{t(open ? 'trust.open' : 'trust.locked')}</span>
        </div>
        <form className="vault-form" aria-busy={busy} onSubmit={submit}>
          <h1>{t(step ? step.setup ? 'login.totp.setupTitle' : 'login.totp.title' : 'login.title')}</h1>
          {step ? <>
            {step.setup ? <TotpSetupBlock setup={step.setup}/> :
              <p>{t(step.reason === 'new_ip' ? 'trust.new_ip' : 'trust.new_device')}</p>}
            <Otp code={code} change={value=>{setCode(value);setError(null)}}/>
          </> : <>
            <label>{t('login.email')}
              <input type="email" placeholder="name@example.com" value={email} autoComplete="username"
                onChange={e=>{setEmail(e.target.value);setError(null)}} required/>
            </label>
            <div className="vault-password">
              <label>{t('login.password')}
                <input type={visible ? 'text':'password'} value={password} placeholder="••••••••"
                  onChange={e=>{setPassword(e.target.value);setError(null)}} autoComplete="current-password" required/>
              </label>
              <button type="button" aria-label={t(visible?'trust.hide':'trust.show')} onClick={()=>setVisible(!visible)}>
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M2 12Q12-3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>
                  {visible && <path d="M3 3L21 21"/>}
                </svg>
              </button>
            </div>
          </>}
          {error && <p className="login-form__error" role="alert">{error === 'rate_limited' ? waitMessage(i18n.language, seconds) : t(`login.errors.${error}`)}</p>}
          <button className="vault-action" type="submit" disabled={busy || opening || !!step && code.length!==6}>
            {t(open?'trust.welcome':busy?'login.submitting':step?'login.totp.submit':'login.submit')}
          </button>
          {step && <div className="vault-meta">
            <p>{t('trust.notice')}</p>
            <button type="button" disabled={busy || opening} onClick={back}>{t('login.totp.back')}</button>
          </div>}
        </form>
      </div>
      <LegalLinks/>
    </div>
  </div>
}
