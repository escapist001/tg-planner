// Ядро передаём из app.js: демо и тесты используют один и тот же разбор русских дат.
export function planList(source, { now, count, parseRu, nextOccurrence, zone }) {
  const events = new Map()
  const issues = []
  const lines = source.split(/\r\n?|\n/)
    .map((raw, index) => ({ index, raw: raw.trim() }))
    .filter(({ raw }) => raw)
  if (lines.length > 30) return { error: 'Оставь до 30 задач. Остальные можно скачать отдельным файлом.' }
  if (![1, 2, 3].includes(count)) throw new RangeError('Expected 1–3 dates per task')
  for (const { index, raw } of lines) {
    // Порядковый номер со знаком требует пробела, иначе пропадёт часть даты «10.03».
    const text = raw.replace(/^(?:(?:[-–—•*]|\d{1,3}[.)])\s+)?(?:\[ \]\s+)?/, '').trim()
    const issue = message => issues.push({ index, message })
    if (text.length > 320) {
      issue('Сократи задачу до 320 символов')
      continue
    }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
      issue('Убери управляющие символы')
      continue
    }
    try {
      const parsed = parseRu(text, now, zone)
      if (!parsed?.title) {
        issue('Добавь название задачи')
        continue
      }
      if (!parsed.dueAt) {
        issue('Добавь срок')
        continue
      }
      const series = []
      let date = parsed.dueAt
      while (date && series.length < count) {
        const key = JSON.stringify([parsed.title, date])
        if (!Number.isFinite(Date.parse(date))) throw new RangeError('Invalid date')
        series.push({ key, title: parsed.title, date, index, repeats: !!parsed.repeatRule })
        if (series.length < count) date = nextOccurrence(date, parsed.repeatRule, zone)
      }
      if (series.every(event => events.has(event.key))) issue('Повтор строки, в файле будет одна копия')
      for (const event of series) if (!events.has(event.key)) events.set(event.key, event)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      issue('Проверь дату')
    }
  }
  return { events: [...events.values()].sort((a, b) => a.date.localeCompare(b.date)), issues }
}

// Планер хранит сроки без длительности, поэтому сравниваем только точные совпадения.
export function collisions(events) {
  const seen = new Set()
  const clashes = new Set()
  for (const { date } of events) {
    if (seen.has(date)) clashes.add(date)
    seen.add(date)
  }
  return clashes
}
