import { describe, expect, it } from 'vitest'
import { buildCalendar } from '../demo/calendar.js'

const input = { title: 'Проверить сборку', dates: ['2026-12-01T07:00:00.000Z'], generatedAt: '2026-11-27T08:00:00.000Z' }
const unfold = value => value.replace(/\r\n /g, '')

describe('офлайн-календарь демонстрации', () => {
  it('сохраняет срок в UTC без выдуманной длительности и уведомлений', () => {
    const result = unfold(buildCalendar(input))
    expect(result).toContain('DTSTART:20261201T070000Z\r\n')
    expect(result).toContain('SUMMARY:Проверить сборку\r\n')
    expect(result).not.toMatch(/DTEND|DURATION|VALARM|RRULE/)
    expect(result.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })
  it('экспортирует ровно показанные даты, сортирует и убирает дубли', () => {
    const result = unfold(buildCalendar({ ...input, dates: ['2026-12-08T07:00:00Z', ...input.dates, ...input.dates] }))
    expect(result.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(result.indexOf('DTSTART:20261201')).toBeLessThan(result.indexOf('DTSTART:20261208'))
  })
  it('сохраняет UID при повторном скачивании того же срока', () => {
    const uid = value => unfold(value).match(/UID:(.*)\r\n/)[1]
    expect(uid(buildCalendar(input))).toBe(uid(buildCalendar({ ...input, generatedAt: '2026-11-28T08:00:00Z' })))
  })
  it('экранирует текст и не даёт заголовку стать новой строкой календаря', () => {
    const result = unfold(buildCalendar({ ...input, title: 'Сверить, сборку; файл\\v2\nBEGIN:VEVENT' }))
    expect(result).toContain('SUMMARY:Сверить\\, сборку\\; файл\\\\v2\\nBEGIN:VEVENT\r\n')
    expect(result.match(/^BEGIN:VEVENT$/gm)).toHaveLength(1)
  })
  it('переносит длинный Unicode-текст по 75 байт, не разрезая символ', () => {
    const title = 'Проверить 🐼 '.repeat(30)
    const result = buildCalendar({ ...input, title })
    for (const line of result.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    expect(unfold(result)).toContain('SUMMARY:' + title)
  })
  it.each(['invalid', '2026-02-31T07:00:00Z', '2026-12-01T07:00:00+03:00'])('отклоняет неподходящий срок %s', due => {
    expect(() => buildCalendar({ ...input, dates: [due] })).toThrow(RangeError)
  })
  it('отклоняет пустой заголовок и отсутствие срока', () => {
    expect(() => buildCalendar({ ...input, title: '' })).toThrow(RangeError)
    expect(() => buildCalendar({ ...input, dates: [] })).toThrow(RangeError)
  })
})
