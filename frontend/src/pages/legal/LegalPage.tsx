import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import LanguageSwitcher from '../../components/LanguageSwitcher'
import QueueMark from '../../components/QueueMark'
import LegalLinks from '../../components/LegalLinks'
import './legal.css'

const texts = {
  ru: {
    law: 'Закон Республики Казахстан № 94-V «О персональных данных и их защите»',
    contact: 'Поддержка',
    privacy: [
      ['Кто работает с данными', 'Организация, которую вы выбрали, определяет цели записи и обслуживания. OmniBook Queue обеспечивает техническую работу сервиса. По вопросам обработки обратитесь в эту организацию или в поддержку.'],
      ['Онлайн-запись', 'Мы используем имя, выбранную услугу, дату и время, код и статус брони, а также телефон и заметку, если вы их указали. Это нужно для резервирования времени, отмены и выдачи талона. При подтверждении сохраняется время согласия. Не указывайте диагнозы, ИИН или платёжные данные в заметке.'],
      ['Электронная очередь', 'Идентификатор браузера, номер талона, очередь, кабинет и время событий нужны для показа места и вызова. На табло отображаются номер и место обслуживания. При подключении уведомлений используются данные подписки Push или идентификатор чата Telegram. Для проверки зоны обслуживания могут потребоваться координаты.'],
      ['Безопасность и учёт времени', 'Сервис использует IP, данные браузера и файлы cookie для авторизации и ограничения запросов. Доверие к устройству действует до 30 дней. В модуле HR работодатель может обрабатывать имя, отдел, график, отметки присутствия и, при включённой проверке, координаты, фото и биометрические шаблоны лица. Согласие на запись не распространяется на HR.'],
      ['Доступ и передача', 'Доступ ограничивается задачами уполномоченных сотрудников. При выборе внешнего канала данные уведомления передаются его поставщику. Возможна трансграничная передача. До подключения уточните у организации получателей и основания передачи. Контакты посетителей не предназначены для публикации.'],
      ['Срок хранения', 'Данные хранятся до достижения цели обработки, если иной срок не установлен законодательством. Сроки хранения кадровых документов уточняйте у работодателя. Привязка чата к талону действует до 24 часов.'],
      ['Ваши права', 'Вы можете запросить сведения об обработке, уточнение, блокирование или уничтожение данных на законных основаниях и обжаловать нарушение. Для отзыва согласия направьте организации подтверждаемое обращение, указав услугу и дату. Отзыв может быть ограничен законом или неисполненным обязательством. Не отправляйте пароли и ссылки управления бронью.'],
    ],
    terms: [
      ['Сервис', 'OmniBook Queue помогает выбрать услугу, записаться, получить талон и отслеживать вызов. За расписание, правила приёма и саму услугу отвечает выбранная организация.'],
      ['Бронь и талон', 'Указывайте достоверные данные и оформляйте запись для себя или лица, которое вы вправе представлять. Следуйте инструкциям в карточке брони. Если планы изменились, отмените запись. Время ожидания приблизительное.'],
      ['Правила использования', 'Храните ссылку на бронь и коды входа в тайне. Не создавайте фиктивные записи, не обходите ограничения и не пытайтесь получить чужие данные. При злоупотреблениях доступ может быть ограничен.'],
      ['Перерывы связи', 'Уведомления и обновления зависят от сети и устройства. Если информация устарела, обновите страницу или обратитесь к сотруднику. Перед повторным запросом проверьте, не выдан ли уже талон.'],
      ['Обращения', 'По вопросам обслуживания обращайтесь в организацию, по техническим вопросам — в поддержку. Применяется законодательство Республики Казахстан. Соглашение не ограничивает предусмотренные законом права пользователя.'],
    ],
  },
  kk: {
    law: 'Қазақстан Республикасының «Дербес деректер және оларды қорғау туралы» № 94-V Заңы',
    contact: 'Қолдау қызметі',
    privacy: [
      ['Деректерді кім өңдейді', 'Таңдаған ұйымыңыз жазылу мен қызмет көрсетудің мақсаттарын анықтайды. OmniBook Queue жүйенің техникалық жұмысын қамтамасыз етеді. Сұрақтарыңыз болса, ұйымға немесе қолдау қызметіне жүгініңіз.'],
      ['Онлайн жазылу', 'Уақытты брондау, жазылудан бас тарту және талон беру үшін атыңыз, қызмет, күн мен уақыт, бронь коды мен күйі, сондай-ақ өзіңіз көрсеткен телефон мен ескертпе пайдаланылады. Келісім берген уақыт сақталады. Ескертпеге диагноз, ЖСН немесе төлем деректерін жазбаңыз.'],
      ['Электрондық кезек', 'Кезектегі орынды көрсету және шақыру үшін браузер идентификаторы, талон нөмірі, кезек, кабинет және оқиға уақыты қажет. Таблода талон нөмірі мен қызмет көрсету орны көрсетіледі. Хабарландыру қосылса, Push жазылымы немесе Telegram чатының идентификаторы қолданылады. Қызмет аймағын тексеру үшін координаттар қажет болуы мүмкін.'],
      ['Қауіпсіздік және жұмыс уақытын есепке алу', 'Кіру және сұрауларды шектеу үшін IP мекенжайы, браузер деректері мен cookie файлдары қолданылады. Құрылғыға сенім 30 күнге дейін сақталады. HR модулінде жұмыс беруші аты-жөнді, бөлімді, кестені, қатысу белгілерін, тексеру қосылса координаттарды, фотосуреттерді және беттің биометриялық үлгілерін өңдей алады. Жазылуға берілген келісім HR модуліне қолданылмайды.'],
      ['Қолжетімділік және беру', 'Уәкілетті қызметкерлер тек өз міндетіне сай деректерді көреді. Сыртқы арнаны таңдасаңыз, хабарландыру деректері оның жеткізушісіне беріледі. Деректер шекарадан тыс берілуі мүмкін. Қоспас бұрын алушылар мен беру негіздерін ұйымнан нақтылаңыз. Байланыс деректері жариялауға арналмаған.'],
      ['Сақтау мерзімі', 'Заңда басқа мерзім белгіленбесе, деректер өңдеу мақсатына жеткенге дейін сақталады. Кадр құжаттарының мерзімін жұмыс берушіден сұраңыз. Чат пен талон байланысы 24 сағатқа дейін сақталады.'],
      ['Құқықтарыңыз', 'Өңдеу туралы ақпарат сұрауға, деректерді түзетуді, бұғаттауды немесе заңды негізде жоюды талап етуге, шағым беруге болады. Келісімді кері қайтарып алу үшін ұйымға қызмет пен күнді көрсетіп, расталатын өтініш жіберіңіз. Заң немесе орындалмаған міндеттеме кері қайтарып алуды шектеуі мүмкін. Құпиясөз бен бронь сілтемесін жібермеңіз.'],
    ],
    terms: [
      ['Сервис', 'OmniBook Queue қызмет таңдауға, жазылуға, талон алуға және шақыруды бақылауға көмектеседі. Кестеге, қабылдау тәртібіне және қызметке таңдалған ұйым жауап береді.'],
      ['Бронь мен талон', 'Дұрыс деректерді көрсетіңіз. Өзіңіз үшін немесе өкілдік етуге құқығыңыз бар адам үшін жазылыңыз. Бронь нұсқауларын орындаңыз. Жоспар өзгерсе, жазылудан бас тартыңыз. Күту уақыты шамамен көрсетіледі.'],
      ['Пайдалану тәртібі', 'Бронь сілтемесі мен кіру кодтарын құпия сақтаңыз. Жалған өтінім жасамаңыз, шектеулерді айналып өтпеңіз және өзгенің деректеріне қол жеткізуге тырыспаңыз. Ереже бұзылса, қолжетімділік шектелуі мүмкін.'],
      ['Байланыс үзілгенде', 'Хабарландырулар желі мен құрылғыға тәуелді. Ақпарат ескірсе, бетті жаңартыңыз немесе қызметкерге жүгініңіз. Қайта сұрамас бұрын талон берілгенін тексеріңіз.'],
      ['Өтініштер', 'Қызмет туралы сұрақтарды ұйымға, техникалық сұрақтарды қолдау қызметіне жолдаңыз. Қазақстан Республикасының заңнамасы қолданылады. Келісім заңмен берілген құқықтарды шектемейді.'],
    ],
  },
  en: {
    law: 'Law of the Republic of Kazakhstan No. 94-V on Personal Data and Their Protection',
    contact: 'Support',
    privacy: [
      ['Who handles your data', 'The organization you choose determines the purposes of booking and service delivery. OmniBook Queue provides the technology. Contact the organization or support with questions.'],
      ['Online booking', 'We use your name, service, date and time, booking code and status, plus your phone and note if provided, to reserve or cancel a slot and issue a ticket. We record when you consent. Do not include diagnoses, national IDs or payment information in notes.'],
      ['Electronic queue', 'Your browser identifier, ticket number, queue, room and event times help show your position and call you. Displays show the ticket number and destination. Optional notifications use a Push subscription or Telegram chat ID. Location checks may require coordinates.'],
      ['Security and attendance', 'We use IP addresses, browser data and cookies for login and request limits. Device trust lasts up to 30 days. For HR, employers may process names, departments, shifts, attendance records and, when verification is enabled, coordinates, photos and biometric face templates. Booking consent does not cover HR.'],
      ['Access and transfers', 'Authorized staff have access according to their duties. External notification providers receive message data when you enable those channels. Cross-border transfers may occur. Ask the organization about recipients and legal grounds before enabling them. Visitor contact details are not intended for publication.'],
      ['Retention', 'Data is kept until its purpose is fulfilled unless the law sets another period. Ask your employer about personnel record retention. Chat links to tickets last up to 24 hours.'],
      ['Your rights', 'You may request processing information, corrections, blocking or deletion on legal grounds, and file a complaint. To withdraw consent, send the organization a verifiable request with the service and date. Laws or outstanding obligations may limit withdrawal. Do not send passwords or booking links.'],
    ],
    terms: [
      ['Service', 'OmniBook Queue lets you choose a service, book a slot, get a ticket and track calls. The organization sets the schedule and rules and provides the service.'],
      ['Bookings and tickets', 'Provide accurate information and book only for yourself or someone you can legally represent. Follow the instructions on your booking. Cancel if your plans change. Wait times are estimates.'],
      ['Responsible use', 'Keep booking links and access codes private. Do not create fake bookings, evade limits or access other people’s data. Misuse may lead to access restrictions.'],
      ['Interruptions', 'Notifications and updates depend on the network and device. Refresh or contact staff if information is stale. Check for an existing ticket before trying again.'],
      ['Questions', 'Contact the organization for service issues and support for technical problems. The laws of Kazakhstan apply. These terms do not limit your statutory rights.'],
    ],
  },
}

export default function LegalPage({ page }: { page: 'privacy' | 'terms' }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language as keyof typeof texts
  const copy = texts[language] ?? texts.ru
  const edition = {ru:'rus',kk:'kaz',en:'eng'}[language] ?? 'rus'
  return <article className="legal">
    <header><Link to="/"><QueueMark/> OmniBook Queue</Link><LanguageSwitcher/></header>
    <div>
      <h1>{t('legal.'+page)}</h1>
      {page === 'privacy' && <a href={'https://adilet.zan.kz/'+edition+'/docs/Z1300000094'}>{copy.law}</a>}
      {copy[page].map(([heading, body])=><section key={heading}><h2>{heading}</h2><p>{body}</p></section>)}
      <footer>{copy.contact} · <a href="mailto:support@omni-book.site">support@omni-book.site</a></footer>
    </div>
    <LegalLinks/>
  </article>
}
