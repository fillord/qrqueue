import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '../../app/AuthContext'
import { adminPathAllowed } from '../../lib/adminPermissions'
import DashboardShell from '../../components/DashboardShell'

const groups = [
  ['admin.nav.attendance', [
    ['/admin/attendance', 'admin.nav.attendanceSummary'],
    ['/admin/attendance/departments', 'attendanceDirectory.title'],
    ['/admin/attendance/calendar', 'workforce.calendar'],
    ['/admin/attendance/timesheet', 'workforce.timesheet'],
    ['/admin/attendance/employees', 'admin.nav.attendanceEmployees'],
    ['/admin/attendance/events', 'admin.nav.attendanceEvents'],
    ['/admin/attendance/settings', 'admin.nav.attendanceSettings'],
  ]],
  ['admin.nav.groups.work', [
    ['/admin/problems', 'admin.nav.problems'], ['/admin/queues', 'admin.nav.queues'],
    ['/admin/queue-kiosks', 'queueKiosk.title'], ['/admin/cabinets', 'admin.nav.cabinets'],
    ['/admin/users', 'admin.nav.staff'],
  ]],
  ['admin.nav.groups.screens', [
    ['/admin/tv-screens', 'admin.nav.tvScreens'], ['/admin/signage', 'admin.nav.signage'],
  ]],
  ['admin.nav.groups.reports', [
    ['/admin/daily-report', 'admin.nav.dailyReport'], ['/admin/analytics', 'admin.nav.analytics'],
    ['/admin/audit-logs', 'admin.nav.auditLogs'],
  ]],
  ['admin.nav.groups.settings', [['/admin/organization', 'admin.nav.organization']]],
] as const

function linkClass({ isActive }: { isActive: boolean }): string {
  return isActive ? 'admin-layout__link admin-layout__link--active' : 'admin-layout__link'
}

export default function AdminLayout() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const { user } = useAuth()
  if (!user) return null
  return <DashboardShell>
    {adminPathAllowed(user, '/admin') && <NavLink to="/admin" end className={linkClass}>{t('admin.nav.home')}</NavLink>}
    {groups.map(([title, links]) => {
      const visible = links.filter(([path]) => adminPathAllowed(user, path))
      if (!visible.length) return null
      return <details key={title} className="admin-layout__nav-group"
        open={visible.some(([path]) => pathname === path || pathname.startsWith(path + '/'))}>
        <summary className="admin-layout__nav-heading">{t(title)}</summary>
        <div className="admin-layout__nav-items">{visible.map(([path, label]) =>
          <NavLink key={path} to={path} end={path === '/admin/attendance'} className={linkClass}>{t(label)}</NavLink>
        )}</div>
      </details>
    })}
  </DashboardShell>
}
