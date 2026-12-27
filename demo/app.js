import { parseRu } from './core/parse/ru-dates.js'
import { nextOccurrence } from './core/repeat.js'
import { buildCalendar } from './calendar.js'

const now = '2026-11-27T08:00:00.000Z'
const zone = 'Europe/Moscow'
const examples = {
  weekly: 'каждый вторник в 10 проверить сборку',
  relative: 'через 2 часа отправить отчёт',
  weekdays: 'по будням в 9 сверить расписание',
  undated: 'выбрать книгу',
}

const format = (parts) => new Intl.DateTimeFormat('ru-RU', { timeZone: zone, ...parts })
const dayNumber = format({ day: 'numeric' })
const dayMonth = format({ day: 'numeric', month: 'long' })
const year = format({ year: 'numeric' })
const weekday = format({ weekday: 'long' })
const clock = format({ hour: '2-digit', minute: '2-digit', hour12: false })
const fullDate = format({ dateStyle: 'long', timeStyle: 'short' })

const phrase = document.querySelector('#phrase')
const task = document.querySelector('#task')
const result = document.querySelector('#result')
const details = document.querySelector('#details')
const raw = document.querySelector('#raw')
const announcement = document.querySelector('#announcement')
const buttons = [...document.querySelectorAll('[data-example]')]
let announcementTimer
const calendarAction = document.querySelector('#calendar-action')
const calendarButton = document.querySelector('#calendar-download')
const calendarStatus = document.querySelector('#calendar-status')
let calendarDates = []

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function firstDate(iso) {
  const date = new Date(iso)
  const block = element('div', '', 'first-date')
  const tab = element('div', '', 'date-tab')
  const day = dayNumber.format(date)
  const month = dayMonth.formatToParts(date).find((part) => part.type === 'month').value
  tab.append(element('strong', day), element('span', month + ' ' + year.format(date)))
  const info = element('div', '', 'date-info')
  const time = element('time', clock.format(date))
  time.dateTime = iso
  const name = weekday.format(date)
  info.append(element('small', 'Первый срок'), element('strong', name[0].toUpperCase() + name.slice(1)), time)
  block.append(tab, info)
  return block
}

function renderSchedule(parsed) {
  if (!parsed.dueAt) {
    result.append(element('p', 'Срок пока не задан. Добавь день или время, например «завтра в 12».', 'empty'))
    return
  }
  result.append(firstDate(parsed.dueAt))
  calendarDates.push(parsed.dueAt)
  let next = nextOccurrence(parsed.dueAt, parsed.repeatRule, zone)
  if (!next) {
    result.append(element('p', 'Разовая задача', 'repeats-label'))
    return
  }
  const dates = element('ul', '', 'dates')
  result.append(element('p', 'Следующие повторы', 'repeats-label'), dates)
  for (let i = 0; i < 2 && next; i++) {
    calendarDates.push(next)
    const date = new Date(next)
    const row = element('li')
    const dateNode = element('time', dayMonth.format(date) + (year.format(date) !== year.format(new Date(parsed.dueAt)) ? ' ' + year.format(date) : '') + ' · ' + clock.format(date))
    dateNode.dateTime = next
    row.append(element('span', weekday.format(date)), dateNode)
    dates.append(row)
    next = nextOccurrence(next, parsed.repeatRule, zone)
  }
}

function update(announce = true) {
  const text = phrase.value.trim()
  const active = text.toLocaleLowerCase('ru')
  for (const button of buttons) button.setAttribute('aria-pressed', String(examples[button.dataset.example] === active))
  result.replaceChildren()
  raw.textContent = ''
  details.hidden = true
  calendarDates = []
  calendarStatus.textContent = ''
  let spoken
  try {
    const parsed = parseRu(text, now, zone)
    if (parsed?.title) {
      task.textContent = parsed.title
      renderSchedule(parsed)
      raw.textContent = JSON.stringify(parsed, null, 2)
      details.hidden = false
      spoken = parsed.title + '. ' + (parsed.dueAt ? fullDate.format(new Date(parsed.dueAt)) : 'Без срока')
    } else {
      task.textContent = text ? 'Что нужно сделать?' : 'Здесь появится задача'
      result.append(element('p', text ? 'Добавь к сроку само дело, например «завтра в 12 отправить отчёт».' :
        'Введи фразу или выбери один из примеров.', 'empty'))
      spoken = task.textContent
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    calendarDates = []
    task.textContent = 'Не удалось разобрать дату'
    result.replaceChildren(element('p', 'Попробуй указать день и время иначе.', 'empty'))
    spoken = task.textContent
  }
  calendarAction.hidden = !calendarDates.length
  // Визуальный результат меняется сразу. Читалка озвучивает его после паузы в наборе.
  clearTimeout(announcementTimer)
  if (announce) announcementTimer = setTimeout(() => { announcement.textContent = spoken }, 420)
}
phrase.addEventListener('input', () => update())
for (const button of buttons) {
  button.addEventListener('click', () => {
    phrase.value = examples[button.dataset.example]
    update()
  })
}
update(false)

calendarButton.addEventListener('click', () => {
  if (!calendarDates.length) return
  try {
    const content = buildCalendar({ title: task.textContent, dates: calendarDates, generatedAt: new Date().toISOString() })
    const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'planner-schedule.ics'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    calendarStatus.textContent = 'Файл календаря подготовлен.'
  } catch {
    calendarStatus.textContent = 'Не удалось создать файл. Проверь дату и попробуй ещё раз.'
  }
})
