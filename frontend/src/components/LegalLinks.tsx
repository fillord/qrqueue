import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import './legalLinks.css'

export default function LegalLinks() {
  const {t} = useTranslation()
  return <div className="ob-legal-links">
    <Link to="/privacy">{t('legal.privacy')}</Link>
    <Link to="/terms">{t('legal.terms')}</Link>
  </div>
}
