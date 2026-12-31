import { useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { OrganizationEditPayload } from '../../api/superadmin'
import type { Organization } from '../../api/types'
import Modal from '../../components/Modal'

function toLocalDateTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export default function OrganizationEditModal({ initial, onSubmit, onClose }: {
  initial: Organization;
  onSubmit: (payload: OrganizationEditPayload) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(initial.name)
  const [slug, setSlug] = useState(initial.slug)
  const [hrOverride, setHrOverride] = useState<boolean>()
  const [status, setStatus] = useState(initial.subscription_status ?? 'active')
  const [plan, setPlan] = useState(initial.plan)
  const branding = initial.plan === plan && initial.custom_branding !== undefined
    ? initial.custom_branding : plan !== 'basic'
  const [timezone, setTimezone] = useState(initial.timezone)
  const [language, setLanguage] = useState(initial.default_language)
  const [logoUrl, setLogoUrl] = useState(initial.logo_url ?? '')
  const [brandColor, setBrandColor] = useState(initial.brand_color ?? '')
  const [oneTicketPerOrg, setOneTicketPerOrg] = useState(initial.one_ticket_per_org)
  const [largeVideoUploads, setLargeVideoUploads] = useState(initial.video_large_upload_enabled)
  const [trialEndsAt, setTrialEndsAt] = useState(toLocalDateTime(initial.trial_ends_at))
  const [submitting, setSubmitting] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    try {
      await onSubmit({ name: name.trim(), slug: slug.trim(), plan, subscription_status: status, timezone: timezone.trim(),
        default_language: language, one_ticket_per_org: oneTicketPerOrg,
        ...(branding && { logo_url: logoUrl.trim() || null, brand_color: brandColor.trim() || null }),
        ...(hrOverride !== undefined && { hr_enabled: hrOverride }),
        video_large_upload_enabled: largeVideoUploads,
        ...(trialEndsAt !== toLocalDateTime(initial.trial_ends_at) && {
          trial_ends_at: trialEndsAt ? new Date(trialEndsAt).toISOString() : null,
        }) })
    } finally { setSubmitting(false) }
  }

  return <Modal title={t('crud.editOrganization')} onClose={onClose}>
    <form className="modal-form ob-org-edit" onSubmit={(event) => void submit(event)}>
      <label className="modal__field"><span>{t('admin.saOrganizations.form.name')}</span>
        <input value={name} onChange={(event) => setName(event.target.value)} required /></label>
      <label className="modal__field"><span>{t('admin.saOrganizations.form.slug')}</span>
        <input value={slug} onChange={(event) => setSlug(event.target.value)} required /></label>
      <label className="modal__field"><span>{t('admin.saOrganizations.columns.plan')}</span>
        <select value={plan} onChange={(event) => setPlan(event.target.value as Organization['plan'])}>
          {initial.plan === 'trial' && <option value="trial">{t('admin.saOrganizations.plan.trial')}</option>}
          {(['basic', 'pro', 'enterprise'] as const).map((value) => <option key={value} value={value}>{t(`admin.saOrganizations.plan.${value}`)}</option>)}
        </select></label>
      <label className="modal__field"><span>{t('admin.organization.timezone')}</span>
        <input value={timezone} onChange={(event) => setTimezone(event.target.value)} required /></label>
      <label className="modal__field"><span>{t('billing.status')}</span>
        <select value={status} onChange={e => setStatus(e.target.value as typeof status)}>
          {(['trial', 'active', 'expired'] as const).map(value =>
            <option key={value} value={value}>{t('billing.' + value)}</option>)}
        </select></label>
      <label className="modal__field"><span>{t('crud.trialEndsAt')}</span>
        <input type="datetime-local" value={trialEndsAt} onChange={(event) => setTrialEndsAt(event.target.value)} /></label>
      <label className="modal__field"><span>{t('admin.organization.defaultLanguage')}</span>
        <select value={language} onChange={(event) => setLanguage(event.target.value as Organization['default_language'])}>
          {(['kk', 'ru', 'en'] as const).map((value) => <option key={value} value={value}>{t(`language.${value}`)}</option>)}
        </select></label>
      <label className="modal__field"><span>{t('admin.organization.logoUrl')}</span>
        <input disabled={!branding} value={logoUrl} onChange={(event) => setLogoUrl(event.target.value)} /></label>
      <label className="modal__field"><span>{t('admin.organization.brandColor')}</span>
        <input disabled={!branding} value={brandColor} onChange={(event) => setBrandColor(event.target.value)} placeholder="#008952" /></label>
      <label className="modal__field modal__field--checkbox">
        <input type="checkbox" checked={hrOverride ?? (plan === 'enterprise' && initial.plan !== 'enterprise' || !!initial.hr_enabled)}
          onChange={event => setHrOverride(event.target.checked)} />
        <span>{t('ob.hr')}</span>
      </label>
      <label className="modal__field modal__field--checkbox"><input type="checkbox" checked={oneTicketPerOrg} onChange={(event) => setOneTicketPerOrg(event.target.checked)} />
        <span>{t('admin.organization.oneTicketPerOrg')}</span></label>
      <label className="modal__field modal__field--checkbox"><input type="checkbox" checked={largeVideoUploads} onChange={(event) => setLargeVideoUploads(event.target.checked)} />
        <span>{t('signage.largeVideoUploads')}</span></label>
      <div className="modal__actions"><button type="button" className="modal__cancel" onClick={onClose}>{t('admin.users.form.cancel')}</button>
        <button type="submit" disabled={!name.trim() || !slug.trim() || !timezone.trim() || submitting}>{t('crud.save')}</button></div>
    </form>
  </Modal>
}
