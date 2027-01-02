export function waitMessage(language: string, seconds: number) {
  if (language === 'kk') return `Сұрау тым көп. ${seconds} секундтан кейін қайталап көріңіз.`
  if (language === 'en') return `Too many requests. Try again in ${seconds} seconds.`
  return `Слишком много запросов. Повторите через ${seconds} сек.`
}
