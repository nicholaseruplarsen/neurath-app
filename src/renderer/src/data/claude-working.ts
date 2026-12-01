import defaultSheet from '@/assets/claude-working/default.webp'
import thinkSheet from '@/assets/claude-working/think.webp'
import searchSheet from '@/assets/claude-working/search.webp'
import readSheet from '@/assets/claude-working/read.webp'
import codeSheet from '@/assets/claude-working/code.webp'
import writeSheet from '@/assets/claude-working/write.webp'

export const workingSheets = {
  default: { url: defaultSheet, frames: 40, rest: 38, frameMs: 33.3333 },
  think: { url: thinkSheet, frames: 110, rest: 95, frameMs: 33.3333 },
  search: { url: searchSheet, frames: 20, rest: 4, frameMs: 33.3333 },
  read: { url: readSheet, frames: 60, rest: 44, frameMs: 33.3333 },
  code: { url: codeSheet, frames: 75, rest: 74, frameMs: 33.3333 },
  write: { url: writeSheet, frames: 60, rest: 36, frameMs: 33.3333 },
} as const

export type WorkingActivity = keyof typeof workingSheets
