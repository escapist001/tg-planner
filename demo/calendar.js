// Скачиваются только показанные сроки. Демо не создаёт бесконечные повторы или уведомления.
function utc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) {
    throw new RangeError('Expected an ISO timestamp in UTC')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new RangeError('Invalid calendar date')
  }
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
}

function text(value) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;').replace(/,/g, '\\,')
}

function fold(line) {
  const encoder = new TextEncoder()
  const rows = []
  let current = '', width = 0
  for (const character of line) {
    const bytes = encoder.encode(character).length
    if (width + bytes > 75) {
      rows.push(current)
      current = ' '
      width = 1
    }
    current += character
    width += bytes
  }
  rows.push(current)
  return rows.join('\r\n')
}

export function buildCalendar({ title, dates, generatedAt }) {
  if (typeof title !== 'string' || !title.trim() || title.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(title)) {
    throw new RangeError('A task title is required')
  }
  if (!Array.isArray(dates) || !dates.length || dates.length > 32) throw new RangeError('Expected 1–32 dates')
  const stamp = utc(generatedAt)
  const occurrences = [...new Set(dates.map(utc))].sort()
  const rows = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//tg-planner//Offline demo//RU', 'CALSCALE:GREGORIAN']
  for (const date of occurrences) {
    rows.push('BEGIN:VEVENT', 'UID:' + encodeURIComponent(title + '|' + date) + '@tg-planner.demo',
      'DTSTAMP:' + stamp, 'DTSTART:' + date, 'SUMMARY:' + text(title), 'TRANSP:TRANSPARENT', 'END:VEVENT')
  }
  // DTSTART без DTEND задаёт точечный срок: длительность задачи пользователь не вводил.
  rows.push('END:VCALENDAR')
  return rows.map(fold).join('\r\n') + '\r\n'
}
