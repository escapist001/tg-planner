import { parseRu } from '../src/parse/ru-dates.js'
import { nextOccurrence } from '../src/repeat.js'

const text = 'каждый вторник в 10 проверить сборку'
const now = '2026-11-27T08:00:00.000Z'
const zone = 'Europe/Moscow'
const { title, dueAt, repeatRule } = parseRu(text, now, zone)
const format = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'long', timeStyle: 'short', timeZone: zone,
})

console.log('Сообщение:', text)
console.log('Задача:', title)
console.log('Первый срок:', format.format(new Date(dueAt)), '(' + zone + ')')
console.log('Следующий срок:', format.format(new Date(nextOccurrence(dueAt, repeatRule, zone))))
