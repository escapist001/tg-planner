import { copyFile, mkdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const outDir = resolve(root, 'dist', 'planner-demo')

// В артефакт Pages попадают только эти файлы. Бот, его конфигурация и миграции
// лежат в том же репозитории, поэтому копирование всего каталога здесь не подходит.
const files = [
  ['demo/index.html', 'index.html'],
  ['demo/style.css', 'style.css'],
  ['demo/app.js', 'app.js'],
  ['demo/agenda.js', 'agenda.js'],
  ['demo/calendar.js', 'calendar.js'],
  ['demo/assets/paper-plane.webp', 'assets/paper-plane.webp'],
  ['demo/assets/onest.woff2', 'assets/onest.woff2'],
  ['demo/assets/onest-OFL.txt', 'assets/onest-OFL.txt'],
  ['src/parse/ru-dates.js', 'core/parse/ru-dates.js'],
  ['src/repeat.js', 'core/repeat.js'],
  ['src/time.js', 'core/time.js'],
]
await rm(outDir, { recursive: true, force: true })
for (const [source, target] of files) {
  const dest = resolve(outDir, target)
  await mkdir(dirname(dest), { recursive: true })
  await copyFile(resolve(root, source), dest)
}
console.log('Демо собрано в dist/planner-demo')
