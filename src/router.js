import * as db from './db.js'
import * as tg from './telegram.js'
import * as features from './features/index.js'
import { chatDefaults } from './settings.js'
import { roleFromName } from './assignee.js'
import { addTaskFromText } from './tasks.js'
import { dayList, weekList, ASSIGNEE_LABEL, plural, esc } from './format.js'
import { addDays, startOfLocalDay } from './time.js'
import { handleCallback } from './task-callbacks.js'

const HELP = `Я веду ваши дела.

<b>Как добавить</b>
Напиши мне с упоминанием: «@BOT завтра в 15 к врачу»
или ответь реплаем на любое моё сообщение.
Понимаю: «через 2 часа», «в пятницу вечером», «5 марта»,
«каждый вторник», «каждое 5-е число», «по будням».

<b>Команды</b>
/today — что сегодня
/tomorrow — что завтра
/week — расписание на 7 дней
/mine — только мои дела
/all — дела без срока
/settings — время дайджеста и напоминаний

Напомню за 30 минут до срока и в сам момент.`

function addressedText(msg, env) {
  const text = (msg.text ?? msg.caption ?? '').trim()
  if (!text) return null
  if (text.startsWith('/')) return null

  // trim обязателен: значение приходит из секрета, куда легко затесался перевод строки,
  // а с ним шаблон «@имя\n» не совпадает ни с чем и бот молча игнорирует обращения.
  const username = String(env.BOT_USERNAME ?? '').trim()
  if (username) {
    const mention = new RegExp(`@${username}(?![0-9A-Za-z_])`, 'i')
    if (mention.test(text)) return text.replace(mention, ' ').trim()
  }

  if (msg.reply_to_message?.from?.is_bot) return text
  if (msg.chat.type === 'private') return text

  // Чат заведён только под дела: тогда обращаться к боту каждый раз незачем.
  // Требует отключённого privacy mode у @BotFather, иначе Telegram просто не пришлёт сообщение.
  if (String(env.LISTEN_ALL ?? '').trim() === 'true') return text

  return null
}

const COMMANDS = {
  'start': 'start', 'help': 'help', 'помощь': 'help',
  'добавить': 'add', 'add': 'add',
  'день': 'today', 'today': 'today', 'сегодня': 'today',
  'завтра': 'tomorrow', 'tomorrow': 'tomorrow',
  'неделя': 'week', 'week': 'week',
  'мои': 'mine', 'mine': 'mine',
  'все': 'all', 'всё': 'all', 'all': 'all',
  'настройки': 'settings', 'settings': 'settings',
  'wedding': 'wedding', 'свадьба': 'wedding',
  'checkup': 'checkup', 'прогон': 'checkup',
  'timeline': 'timeline', 'таймлайн': 'timeline',
  'balance': 'balance', 'весы': 'balance',
  'pets': 'pets', 'питомцы': 'pets',
  'review': 'review', 'итоги': 'review',
}

function parseCommand(text) {
  if (!text?.startsWith('/')) return null
  const head = text.split(/\s+/)[0]
  const raw = head.slice(1).split('@')[0].toLowerCase()
  const rest = text.slice(head.length).trim()
  return COMMANDS[raw] ? { cmd: COMMANDS[raw], rest } : null
}

export async function handleUpdate(update, env, nowIso) {
  if (update.callback_query) return handleCallback(update.callback_query, env, nowIso)
  if (update.message) return handleMessage(update.message, env, nowIso)
}

async function handleMessage(msg, env, nowIso) {
  const chatId = msg.chat.id
  const command = parseCommand(msg.text ?? '')
  const addressed = addressedText(msg, env)
  if (!command && !addressed) return

  const chat = await db.getChat(env.DB, chatId, chatDefaults(env))
  const role = (await db.getUserRole(env.DB, chatId, msg.from.id)) ?? roleFromName(msg.from)
  await db.upsertUser(env.DB, chatId, msg.from.id, msg.from.first_name ?? '', role)

  if (command) return runCommand(command, msg, chat, role, env, nowIso)
  return createFromText(addressed, msg, chat, role, env, nowIso)
}

async function createFromText(text, msg, chat, role, env, nowIso) {
  // Сначала пробуем разобрать сообщение как пачку дел или как рекламную интеграцию.
  // Если получилось — бот покажет черновик с кнопками, и одиночное дело заводить незачем.
  try {
    if (await features.handleFeatureText(text, env, nowIso, { chat, role })) return
  } catch (e) {
    console.error('разбор пачки не удался, заводим как одно дело', e.message)
  }

  const { task } = await addTaskFromText(env, {
    chatId: chat.chat_id, text, authorRole: role, authorId: msg.from.id, nowIso,
  })

  if (!task) {
    await tg.sendMessage(env, chat.chat_id, 'Не понял, что за дело. Напиши коротко: что и когда.')
    return
  }

  if (!task.due_at) {
    await tg.sendMessage(env, chat.chat_id, `📌 <b>${esc(task.title)}</b>\n\nКогда напомнить?`, {
      reply_markup: {
        inline_keyboard: [[
          { text: 'Сегодня', callback_data: `when:${task.id}:today` },
          { text: 'Завтра', callback_data: `when:${task.id}:tomorrow` },
          { text: 'В выходные', callback_data: `when:${task.id}:weekend` },
          { text: 'Без срока', callback_data: `when:${task.id}:none` },
        ]],
      },
    })
  }
}

