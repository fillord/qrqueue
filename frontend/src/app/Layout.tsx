import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'

import LanguageSwitcher from '../components/LanguageSwitcher'
import QueueMark from '../components/QueueMark'
import { useAuth } from './AuthContext'

const AssistantPet = lazy(() => import('../components/AssistantPet'))

export default function Layout() {
  const { t } = useTranslation()
  const { user, status, logout } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isLanding = pathname === '/'

  const work = pathname.startsWith('/operator') || pathname === '/registrar'
  const pass = pathname.startsWith('/t/')

  async function handleLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className={`app-shell${work ? ' ob-work' : pass ? ' ob-visitor' : ''}`}>
      <header className={`app-header${isLanding ? ' app-header--landing' : ''}`}>
        <Link className="app-header__brand" to="/" aria-label={`OmniBook — ${t('app.title')}`}>
          <span className="app-header__brand-mark" aria-hidden="true">
            <QueueMark />
          </span>
          <span className="app-header__brand-name">
            omni<span>book</span>
          </span>
        </Link>
        {isLanding && (
          <nav className="app-header__landing-nav" aria-label={t('dashboard.navigation')}>
            <a href="#how-it-works">{t('landing.hero.ctaSecondary')}</a>
            <a href="#cta-form">{t('landing.segments.title')}</a>
          </nav>
        )}
        <div className="app-header__right">
          {status === 'authenticated' && user && (
            <div className="app-header__auth">
              <Link className="app-header__profile" to="/profile" aria-label={t('profile.open')}>
                <span className="app-header__avatar" aria-hidden="true">
                  {user.has_photo ? (
                    <img src={`/api/auth/me/photo?v=${user.photo_revision}`} alt="" />
                  ) : (
                    user.full_name.trim().slice(0, 1).toLocaleUpperCase()
                  )}
                </span>
                <span className="app-header__user">{user.full_name}</span>
              </Link>
              <button type="button" onClick={() => void handleLogout()}>
                {t('auth.logout')}
              </button>
            </div>
          )}
          {isLanding && status !== 'authenticated' && (
            <Link className="app-header__staff-link" to="/login">
              {t('landing.footer.staffLogin')}
            </Link>
          )}
          <LanguageSwitcher />
        </div>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
      {!work && !pass && status === 'authenticated' && user?.assistant_enabled && (
        <Suspense fallback={null}>
          <AssistantPet user={user} />
        </Suspense>
      )}
    </div>
  )
}
