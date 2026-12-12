import { readFileSync } from 'node:fs'

export const chapters = ['foundations', 'advanced'].flatMap(part =>
  JSON.parse(readFileSync(new URL(`./public/course/${part}.json`, import.meta.url), 'utf8'))
)

export const exercises = new Map()
for (const chapter of chapters) {
  chapter.levels.forEach((level, i) => {
    exercises.set(`${chapter.id}-${i + 1}`, level)
  })
}
