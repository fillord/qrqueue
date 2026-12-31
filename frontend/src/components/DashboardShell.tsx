import { useEffect, useState, type ReactNode } from 'react'
import { ListIcon as List } from '@phosphor-icons/react/dist/icons/List'
import { SidebarSimpleIcon as SidebarSimple } from '@phosphor-icons/react/dist/icons/SidebarSimple'
import { useTranslation } from 'react-i18next'
import { Outlet, useLocation } from 'react-router-dom'
import './dashboard.css'

const MENU_STORAGE_KEY = 'queue.dashboard.menuOpen'
const MOBILE = '(max-width: 900px)'

function initialMenuOpen(): boolean {
  try {
    return window.localStorage.getItem(MENU_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export default function DashboardShell({ children, banner }: { children: ReactNode; banner?: ReactNode }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const [desktopOpen, setDesktopOpen] = useState(initialMenuOpen)
  const [mobile, setMobile] = useState(() => window.matchMedia?.(MOBILE).matches ?? false)
  const [expanded, setExpanded] = useState(false)
  const menuOpen = mobile ? expanded : desktopOpen

  useEffect(() => {
    const query = window.matchMedia?.(MOBILE)
    const resize = () => {
      setMobile(query.matches)
      setExpanded(false)
    }
    query?.addEventListener?.('change', resize)
    return () => query?.removeEventListener?.('change', resize)
  }, [])
  useEffect(() => setExpanded(false), [pathname])
  useEffect(() => {
    try {
      window.localStorage.setItem(MENU_STORAGE_KEY, String(desktopOpen))
    } catch {
      /* Navigation works without local storage. */
    }
  }, [desktopOpen])

  const toggle = (
    <button
      type="button"
      className="admin-layout__menu-toggle"
      aria-controls="dashboard-navigation"
      aria-expanded={menuOpen}
      onClick={() => (mobile ? setExpanded(!expanded) : setDesktopOpen(!desktopOpen))}
    >
      {mobile ? <List size={18} aria-hidden /> : <SidebarSimple size={18} aria-hidden />}
      {t(menuOpen ? 'dashboard.hideMenu' : 'dashboard.showMenu')}
    </button>
  )
  return (
    <div
      className="admin-layout"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setExpanded(false)
      }}
    >
      {mobile && toggle}
      <nav
        id="dashboard-navigation"
        className="admin-layout__sidebar"
        aria-label={t('dashboard.navigation')}
        hidden={!menuOpen}
      >
        {children}
        {!mobile && menuOpen && toggle}
      </nav>
      <div className="admin-layout__content">
        {!mobile && !menuOpen && toggle}
        {banner}
        <Outlet />
      </div>
    </div>
  )
}
