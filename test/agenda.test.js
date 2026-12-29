import { expect, it } from 'vitest'
import { parseRu } from '../src/parse/ru-dates.js'
import { nextOccurrence } from '../src/repeat.js'
import { collisions, planList } from '../demo/agenda.js'
import { buildAgenda } from '../demo/calendar.js'

const now = '2026-11-27T08:00:00.000Z'
const plan = (text, count = 3) => planList(text, { now, count, parseRu, nextOccurrence, zone: 'Europe/Moscow' })

it('разбирает список из заметок, сортирует по сроку и сохраняет номер исходной строки', () => {
  const { events, issues } = plan('  1. завтра в 11 забрать заказ\r\n\r\n- [ ] через 2 часа встреча\n• выбрать книгу\n2) завтра в 9')
  expect(events.map(e => [e.title, e.date, e.index])).toEqual([
    ['Встреча', '2026-11-27T10:00:00.000Z', 2],
    ['Забрать заказ', '2026-11-28T08:00:00.000Z', 0],
  ])
  expect(issues.map(row => row.index)).toEqual([3, 4])
})

it('учитывает совпадение в повторе, снятие отметки и дубли между сериями', () => {
  const text = 'по будням в 9 отчёт\nво вторник в 9 звонок\nво вторник в 9 звонок'
  const { events, issues } = plan(text)
  expect(events).toHaveLength(4)
  expect(issues[0].index).toBe(2)
  expect([...collisions(events)]).toEqual(['2026-12-01T06:00:00.000Z'])
  expect(collisions(events.filter(e => e.title !== 'Звонок')).size).toBe(0)
  expect(collisions(plan(text, 1).events).size).toBe(0)
  expect(plan(text, 2).events).toHaveLength(3)
})

it('не отрезает лишние строки молча и позволяет исправить слишком длинное дело', () => {
  const max = Array.from({ length: 30 }, (_, i) => 'каждый вторник в 11 дело ' + i).join('\n')
  expect(plan(max + '\nещё дело').error).toMatch(/30/)
  expect(plan(max).events).toHaveLength(90)
  expect(plan('я'.repeat(321)).issues[0].message).toMatch(/320/)
  expect(plan('завтра в 9 дело\x00\nчерез час звонок').events).toHaveLength(1)
  expect(() => plan(max, 4)).toThrow(RangeError)
  expect(plan('\n\n')).toEqual({ events: [], issues: [] })
})

it('каждый выбранный срок становится отдельным событием одного файла', () => {
  const { events } = plan('каждый день в 9 отчёт\nзавтра в 9 встреча')
  const chosen = events.slice(0, 3)
  const calendar = buildAgenda([...chosen, chosen[0]], now).replace(/\r\n /g, '')
  expect(calendar.match(/BEGIN:VCALENDAR/g)).toHaveLength(1)
  expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(3)
  expect(calendar.match(/DTSTART:20261128T060000Z/g)).toHaveLength(2)
  expect(calendar).toContain('SUMMARY:Встреча')
  expect(calendar).not.toContain('DTSTART:20261130')
  expect(calendar).not.toMatch(/RRULE|VALARM/)
  expect(new Set(calendar.match(/UID:.+/g)).size).toBe(3)
  expect(() => buildAgenda([], now)).toThrow(RangeError)
  expect(() => buildAgenda(Array(91).fill(chosen[0]), now)).toThrow(RangeError)
})
