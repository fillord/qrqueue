import { useTranslation } from 'react-i18next'
import './connection.css'

const labels = {
  ru: ['Переподключение…', 'Нет связи с сервером — переподключение…', 'Обновить'],
  kk: ['Қайта қосылуда…', 'Сервермен байланыс үзілді. Қайта қосылуда…', 'Жаңарту'],
  en: ['Reconnecting…', 'Server connection lost. Reconnecting…', 'Refresh'],
}

export default function ConnectionNotice({ retry }: {retry?: () => void}) {
  const {i18n} = useTranslation()
  const [short, long, refresh] = labels[i18n.language as keyof typeof labels] ?? labels.ru
  return <div role="status" className={'ob-connection ' + (retry ? 'ob-retry' : 'ob-badge')}>
    {retry ? long : short}
    {retry && <button type="button" onClick={retry}>{refresh}</button>}
  </div>
}
