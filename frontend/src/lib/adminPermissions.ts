import type { AdminModule, User } from '../api/types'

export const ADMIN_MODULES: AdminModule[] = ['attendance', 'tv', 'queues']
type Principal = Pick<User, 'role' | 'admin_modules' | 'hr_enabled'>

export function hasModule(user: Principal, module: AdminModule): boolean {
  return user.role === 'superadmin' || (user.role === 'org_admin' && (user.admin_modules ?? ADMIN_MODULES).includes(module))
}

export function isFullAdmin(user: Principal): boolean {
  return ADMIN_MODULES.every((module) => hasModule(user, module))
}

export function adminPathAllowed(user: Principal, path: string): boolean {
  if (user.role !== 'org_admin') return true
  if (path === '/profile' || path === '/admin/access') return true
  if (/^\/admin\/attendance(\/|$)/.test(path)) return user.hr_enabled !== false && hasModule(user, 'attendance')
  if (/^\/admin\/(bookings|queues|queue-kiosks|cabinets|users|daily-report|analytics)(\/|$)/.test(path)) return hasModule(user, 'queues')
  if (path === '/admin/tv-screens' || path.startsWith('/tv/preview/')) return hasModule(user, 'tv') || hasModule(user, 'queues')
  if (path === '/admin/signage') return hasModule(user, 'tv')
  return isFullAdmin(user)
}

export function adminHome(user: Principal): string {
  if (isFullAdmin(user)) return '/admin'
  if (user.hr_enabled !== false && hasModule(user, 'attendance')) return '/admin/attendance'
  if (hasModule(user, 'queues')) return '/admin/queues'
  if (hasModule(user, 'tv')) return '/admin/tv-screens'
  return '/admin/access'
}
