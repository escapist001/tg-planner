import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import worker from '../src/index.js'
import { processDelivery, retryReplies } from '../src/delivery.js'
import { chatDefaults } from '../src/settings.js'
import { createTask, finishOccurrence } from '../src/db.js'
import { sqliteD1 } from './helpers/sqlite-d1.js'

const now = '2026-11-27T08:00:00.000Z'
const update = { update_id: 104, message: { message_id: 12, from: { id: 7 }, chat: { id: 4, type: 'private' },
  text: 'каждый вторник в 10 проверить сборку' } }
let env
let outbound
function post(body = update) {
  return worker.fetch(new Request('https://offline.invalid/tg', { method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'local' }, body: JSON.stringify(body) }), env, {})
}
beforeEach(() => {
  env = { DB: sqliteD1(), WEBHOOK_SECRET: 'local', ALLOWED_CHATS: '4', AI_ENABLED: 'false' }
  outbound = vi.fn(async () => Response.json({ ok: true, result: { message_id: 1 } }))
  vi.stubGlobal('fetch', outbound)
})
afterEach(() => {
  vi.unstubAllGlobals()
  env.DB.sqlite.close()
})

it('сбой записи задачи разрешает доставку того же события повторно', async () => {
  env.DB.sqlite.exec("CREATE TRIGGER fail BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT,'temporarily unavailable'); END")
  expect((await post()).status).toBe(503)
  expect(outbound).not.toHaveBeenCalled()
  env.DB.sqlite.exec('DROP TRIGGER fail')
  expect((await post()).status).toBe(200)
  expect((await post()).status).toBe(200)
  expect(env.DB.prepare('SELECT count(*) AS n FROM tasks').first().n).toBe(1)
  expect(outbound).toHaveBeenCalledTimes(1)
})

it('после сетевой ошибки повторяет только недоставленную карточку', async () => {
  outbound.mockRejectedValueOnce(new Error('offline'))
  expect((await post()).status).toBe(503)
  env.DB.sqlite.exec("CREATE TRIGGER no_more_writes BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT,'unexpected rerun'); END")
  expect((await post()).status).toBe(200)
  expect(outbound).toHaveBeenCalledTimes(2)
  expect(env.DB.prepare('SELECT count(*) AS n FROM tasks').first().n).toBe(1)
})

it('cron доставляет сохранённую карточку после остановки повторов входящего запроса', async () => {
  outbound.mockRejectedValueOnce(new Error('offline'))
  expect((await post()).status).toBe(503)
  await retryReplies(env, new Date().toISOString())
  expect(outbound).toHaveBeenCalledTimes(2)
  expect((await post()).status).toBe(200)
  expect(outbound).toHaveBeenCalledTimes(2)
})

it('два отправителя не обрабатывают одно входящее событие одновременно', async () => {
  let finish
  let started
  const hold = new Promise((resolve) => { finish = resolve })
  const ready = new Promise((resolve) => { started = resolve })
  const route = vi.fn(async () => { started(); await hold })
  const first = processDelivery(update, env, now, route)
  await ready
  await expect(processDelivery(update, env, now, route)).rejects.toThrow('попытка')
  finish()
  await first
  await processDelivery(update, env, now, route)
  expect(route).toHaveBeenCalledTimes(1)
})

it('потеря связи между INSERT и сохранением ответа не дублирует задачу', async () => {
  env.DB.sqlite.exec(`CREATE TRIGGER fail BEFORE UPDATE OF replies ON seen_updates WHEN NEW.replies IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'temporarily unavailable'); END`)
  expect((await post()).status).toBe(503)
  env.DB.sqlite.exec('DROP TRIGGER fail')
  expect((await post()).status).toBe(200)
  expect(env.DB.prepare('SELECT count(*) AS n FROM tasks').first().n).toBe(1)
  expect(outbound).toHaveBeenCalledTimes(1)
})

it('постоянный отказ Telegram завершает доставку без потери записанной задачи', async () => {
  outbound.mockResolvedValueOnce(Response.json({ ok: false, error_code: 403, description: 'blocked' }, { status: 403 }))
  expect((await post()).status).toBe(200)
  expect((await post()).status).toBe(200)
  expect(outbound).toHaveBeenCalledTimes(1)
  expect(env.DB.prepare('SELECT failed_replies FROM seen_updates').first().failed_replies).toBe(1)
  expect(env.DB.prepare('SELECT count(*) AS n FROM tasks').first().n).toBe(1)
})