async function runCommand({ cmd, rest }, msg, chat, role, env, nowIso) {
  const chatId = chat.chat_id
  const tz = chat.tz

  if (cmd === 'start' || cmd === 'help') {
    await tg.sendMessage(env, chatId, HELP.replace(/@BOT/g, `@${env.BOT_USERNAME}`))
    return
  }

  if (cmd === 'add') {
    if (!rest) {
      await tg.sendMessage(env, chatId, 'Напиши так: /добавить завтра в 15 к врачу')
      return
    }
    return createFromText(rest, msg, chat, role, env, nowIso)
  }

  if (cmd === 'today' || cmd === 'tomorrow') {
    const shift = cmd === 'today' ? 0 : 1
    const from = addDays(startOfLocalDay(nowIso, tz), shift)
    const to = addDays(from, 1)
    const tasks = await db.tasksBetween(env.DB, chatId, from, to)
    const title = cmd === 'today' ? 'Сегодня' : 'Завтра'
    await tg.sendMessage(env, chatId, dayList(tasks, { tz, nowIso, title }))
    return
  }

  if (cmd === 'week') {
    const from = startOfLocalDay(nowIso, tz)
    const to = addDays(from, 7)
    const tasks = await db.tasksBetween(env.DB, chatId, from, to)
    await tg.sendMessage(env, chatId, weekList(tasks, { tz, nowIso }))
    return
  }

  if (cmd === 'mine') {
    const from = startOfLocalDay(nowIso, tz)
    const to = addDays(from, 7)
    const all = await db.tasksBetween(env.DB, chatId, from, to)
    const undated = await db.undatedTasks(env.DB, chatId)
    const mine = [...all, ...undated].filter((t) => t.assignee === role || t.assignee === 'both')
    await tg.sendMessage(env, chatId, dayList(mine, { tz, nowIso, title: `Дела: ${ASSIGNEE_LABEL[role]}` }))
    return
  }

  if (cmd === 'all') {
    const undated = await db.undatedTasks(env.DB, chatId)
    await tg.sendMessage(env, chatId, dayList(undated, { tz, nowIso, title: 'Без срока' }))
    return
  }

  if (cmd === 'wedding') {
    await features.wedding.refreshWeddingBoard(env, chatId, nowIso)
    return
  }

  if (cmd === 'checkup') {
    const res = await features.wedding.startCheckup(env, chatId, nowIso)
    if (!res.started) {
      await tg.sendMessage(env, chatId, 'Свадебных дел в списке пока нет — прогонять нечего.')
    }
    return
  }

  if (cmd === 'timeline') {
    await tg.sendMessage(env, chatId, await features.wedding.renderTimeline(env, chatId, nowIso))
    return
  }

  if (cmd === 'balance') {
    const { text, reply_markup } = await features.teamwork.weeklyBalance(env, chatId, nowIso)
    await tg.sendMessage(env, chatId, text, { reply_markup })
    return
  }

  if (cmd === 'pets') {
    await tg.sendMessage(env, chatId, await features.pets.petsOverview(env, chatId, nowIso, tz))
    return
  }

  if (cmd === 'review') {
    const review = await features.rituals.dayReview(env, chatId, nowIso)
    if (!review) {
      await tg.sendMessage(env, chatId, 'На сегодня дел не было — и разбирать нечего.')
      return
    }
    await tg.sendMessage(env, chatId, review.text, review.reply_markup ? { reply_markup: review.reply_markup } : {})
    return
  }

  if (cmd === 'settings') {
    const text = '⚙️ <b>Настройки</b>\n\n'
      + `Часовой пояс: ${chat.tz}\n`
      + `Утренний дайджест: ${chat.digest_enabled ? chat.digest_time : 'выключен'}\n`
      + `Напоминание заранее: ${plural(chat.remind_before_min, 'минута', 'минуты', 'минут')}`
    await tg.sendMessage(env, chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Дайджест 8:00', callback_data: 'set:digest:08:00' },
            { text: '10:00', callback_data: 'set:digest:10:00' },
            { text: 'Выключить', callback_data: 'set:digest:off' },
          ],
          [
            { text: 'Напоминать за 15 мин', callback_data: 'set:pre:15' },
            { text: '30', callback_data: 'set:pre:30' },
            { text: '60', callback_data: 'set:pre:60' },
          ],
        ],
      },
    })
  }
}
