-- Все обработанные до обновления события сохраняют прежнее значение «готово».
ALTER TABLE seen_updates ADD COLUMN owner TEXT;
ALTER TABLE seen_updates ADD COLUMN lease_until TEXT;
ALTER TABLE seen_updates ADD COLUMN replies TEXT;
ALTER TABLE seen_updates ADD COLUMN snooze_result TEXT;
ALTER TABLE seen_updates ADD COLUMN failed_replies INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_pending_replies ON seen_updates(lease_until) WHERE replies IS NOT NULL;

-- Ключ появляется только у задач, созданных входящим сообщением или кнопкой.
ALTER TABLE tasks ADD COLUMN source_key TEXT;
CREATE UNIQUE INDEX idx_tasks_source ON tasks(source_key) WHERE source_key IS NOT NULL;
