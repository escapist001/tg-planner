import { chatDefaults } from './settings.js'
import * as db from './db.js'
import * as tg from './telegram.js'
import { parseTask } from './parse/index.js'
import { detectAssignee } from './assignee.js'
import { taskCard } from './format.js'
import { nextOccurrence } from './repeat.js'
import { addMinutes } from './time.js'

// Общая логика создания дела: ей пользуется и бот в чате, и внешнее API.
export async function addTaskFromText(env, {
  chatId, text, authorRole, authorId, nowIso, notify = true, assignee: forced = null,
  dueAt: explicitDue = null, repeatRule: explicitRepeat = null,
}) {
  const chat = await db.getChat(env.DB, chatId, chatDefaults(env))

  const detected = detectAssignee(text, authorRole)
  const assignee = forced ?? detected.assignee

  // Явные срок и повтор нужны для массовой загрузки готового плана: там дата уже известна
  // точно, и полагаться на разбор текста незачем.
  const parsed = explicitDue
    ? { title: detected.text.trim().slice(0, 200), dueAt: explicitDue, repeatRule: explicitRepeat, source: 'explicit' }
    : await parseTask(env, detected.text, nowIso, chat.tz)
  if (!parsed.title) return { task: null, chat, parsed }

  const task = await db.createTask(env.DB, {
    chat_id: chatId,
    title: parsed.title,
    due_at: parsed.dueAt,
    remind_at: parsed.dueAt ? addMinutes(parsed.dueAt, -chat.remind_before_min) : null,
    assignee,
    created_by: authorId,
    repeat_rule: parsed.repeatRule,
    created_at: nowIso,
  }, db.taskSourceKey(env, 'message'))

  let notification = 'skipped'
  if (notify && task.due_at) {
    const card = taskCard(task, { tz: chat.tz, nowIso })
    try {
      await tg.sendMessage(env, chatId, card.text, { reply_markup: card.reply_markup })
      notification = env.delivery ? 'queued' : 'sent'
    } catch (error) {
      // Задача уже создана. Клиент API может повторить уведомление человеку,
      // но не должен заводить второе дело из-за сбоя Telegram.
      notification = 'failed'
      console.warn('Не удалось доставить карточку', error.name)
    }
  }

  return { task, chat, parsed, notification }
}

// Закрыть дело. У повторяющегося сразу заводим следующий экземпляр,
// иначе оно исчезнет насовсем. Возвращает срок следующего раза или null.
export async function completeTask(env, task, chat, nowIso) {
  const dueAt = nextOccurrence(task.due_at, task.repeat_rule, chat.tz)
  if (!dueAt && !task.repeat_rule) {
    await db.markDone(env.DB, task.id)
    return null
  }
  const result = await db.finishOccurrence(env.DB, task.id, {
    dueAt, remindAt: dueAt ? addMinutes(dueAt, -chat.remind_before_min) : null, nowIso,
  })
  return result.next
}
