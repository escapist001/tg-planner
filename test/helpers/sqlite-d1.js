import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'

// SQL и транзакции исполняет SQLite. Обёртка переводит только формат ответа D1.
export function sqliteD1() {
  const sqlite = new DatabaseSync(':memory:')
  const migrations = new URL('../../migrations/', import.meta.url)
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'))
  }

  function prepare(sql, values = []) {
    const statement = sqlite.prepare(sql)
    return {
      bind: (...args) => prepare(sql, args),
      first: () => statement.get(...values) ?? null,
      all: () => ({ results: statement.all(...values) }),
      run: () => ({ meta: { changes: statement.run(...values).changes } }),
    }
  }

  return {
    sqlite, prepare,
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const result = statements.map((statement) => statement.all())
        sqlite.exec('COMMIT')
        return result
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
}
