import * as telegram from './telegram.js'
import { refreshWeddingBoard } from './features/wedding.js'

// Внешняя отправка может пережить тайм-аут запроса. Владелец попытки защищает
// курсор ответов от записи устаревшим обработчиком, если срок аренды истёк.
const LEASE_MS = 5 * 60_000

function expires() {
  return new Date(Date.now() + LEASE_MS).toISOString()
}

async function claim(db, id, owner, now) {
  const receipt = await db.prepare(`
    INSERT INTO seen_updates (update_id, seen_at, owner, lease_until) VALUES (?, ?, ?, ?)
    ON CONFLICT(update_id) DO UPDATE SET owner = excluded.owner, lease_until = excluded.lease_until
    WHERE seen_updates.lease_until <= ?
    RETURNING seen_at, replies
  `).bind(id, now, owner, expires(), new Date().toISOString()).first()
  if (receipt) return receipt

  const row = await db.prepare('SELECT lease_until FROM seen_updates WHERE update_id = ?').bind(id).first()
  if (row && row.lease_until === null) return null
  throw new Error('Предыдущая попытка обработки ещё выполняется')
}

async function checkpoint(db, id, owner, replies, rejected = false) {
  const finished = replies.length === 0
  const saved = await db.prepare(`
    UPDATE seen_updates SET replies = ?, owner = ?, lease_until = ?, failed_replies = failed_replies + ?
    WHERE update_id = ? AND owner = ?
  `).bind(finished ? null : JSON.stringify(replies), finished ? null : owner,
    finished ? null : expires(), Number(rejected), id, owner).run()
  if (!saved.meta.changes) throw new Error('Попытка обработки потеряла аренду')
}

async function deliver(env, reply) {
  if (reply.method === 'refreshBoard') {
    await refreshWeddingBoard(env, reply.chatId, reply.nowIso)
  } else {
    await telegram.tg(env, reply.method, reply.payload)
  }
}

async function processReceipt(id, env, receivedAt, run = null) {
  const owner = crypto.randomUUID()
  const receipt = run ? await claim(env.DB, id, owner, receivedAt) : await env.DB.prepare(`
    UPDATE seen_updates SET owner = ?, lease_until = ?
    WHERE update_id = ? AND replies IS NOT NULL AND lease_until <= ?
    RETURNING seen_at, replies
  `).bind(owner, expires(), id, receivedAt).first()
  if (!receipt) return

  try {
    let replies
    if (receipt.replies !== null) {
      replies = JSON.parse(receipt.replies)
    } else {
      replies = []
      // При повторе «завтра» отсчитывается от времени первой попытки.
      await run(replies, receipt.seen_at, owner)
      await checkpoint(env.DB, id, owner, replies)
    }

    // С этого момента повторная доставка возобновляет ответы и не вызывает роутер.
    while (replies.length) {
      let rejected = false
      try {
        await deliver(env, replies[0])
      } catch (error) {
        if (!(error instanceof telegram.TelegramRejection)) throw error
        // Например, Telegram больше не принимает ответ на старое нажатие кнопки.
        rejected = true
        console.warn('Telegram отклонил ответ', replies[0].method, error.code)
      }
      replies.shift()
      await checkpoint(env.DB, id, owner, replies, rejected)
    }
  } catch (error) {
    await env.DB.prepare(`
      UPDATE seen_updates SET owner = NULL, lease_until = '' WHERE update_id = ? AND owner = ?
    `).bind(id, owner).run()
    throw error
  }
}

export function processDelivery(update, env, receivedAt, route) {
  const id = update.update_id
  if (!Number.isSafeInteger(id)) return
  const message = update.message
  const key = update.callback_query?.id
    ? `button:${update.callback_query.id}`
    : `message:${message?.chat.id}:${message?.message_id ?? id}`
  return processReceipt(id, env, receivedAt, (replies, seenAt, owner) =>
    route(update, { ...env, delivery: { key, replies, id, owner } }, seenAt))
}

// Если входящая доставка уже прекратилась, незаконченные ответы подбирает минутный cron.
// Только обработчик входящего сообщения вправе заново выполнять саму команду.
export async function retryReplies(env, nowIso) {
  const { results } = await env.DB.prepare(`
    SELECT update_id FROM seen_updates WHERE replies IS NOT NULL AND lease_until <= ?
    ORDER BY seen_at LIMIT 10
  `).bind(nowIso).all()
  for (const { update_id: id } of results) {
    try {
      await processReceipt(id, env, nowIso)
    } catch (error) {
      console.warn('Повтор отправки отложен', error.name)
    }
  }
}
