import { ClockIcon as Clock } from '@phosphor-icons/react/dist/icons/Clock'
import { GearIcon as Gear } from '@phosphor-icons/react/dist/icons/Gear'
import { MonitorIcon as Monitor } from '@phosphor-icons/react/dist/icons/Monitor'
import { ChartBarIcon as ChartBar } from '@phosphor-icons/react/dist/icons/ChartBar'
import { StackIcon as Stack } from '@phosphor-icons/react/dist/icons/Stack'
import { HouseIcon as House } from '@phosphor-icons/react/dist/icons/House'
import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '../../app/AuthContext'
import { adminPathAllowed } from '../../lib/adminPermissions'
import Inbox from './Inbox'
import DashboardShell from '../../components/DashboardShell'

const groups = [
  [
    'admin.nav.groups.work',
    [
      ['/admin/problems', 'admin.nav.problems'],
      ['/admin/queues', 'admin.nav.queues'],
      ['/admin/bookings', 'booking.title'],
      ['/admin/queue-kiosks', 'queueKiosk.title'],
      ['/admin/cabinets', 'admin.nav.cabinets'],
      ['/admin/users', 'admin.nav.staff'],
    ],
  ],
  [
    'admin.nav.groups.screens',
    [
      ['/admin/tv-screens', 'admin.nav.tvScreens'],
      ['/admin/signage', 'admin.nav.signage'],
    ],
  ],
  [
    'admin.nav.groups.reports',
    [
      ['/admin/daily-report', 'admin.nav.dailyReport'],
      ['/admin/analytics', 'admin.nav.analytics'],
      ['/admin/audit-logs', 'admin.nav.auditLogs'],
    ],
  ],
  ['admin.nav.groups.settings', [['/admin/organization', 'admin.nav.organization']]],
  [
    'admin.nav.attendance',
    [
      ['/admin/attendance', 'admin.nav.attendanceSummary'],
      ['/admin/attendance/departments', 'attendanceDirectory.title'],
      ['/admin/attendance/calendar', 'workforce.calendar'],
      ['/admin/attendance/timesheet', 'workforce.timesheet'],
      ['/admin/attendance/employees', 'admin.nav.attendanceEmployees'],
      ['/admin/attendance/events', 'admin.nav.attendanceEvents'],
      ['/admin/attendance/settings', 'admin.nav.attendanceSettings'],
    ],
  ],
] as const

const icons = {
  'admin.nav.groups.work': Stack,
  'admin.nav.groups.screens': Monitor,
  'admin.nav.groups.reports': ChartBar,
  'admin.nav.groups.settings': Gear,
  'admin.nav.attendance': Clock,
}

function linkClass({ isActive }: { isActive: boolean }): string {
  return isActive ? 'admin-layout__link admin-layout__link--active' : 'admin-layout__link'
}

export default function AdminLayout() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const { user } = useAuth()
  if (!user) return null
  return (
    <DashboardShell banner={user.role === 'org_admin' ? <Inbox /> : null}>
      {adminPathAllowed(user, '/admin') && (
        <NavLink to="/admin" end className={linkClass}>
          <House size={19} aria-hidden />
          {t('admin.nav.home')}
        </NavLink>
      )}
      {groups.map(([title, links]) => {
        const Icon = icons[title]
        const visible = links.filter(([path]) => adminPathAllowed(user, path))
        if (!visible.length) return null
        return (
          <details
            key={title}
            className="admin-layout__nav-group"
            data-hr={title === 'admin.nav.attendance'}
            open={visible.some(([path]) => pathname === path || pathname.startsWith(path + '/'))}
          >
            <summary className="admin-layout__nav-heading">
              <Icon size={19} aria-hidden />
              {t(title)}
            </summary>
            <div className="admin-layout__nav-items">
              {visible.map(([path, label]) => (
                <NavLink key={path} to={path} end={path === '/admin/attendance'} className={linkClass}>
                  {t(label)}
                </NavLink>
              ))}
            </div>
          </details>
        )
      })}
    </DashboardShell>
  )
}
