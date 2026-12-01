import { mkdirSync, readFileSync, watch } from 'node:fs'
import { basename, dirname } from 'node:path'

export function watchFile(file: string, onChange: (text: string) => void): () => void {
  mkdirSync(dirname(file), { recursive: true })
  let last: string | null = null
  let timer: NodeJS.Timeout | undefined
  const read = () => {
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
    }
    if (text === last) return
    last = text
    onChange(text)
  }
  const watcher = watch(dirname(file), (_event, name) => {
    if (name && name !== basename(file)) return
    clearTimeout(timer)
    timer = setTimeout(read, 15)
  })
  read()
  return () => {
    clearTimeout(timer)
    watcher.close()
  }
}
