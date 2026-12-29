import { parseRu } from './core/parse/ru-dates.js'
import { nextOccurrence } from './core/repeat.js'
import { buildCalendar, buildAgenda } from './calendar.js'
import { planList, collisions } from './agenda.js'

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

function refreshClock() {
  const now = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString()
  const origin = document.querySelector('#clock-now')
  origin.dateTime = now
  origin.textContent = fullDate.format(new Date(now))
  return now
}

function update(announce = true) {
  // Сроки и файл считаем от одной отметки, даже если календарь открыли позже.
  const now = refreshClock()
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

const picker = document.querySelector('#calendar-picker')
const choices = document.querySelector('#calendar-choices')
const save = document.querySelector('#calendar-save')
const message = document.querySelector('#picker-message')
const selected = () => [...choices.querySelectorAll('input:checked')].map(input => input.value)

function updateCount() {
  const count = selected().length
  save.disabled = count === 0
  save.textContent = count ? 'Скачать .ics · ' + count + (count === 1 ? ' дата' : ' даты') : 'Отметь дату'
}

document.querySelector('#clock-reset').addEventListener('click', () => listMode ? renderList(true) : update())
document.querySelector('#calendar-close').addEventListener('click', () => picker.close())
choices.addEventListener('change', updateCount)
calendarButton.addEventListener('click', () => {
  if (!calendarDates.length) return
  message.textContent = ''
  document.querySelector('#calendar-task').textContent = task.textContent
  choices.replaceChildren()
  for (const iso of calendarDates) {
    const date = new Date(iso)
    const row = element('label')
    const mark = element('input')
    mark.type = 'checkbox'
    mark.value = iso
    mark.checked = true
    const text = element('span', dayMonth.format(date) + ' ' + year.format(date))
    text.append(element('small', weekday.format(date)))
    const time = element('time', clock.format(date))
    time.dateTime = iso
    row.append(mark, text, time)
    choices.append(row)
  }
  updateCount()
  picker.showModal()
})

function download(content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'planner-schedule.ics'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

save.addEventListener('click', () => {
  if (!selected().length) return
  try {
    const content = buildCalendar({ title: task.textContent, dates: selected(), generatedAt: new Date().toISOString() })
    download(content)
    picker.close()
    calendarStatus.textContent = 'Файл готов. Открой его в календаре, чтобы добавить события.'
  } catch {
    message.textContent = 'Не удалось создать файл. Проверь дату и попробуй ещё раз.'
  }
})

const one = document.querySelector('#single-mode')
const many = document.querySelector('#list-mode')
const lines = document.querySelector('#lines')
const count = document.querySelector('#occurrences')
const erase = document.querySelector('#list-clear')
const description = document.querySelector('#description')
const initialDescription = description.textContent
const heading = document.querySelector('h1')
const initialHeading = heading.textContent
const agenda = document.querySelector('#agenda')
const days = document.querySelector('#agenda-days')
const issues = document.querySelector('#agenda-issues')
const status = document.querySelector('#agenda-status')
const summary = document.querySelector('#agenda-count')
const exportList = document.querySelector('#agenda-save')
const editor = document.querySelector('#line-editor')
const field = document.querySelector('#edit-line')
const preview = document.querySelector('#edit-preview')
const commit = document.querySelector('#edit-save')
const exampleList = [
  'завтра в 10 обсудить макеты',
  'завтра в 14 забрать заказ',
  'послезавтра в 12 забронировать зал',
  'каждый день в 9 сверить план',
].join('\n')
let listMode = false
let editing = null
let reference = null
let events = []
const omitted = new Set()
let previousList = ''
lines.value = exampleList

function showList(active) {
  listMode = active
  clearTimeout(announcementTimer)
  one.setAttribute('aria-pressed', String(!active))
  many.setAttribute('aria-pressed', String(active))
  document.querySelector('#one-editor').hidden = active
  document.querySelector('#list-editor').hidden = !active
  task.closest('section').hidden = active
  agenda.hidden = !active
  document.querySelector('.to-result').href = active ? '#agenda-title' : '#task'
  heading.textContent = active ? 'Что в планах?' : initialHeading
  description.textContent = active
    ? 'Вставь до 30 задач, по одной на строку. Отметь нужные даты и скачай календарь.'
    : initialDescription
  if (active) renderList(true)
  else update()
}
one.addEventListener('click', () => { if (listMode) showList(false) })
many.addEventListener('click', () => { if (!listMode) showList(true) })

// Многострочная вставка в исходное поле не должна обрезаться до 320 символов.
phrase.addEventListener('paste', event => {
  const text = event.clipboardData?.getData('text/plain')
  if (!text || text.split(/\r\n?|\n/).filter(line => line.trim()).length < 2) return
  event.preventDefault()
  lines.value = lines.value === exampleList || !lines.value.trim() ? text : lines.value.trimEnd() + '\n' + text
  showList(true)
  lines.focus()
})

const parseList = (value, limit = Number(count.value)) =>
  planList(value, { now: reference, count: limit, parseRu, nextOccurrence, zone })
const checkedEvents = () => events.filter(event => !omitted.has(event.key))

function updateSelection() {
  const chosen = checkedEvents()
  const sameTime = collisions(chosen)
  const rows = days.querySelectorAll('.agenda-item')
  rows.forEach((row, i) => {
    const event = events[i]
    const conflict = !omitted.has(event.key) && sameTime.has(event.date)
    row.classList.toggle('clash', conflict)
    row.querySelector('.same-time').hidden = !conflict
  })
  exportList.disabled = !chosen.length
  summary.textContent = events.length ? 'Выбрано ' + chosen.length + ' из ' + events.length + ' · МСК' : 'Время московское'
  status.textContent = sameTime.size ? 'На одно время назначено несколько дел.' : ''
  status.classList.toggle('has-clash', sameTime.size > 0)
}

function editButton(index, label) {
  const button = element('button', '', 'agenda-edit')
  button.type = 'button'
  button.dataset.line = index
  button.setAttribute('aria-label', 'Изменить строку ' + (index + 1) + '. ' + label)
  button.title = 'Изменить строку ' + (index + 1)
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17"><path d="m15 5 4 4M4 20l5-1L21 7a2.83 2.83 0 0 0-4-4L5 15Z"/></svg>'
  button.addEventListener('click', () => {
    editing = index
    field.value = lines.value.split('\n')[index]
    showPreview()
    editor.showModal()
    field.focus()
  })
  return button
}

function renderList(refresh = false) {
  if (refresh || !reference) reference = refreshClock()
  const result = parseList(lines.value)
  events = result.events ?? []
  days.replaceChildren()
  issues.replaceChildren()
  erase.textContent = lines.value ? 'Очистить' : previousList ? 'Вернуть список' : 'Пример'
  if (result.error) {
    issues.append(element('p', result.error))
  } else if (!events.length && !result.issues.length) {
    issues.append(element('p', 'Напиши задачу со сроком, например «завтра в 10 купить билеты».', 'empty'))
  } else {
    for (const { index, message } of result.issues) {
      const row = element('div', '', 'agenda-warning')
      row.append(element('span', 'Строка ' + (index + 1) + ' · ' + message), editButton(index, message))
      issues.append(row)
    }
  }
  let dateGroup = ''
  for (const event of events) {
    const date = new Date(event.date)
    const group = dayMonth.format(date) + ' ' + year.format(date)
    if (group !== dateGroup) {
      dateGroup = group
      const heading = element('h3', '', 'agenda-date')
      heading.append(element('span', group), element('small', weekday.format(date)))
      days.append(heading)
    }
    const row = element('div', '', 'agenda-item')
    const label = element('label')
    const check = element('input')
    check.type = 'checkbox'
    check.checked = !omitted.has(event.key)
    check.addEventListener('change', () => {
      if (check.checked) omitted.delete(event.key)
      else omitted.add(event.key)
      updateSelection()
    })
    const time = element('time', clock.format(date))
    time.dateTime = event.date
    const title = element('span', event.title, 'event-name')
    if (event.repeats) title.append(element('small', 'Повтор', 'repeat-tag'))
    title.append(element('small', 'В одно время', 'same-time'))
    label.append(check, element('span', group, 'sr-only'), time, title)
    row.append(label, editButton(event.index, event.title))
    days.append(row)
  }
  updateSelection()
  clearTimeout(announcementTimer)
  announcementTimer = setTimeout(() => {
    announcement.textContent = [summary.textContent, status.textContent, issues.textContent].join(' ')
  }, 420)
}

lines.addEventListener('input', () => renderList(true))
count.addEventListener('change', () => renderList())
erase.addEventListener('click', () => {
  if (lines.value) {
    previousList = lines.value
    lines.value = ''
  } else {
    lines.value = previousList || exampleList
    previousList = ''
  }
  renderList(true)
  lines.focus()
})

function showPreview() {
  const value = field.value.trim()
  if (value.includes('\n')) {
    preview.textContent = 'Для нескольких задач используй список.'
    commit.disabled = true
    return
  }
  const parsed = parseList(value, 1)
  const event = parsed.events?.[0]
  preview.textContent = event
    ? fullDate.format(new Date(event.date)) + ' МСК' + (event.repeats ? ' · Изменится вся серия' : '')
    : parsed.issues?.[0]?.message || 'Введи задачу или удали строку.'
  commit.disabled = !value || value.length > 320
}

function updateLine(replacement) {
  const all = lines.value.split('\n')
  if (replacement === null) all.splice(editing, 1)
  else all[editing] = replacement
  lines.value = all.join('\n')
  editor.close()
  renderList()
  const back = agenda.querySelector('button[data-line="' + editing + '"]') || document.querySelector('#agenda-title')
  back.focus({ preventScroll: true })
}
field.addEventListener('input', showPreview)
field.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    if (!commit.disabled) updateLine(field.value.trim())
  }
})
document.querySelector('#edit-close').addEventListener('click', () => editor.close())
document.querySelector('#edit-remove').addEventListener('click', () => updateLine(null))
editor.querySelector('form').addEventListener('submit', event => {
  event.preventDefault()
  if (!commit.disabled) updateLine(field.value.trim())
})
exportList.addEventListener('click', () => {
  const selected = checkedEvents()
  if (!selected.length) return
  try {
    download(buildAgenda(selected, new Date().toISOString()))
    status.textContent = 'Файл готов. В нём только выбранные даты, без уведомлений.'
  } catch {
    status.textContent = 'Не удалось создать файл. Проверь задачи и сроки.'
  }
})
