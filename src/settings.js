// Одни и те же значения нужны и HTTP API, и обработчикам чата, и фоновым задачам.
export function chatDefaults(env) {
  const raw = String(env.DEFAULT_REMIND_BEFORE_MIN ?? '').trim()
  const minutes = Number(raw)
  return {
    tz: env.DEFAULT_TZ || 'Europe/Moscow',
    digestTime: env.DEFAULT_DIGEST_TIME || '10:00',
    remindBeforeMin: raw && Number.isSafeInteger(minutes) && minutes >= 0 ? minutes : 30,
  }
}

export function allowedChats(env) {
  return (env.ALLOWED_CHATS ?? '').split(',').map((chat) => chat.trim()).filter(Boolean)
}
