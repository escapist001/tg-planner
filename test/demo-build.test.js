import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../', import.meta.url))

it('Pages публикует только демо и неизменённое ядро планера', () => {
  execFileSync(process.execPath, ['scripts/build-demo.mjs'], { cwd: root })
  const output = resolve(root, 'dist/planner-demo')
  const files = readdirSync(output, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name).slice(output.length + 1).replaceAll('\\', '/'))
    .sort()
  expect(files).toEqual([
    'agenda.js', 'app.js', 'assets/onest-OFL.txt', 'assets/onest.woff2', 'assets/paper-plane.webp',
    'calendar.js', 'core/parse/ru-dates.js', 'core/repeat.js', 'core/time.js', 'index.html', 'style.css',
  ])
  for (const module of ['parse/ru-dates.js', 'repeat.js', 'time.js']) {
    expect(readFileSync(resolve(output, 'core', module))).toEqual(readFileSync(resolve(root, 'src', module)))
  }
})
