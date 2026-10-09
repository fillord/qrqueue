import { useTranslation } from 'react-i18next'
import type { AdminModule } from '../api/types'
import { ADMIN_MODULES } from '../lib/adminPermissions'

export default function AdminModuleFields({ value, onChange, disabled = false }: {
  value: AdminModule[]; onChange: (value: AdminModule[]) => void; disabled?: boolean
}) {
  const { t } = useTranslation()
  return <fieldset className="admin-module-fields" disabled={disabled}>
    <legend>{t('adminAccess.title')}</legend>
    <p>{t('adminAccess.hint')}</p>
    {ADMIN_MODULES.map((module) => <label key={module}>
      <input type="checkbox" checked={value.includes(module)} onChange={() => onChange(
        ADMIN_MODULES.filter((item) => item === module ? !value.includes(item) : value.includes(item))
      )} /><span>{t(`adminAccess.${module}`)}</span>
    </label>)}
    <small>{t('adminAccess.full')}</small>
    <small>{t('adminAccess.revoke')}</small>
  </fieldset>
}
