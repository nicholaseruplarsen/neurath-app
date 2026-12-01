import * as fs from 'node:fs'
import { track } from './hot-scope'

export * from 'node:fs'

export function watch(...args: Parameters<typeof fs.watch>): fs.FSWatcher {
  const w = fs.watch(...args)
  const forget = track(() => w.close())
  w.on('close', forget)
  return w
}

export function watchFile(file: fs.PathLike, ...rest: any[]): fs.StatWatcher {
  const w = (fs.watchFile as (...a: any[]) => fs.StatWatcher)(file, ...rest)
  const listener = rest.find((r) => typeof r === 'function')
  track(() => fs.unwatchFile(file, listener))
  return w
}

export default { ...fs, watch, watchFile }
