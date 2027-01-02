import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'

import LanguageSwitcher from '../components/LanguageSwitcher'
import QueueMark from '../components/QueueMark'
import { brandStyle, type PageBrand } from './branding'
import { useAuth } from './AuthContext'

const AssistantPet = lazy(() => import('../components/AssistantPet'))

export default function Layout() {
  const { t } = useTranslation()
  const { user, status, logout } = useAuth()
  const navigate = useNavigate()
  const pathname = useLocation().pathname.replace(/\/+$/, '') || '/'
  const isLanding = pathname === '/'

  const work = pathname.startsWith('/operator') || pathname === '/registrar'
  const pass = pathname.startsWith('/t/')

  const scan = pathname === '/q'
  const dashboard = pathname === '/profile' || /^\/(admin|sa)(\/|$)/.test(pathname)
  const [pageBrand, setPageBrand] = useState<PageBrand | null>(null)
  const brand = pageBrand ?? (work || dashboard ? user : null)
  const theme = work ? 'ob-work' : pass ? 'ob-visitor' : scan ? 'ob-scan' : dashboard ? 'ob-console' : isLanding ? 'ob-public' : ''

  const assistant = !isLanding && !work && !pass && !scan && status === 'authenticated' && user?.assistant_enabled && (
    <Suspense fallback={null}>
      <AssistantPet user={user} />
    </Suspense>
  )

  async function handleLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  if (['/login', '/privacy', '/terms'].includes(pathname)) {
    return <main className="app-shell ob-public"><Outlet /></main>
  }

  return (
    <div className={`app-shell ${theme}`} style={brandStyle(brand)}>
      <header className={`app-header${isLanding ? ' app-header--landing' : ''}`}>
        <Link
          className="app-header__brand"
          to="/"
          aria-label={scan ? pageBrand?.organization_name : `OmniBook — ${t('app.title')}`}
        >
          <span className="app-header__brand-mark" aria-hidden="true">
            <QueueMark logo={brand?.logo_url} />
          </span>
          <span className="app-header__brand-name">
            {scan && pageBrand?.organization_name ? (
              pageBrand.organization_name
            ) : (
              <>
                omni<span>book</span>
              </>
            )}
          </span>
        </Link>
        {isLanding && (
          <nav className="app-header__landing-nav" aria-label={t('dashboard.navigation')}>
            <a href="#how-it-works">{t('landing.hero.ctaSecondary')}</a>
            <a href="#segments">{t('landing.segments.title')}</a>
          </nav>
        )}
        <div className="app-header__right">
          {dashboard && assistant}
          {!scan && status === 'authenticated' && user && (
            <div className="app-header__auth">
              <div id="admin-notices" />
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
        <Outlet context={setPageBrand} />
      </main>
      {!dashboard && assistant}
    </div>
  )
}
