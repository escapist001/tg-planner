import * as db from './db.js'
import * as tg from './telegram.js'
import * as features from './features/index.js'
import * as zombie from './features/zombie.js'
import { chatDefaults } from './settings.js'
import { roleFromName } from './assignee.js'
import { completeTask } from './tasks.js'
import { taskCard, taskKeyboard, ASSIGNEE_LABEL, esc } from './format.js'
import { addDays, addMinutes, startOfLocalDay, localParts, localToUtcIso, formatDateHuman, formatTime } from './time.js'

export async function handleCallback(cb, env, nowIso) {
  const chatId = cb.message.chat.id
  const chat = await db.getChat(env.DB, chatId, chatDefaults(env))
  const [action, ...args] = cb.data.split(':')

  if (features.isFeatureCallback(cb.data)) {
    const role = (await db.getUserRole(env.DB, chatId, cb.from.id)) ?? roleFromName(cb.from)
    if (await features.handleFeatureCallback(cb, env, nowIso, { chat, role })) return
  }

  if (action === 'set') return handleSettings(cb, chat, args, env, nowIso)

  const taskId = Number(args[0])
  const task = await db.getTask(env.DB, taskId)
  if (!task || task.chat_id !== chatId) {
    await tg.answerCallback(env, cb.id, 'Дело не найдено')
    return
  }

  if (action === 'done') {
    const next = await completeTask(env, task, chat, nowIso)
    const suffix = next
      ? `\n\n✅ Готово. Следующий раз — ${formatDateHuman(next, chat.tz, nowIso)}.`
      : '\n\n✅ Готово.'
    await tg.editMessageText(env, chatId, cb.message.message_id,
      `<s>${esc(task.title)}</s>${suffix}`, { reply_markup: { inline_keyboard: [] } })
    await tg.answerCallback(env, cb.id, 'Отметил')
    return
  }

  if (action === 'del') {
    await db.updateTask(env.DB, taskId, { status: 'cancelled' })
    await tg.editMessageText(env, chatId, cb.message.message_id,
      `<s>${esc(task.title)}</s>\n\n🗑 Удалено.`, { reply_markup: { inline_keyboard: [] } })
    await tg.answerCallback(env, cb.id, 'Удалил')
    return
  }

  if (action === 'snooze') {
    await tg.editMessageText(env, chatId, cb.message.message_id,
      `📌 <b>${esc(task.title)}</b>\n\n${zombie.snoozePrompt(task)}`,
      { reply_markup: zombie.snoozeKeyboardFor(task) })
    await tg.answerCallback(env, cb.id)
    return
  }

  if (action === 'sn') {
    const mode = args[1]
    const base = task.due_at ?? nowIso
    let due
    if (mode === 'evening') {
      const p = localParts(nowIso, chat.tz)
      due = localToUtcIso({ year: p.year, month: p.month, day: p.day, hour: 19, minute: 0 }, chat.tz)
      if (new Date(due) <= new Date(nowIso)) due = addDays(due, 1)
    } else if (mode === 'tomorrow') {
      const p = localParts(addDays(startOfLocalDay(nowIso, chat.tz), 1), chat.tz)
      const src = task.due_at ? localParts(task.due_at, chat.tz) : { hour: 9, minute: 0 }
      due = localToUtcIso({ year: p.year, month: p.month, day: p.day, hour: src.hour, minute: src.minute }, chat.tz)
    } else {
      due = addMinutes(base, Number(mode))
    }
    const postponed = await db.postponeTask(env.DB, taskId, due,
      addMinutes(due, -chat.remind_before_min), env.delivery)
    due = postponed.dueAt
    const card = taskCard({ ...task, due_at: due }, { tz: chat.tz, nowIso })
    await tg.editMessageText(env, chatId, cb.message.message_id, card.text,
      { reply_markup: card.reply_markup })
    await tg.answerCallback(env, cb.id, `Перенёс на ${formatTime(due, chat.tz)}`)

    await zombie.maybeIntervene(env, { ...task, due_at: due, postpone_count: postponed.count }, { tz: chat.tz, nowIso })
    return
  }

  if (action === 'as') {
    const role = args[1]
    if (!ASSIGNEE_LABEL[role]) {
      await tg.answerCallback(env, cb.id, 'Не знаю такого исполнителя')
      return
    }
    await db.updateTask(env.DB, taskId, { assignee: role })
    const card = taskCard({ ...task, assignee: role }, { tz: chat.tz, nowIso })
    await tg.editMessageText(env, chatId, cb.message.message_id, card.text,
      { reply_markup: card.reply_markup })
    await tg.answerCallback(env, cb.id, `Теперь на ${ASSIGNEE_LABEL[role]}`)
    return
  }

  if (action === 'when') {
    const mode = args[1]
    if (mode === 'none') {
      await tg.editMessageText(env, chatId, cb.message.message_id,
        `📌 <b>${esc(task.title)}</b>\n🗓 без срока`, { reply_markup: taskKeyboard(taskId) })
      await tg.answerCallback(env, cb.id, 'Оставил без срока')
      return
    }
    const p0 = localParts(nowIso, chat.tz)
    let due
    if (mode === 'today') {
      due = localToUtcIso({ year: p0.year, month: p0.month, day: p0.day, hour: 19, minute: 0 }, chat.tz)
      if (new Date(due) <= new Date(nowIso)) due = addMinutes(nowIso, 60)
    } else if (mode === 'tomorrow') {
      const p = localParts(addDays(startOfLocalDay(nowIso, chat.tz), 1), chat.tz)
      due = localToUtcIso({ year: p.year, month: p.month, day: p.day, hour: 9, minute: 0 }, chat.tz)
    } else {
      const shift = (6 - p0.weekday + 7) % 7 || 7
      const p = localParts(addDays(startOfLocalDay(nowIso, chat.tz), shift), chat.tz)
      due = localToUtcIso({ year: p.year, month: p.month, day: p.day, hour: 12, minute: 0 }, chat.tz)
    }
    await db.updateTask(env.DB, taskId, {
      due_at: due, remind_at: addMinutes(due, -chat.remind_before_min),
    })
    const card = taskCard({ ...task, due_at: due }, { tz: chat.tz, nowIso })
    await tg.editMessageText(env, chatId, cb.message.message_id, card.text,
      { reply_markup: card.reply_markup })
    await tg.answerCallback(env, cb.id, 'Записал')
  }
}

async function handleSettings(cb, chat, args, env, nowIso) {
  const [kind, ...value] = args
  if (kind === 'digest') {
    if (value[0] === 'off') {
      await db.setChatSetting(env.DB, chat.chat_id, 'digest_enabled', 0)
      await tg.answerCallback(env, cb.id, 'Дайджест выключен')
    } else {
      await db.setChatSetting(env.DB, chat.chat_id, 'digest_enabled', 1)
      await db.setChatSetting(env.DB, chat.chat_id, 'digest_time', value.join(':'))
      await tg.answerCallback(env, cb.id, `Дайджест в ${value.join(':')}`)
    }
    return
  }
  if (kind === 'pre') {
    await db.setChatSetting(env.DB, chat.chat_id, 'remind_before_min', Number(value[0]))
    await tg.answerCallback(env, cb.id, `Напомню за ${value[0]} мин`)
  }
}
