import { useTranslation } from 'react-i18next'

export default function AdminAccessPage() {
  const { t } = useTranslation()
  return <section className="admin-page"><h1>{t('adminAccess.title')}</h1><p>{t('adminAccess.noAccess')}</p></section>
}