it('при сбое записи очереди кнопка переноса меняет срок и счётчик один раз', async () => {
  const task = await createTask(env.DB, { chat_id: 4, title: 'Проверить сборку', assignee: 'both',
    created_by: 7, due_at: now, created_at: now })
  const button = { update_id: 105, callback_query: { id: 'offline-button', from: { id: 7 },
    message: { message_id: 13, chat: { id: 4 } }, data: `sn:${task.id}:60` } }
  env.DB.sqlite.exec(`CREATE TRIGGER fail BEFORE UPDATE OF replies ON seen_updates WHEN NEW.replies IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'temporarily unavailable'); END`)
  expect((await post(button)).status).toBe(503)
  env.DB.sqlite.exec('DROP TRIGGER fail')
  expect((await post(button)).status).toBe(200)
  expect(env.DB.prepare('SELECT due_at, postpone_count FROM tasks').first())
    .toEqual({ due_at: '2026-11-27T09:00:00.000Z', postpone_count: 1 })
  expect(outbound).toHaveBeenCalledTimes(2)
})

it('события из предыдущей версии остаются завершёнными', async () => {
  env.DB.prepare('INSERT INTO seen_updates(update_id, seen_at) VALUES (?,?)').bind(update.update_id, now).run()
  expect((await post()).status).toBe(200)
  expect(outbound).not.toHaveBeenCalled()
})

it('API возвращает сохранённую задачу, даже если Telegram не принял её карточку', async () => {
  outbound.mockRejectedValueOnce(new Error('offline'))
  const req = new Request('https://offline.invalid/api/tasks', { method: 'POST',
    headers: { authorization: 'Bearer offline' }, body: JSON.stringify({ text: update.message.text }) })
  const response = await worker.fetch(req, { ...env, API_TOKEN: 'offline' }, {})
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ ok: true, task: { id: 1 }, notification: 'failed' })
})

it('транзакция закрытия откатывает следующий экземпляр при сбое и не дублирует его при двух нажатиях', async () => {
  const task = await createTask(env.DB, { chat_id: 4, title: 'Проверить сборку', assignee: 'both', created_by: 7,
    due_at: now, repeat_rule: 'daily', created_at: now, tag: 'pets' })
  const params = { dueAt: '2026-11-28T08:00:00.000Z', remindAt: now, nowIso: now, claimant: 'first' }
  env.DB.sqlite.exec("CREATE TRIGGER fail BEFORE UPDATE OF status ON tasks BEGIN SELECT RAISE(ABORT,'temporary'); END")
  await expect(finishOccurrence(env.DB, task.id, params)).rejects.toThrow('temporary')
  expect(env.DB.prepare('SELECT count(*) AS n FROM tasks').first().n).toBe(1)
  expect(env.DB.prepare('SELECT status FROM tasks').first().status).toBe('open')
  env.DB.sqlite.exec('DROP TRIGGER fail')
  const results = await Promise.all([finishOccurrence(env.DB, task.id, params),
    finishOccurrence(env.DB, task.id, { ...params, claimant: 'second' })])
  expect(results.map((r) => r.assignee)).toEqual(['first', 'first'])
  expect(results.map((r) => r.next)).toEqual([params.dueAt, params.dueAt])
  expect(env.DB.prepare('SELECT title, assignee, tag FROM tasks WHERE parent_id = ?').bind(task.id).all().results)
    .toEqual([{ title: 'Проверить сборку', assignee: 'both', tag: 'pets' }])
  expect(env.DB.prepare('SELECT key, value FROM stats').all().results).toEqual([{ key: 'duty:first', value: 1 }])
})

it('значения по умолчанию одинаковы для API, команд и напоминаний; ноль допустим', () => {
  expect(chatDefaults({}).remindBeforeMin).toBe(30)
  expect(chatDefaults({ DEFAULT_REMIND_BEFORE_MIN: '0' }).remindBeforeMin).toBe(0)
  expect(chatDefaults({ DEFAULT_REMIND_BEFORE_MIN: 'bad' }).remindBeforeMin).toBe(30)
})
