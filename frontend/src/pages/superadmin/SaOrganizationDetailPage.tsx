import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { apiGet, apiPatch, apiPost } from '../../api/client'
import type { Control } from '../../api/control'
import { archiveManagedUser, archiveOrganization, restoreOrganization } from '../../api/superadmin'
import type { StaffUser } from '../../api/types'
import Modal from '../../components/Modal'
import ToastStack from '../../components/ToastStack'
import LoadError from '../../components/LoadError'
import { useToasts } from '../../hooks/useToasts'
import { apiErrorMessage } from '../../lib/apiError'
import TermsForm from './TermsForm'
import OrganizationEditModal from './OrganizationEditModal'
import UserFormModal from './UserFormModal'
const AdminTvScreensPage = lazy(() => import('../admin/AdminTvScreensPage'))
const AdminSignagePage = lazy(() => import('../admin/AdminSignagePage'))

export default function SaOrganizationDetailPage() {
  const { t } = useTranslation()
  const { id } = useParams()
  const url = '/api/sa/organizations/' + id
  const navigate = useNavigate()
  const { toasts, push, dismiss } = useToasts()
  const [org, setOrg] = useState<Control>()
  const [failed, fail] = useState(false)
  const [editing, edit] = useState(false)
  const [slug, confirm] = useState<string>()
  const [user, manage] = useState<StaffUser | 'new'>()
  const [tv, setTv] = useState(false)
  const [signage, setSignage] = useState(false)
  const load = () => apiGet<Control>(url).then(setOrg).catch(() => fail(true))
  useEffect(() => { void load() }, [url])

  async function change(action: Promise<unknown>) {
    try {
      await action
      manage(undefined)
      edit(false)
      push(t('billing.saved'))
      await load()
    } catch (err) { push(apiErrorMessage(err, t)) }
  }
  if (failed) return <LoadError retry={() => { fail(false); void load() }} />
  if (!org || org.id !== id) return <div className="spinner" />
  const save = (data: object) => change(apiPatch(url, data))
  const archived = !!org.deleted_at
  return <div className="cp-stack">
    <div className="cp-line">
      <div><Link to="/sa/organizations">{t('admin.saOrganizations.title')}</Link> / {org.slug}
        <h1>{org.name}</h1></div>
      <div className="cp-actions">
        <span className="cp-tag">{t(archived ? 'crud.archived' : org.is_active ? 'admin.users.active' : 'admin.users.inactive')}</span>
        {archived ? <button onClick={() => change(restoreOrganization(id))}>{t('crud.restore')}</button> : <>
          <button onClick={() => edit(true)}>{t('admin.common.edit')}</button>
          <button onClick={() => save({ is_active: !org.is_active })}>{t(org.is_active ? 'control.pause' : 'admin.users.activate')}</button>
          <Link className="cp-notify" to={'/sa/announcements?org=' + id}>{t('control.write')}</Link>
        </>}
      </div>
    </div>
    {!archived && <TermsForm key={JSON.stringify([id,org.plan,org.hr_enabled,org.subscription_status,org.subscription_ends_at,org.limit_overrides,org.feature_overrides])} org={org} save={save} />}
    {!archived && <>
      <details className="dashboard-detail-panel" onToggle={e => setTv(e.currentTarget.open)}>
        <summary>{t('admin.nav.tvScreens')}</summary>
        {tv && <Suspense fallback={<div className="spinner" />}><AdminTvScreensPage organizationId={id} /></Suspense>}
      </details>
      <details className="dashboard-detail-panel" onToggle={e => setSignage(e.currentTarget.open)}>
        <summary>{t('admin.nav.signage')}</summary>
        {signage && <Suspense fallback={<div className="spinner" />}><AdminSignagePage organizationId={id} /></Suspense>}
      </details>
    </>}
    <section className="cp-card">
      <div className="cp-line"><h2>{t('control.users')} · {org.users.length}</h2>
        {!archived && <button onClick={() => manage('new')}>+ {t('control.add')}</button>}</div>
      <div className="cp-scroll"><table className="admin-table--records"><tbody>
        {org.users.map(person => {
          const path = url + '/users/' + person.id
          return <tr key={person.id}>
            <td><b>{person.full_name}</b><small>{person.email}</small></td>
            <td>{t('directory.roles.' + person.role)}</td>
            <td className={person.is_active ? 'cp-green' : 'cp-red'}>{t(person.is_active ? 'admin.users.active' : 'admin.users.inactive')}</td>
            {!archived && <td><div className="cp-actions">
              <button onClick={() => manage(person)}>{t('admin.common.edit')} · {t('control.reset')}</button>
              <button onClick={() => change(apiPatch(path, { is_active: !person.is_active }))}>{t(person.is_active ? 'control.block' : 'admin.users.activate')}</button>
              {person.totp_enabled && <button onClick={() => window.confirm(t('admin.users.resetTotpConfirm',{ name: person.full_name })) && change(apiPatch(path, { reset_totp: true }))}>{t('admin.users.resetTotp')}</button>}
              <button onClick={() => window.confirm(t('crud.archiveUserConfirm',{ name: person.full_name })) && change(archiveManagedUser(person.id))}>{t('crud.archive')}</button>
            </div></td>}
          </tr>
        })}
      </tbody></table></div>
    </section>
    <div className="cp-actions">
      <Link to={'/sa/analytics?organization_id=' + id}>{t('admin.saOrganizations.detail.analytics')}</Link>
      <Link to={'/sa/audit-logs?organization_id=' + id}>{t('admin.saOrganizations.detail.auditLogs')}</Link>
      {!archived && <button className="cp-red" onClick={() => confirm('')}>{t('control.delete')}</button>}
    </div>
    {editing && <OrganizationEditModal initial={org} onSubmit={save} onClose={() => edit(false)} />}
    {user && <UserFormModal organizations={[org]} initial={user === 'new' ? undefined : { ...user, organization_name: org.name }}
      onSubmit={values => change(user === 'new' ? apiPost(url + '/users', values) : apiPatch(url + '/users/' + user.id, values))}
      onClose={() => manage(undefined)} />}
    {slug !== undefined && <Modal title={t('control.delete')} onClose={() => confirm(undefined)}>
      <form className="modal-form" onSubmit={async e => {
        e.preventDefault()
        if (slug !== org.slug) return
        try { await archiveOrganization(id, slug); navigate('/sa/organizations') }
        catch (err) { confirm(undefined); push(apiErrorMessage(err, t)) }
      }}>
        <label className="modal__field">{t('control.confirm', { slug: org.slug })}<input required value={slug} onChange={e => confirm(e.target.value)} /></label>
        <button className="cp-red" disabled={slug !== org.slug}>{t('crud.archive')}</button>
      </form>
    </Modal>}
    <ToastStack toasts={toasts} onDismiss={dismiss} />
  </div>
}
