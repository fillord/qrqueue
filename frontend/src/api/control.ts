import type { Organization, StaffUser } from './types'

export const resources = ['queues', 'cabinets', 'operators', 'tv_screens'] as const
export const modules = ['custom_branding', 'kiosk', 'advanced_analytics', 'telegram_digest', 'qr_poster', 'tv_voice_studio', 'online_booking'] as const
export type Feature = typeof modules[number]
type Resource = typeof resources[number]
export type Limits = Record<`max_${Resource}`, number | null>
export type Features = Record<Exclude<Feature, 'kiosk'> | 'kiosk_enabled', boolean>
export const flag = (key: Feature) => key === 'kiosk' ? 'kiosk_enabled' : key
export const resourceLabel = (key: Resource) => (key === 'operators' || key === 'cabinets' ? 'control.' : 'billing.') + key
export interface Terms {
  plan: Organization['plan']
  subscription_status: NonNullable<Organization['subscription_status']>
  subscription_ends_at: string | null
  usage: Record<Resource, number>
  limits: Limits
  features: Features
  hr_enabled: boolean
  has_custom_overrides: boolean
}
export type Control = Organization & Terms & {
  limit_overrides: Partial<Limits> | null
  feature_overrides: Partial<Record<Feature, boolean | null>> | null
  plans: Record<Organization['plan'], Limits & Features>
  users: StaffUser[]
  hr: { departments: number; employees: number; kiosks: number }
}
export interface Notice {
  id: string
  severity: 'info' | 'warning' | 'critical'
  title: string
  body: string
  expires_at: string | null
  created_at: string
}
