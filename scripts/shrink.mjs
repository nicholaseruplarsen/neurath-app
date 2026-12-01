import { spawnSync } from 'node:child_process'
import { existsSync, renameSync, rmSync } from 'node:fs'

export const MAX_WIDTH = 1200

export const shotPath = (out, fullSize) => (fullSize ? out : /\.(png|jpe?g)$/i.test(out) ? out.replace(/\.(png|jpe?g)$/i, '.jpg') : `${out}.jpg`)

const ok = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' }).status === 0

function sips(png, tmp) {
  if (process.platform !== 'darwin') return false
  const w = Number(spawnSync('sips', ['-g', 'pixelWidth', png], { encoding: 'utf8' }).stdout?.match(/pixelWidth: (\d+)/)?.[1])
  if (!w) return false
  return ok('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', ...(w > MAX_WIDTH ? ['--resampleWidth', String(MAX_WIDTH)] : []), png, '--out', tmp])
}

const ffmpeg = (png, tmp) => ok('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-vf', `scale='min(${MAX_WIDTH},iw)':-2`, '-q:v', '4', tmp])

export function shrink(png, dest) {
  if (png === dest) return dest
  const tmp = `${dest}.tmp.jpg`
  if ((sips(png, tmp) || ffmpeg(png, tmp)) && existsSync(tmp)) {
    renameSync(tmp, dest)
    rmSync(png, { force: true })
    return dest
  }
  rmSync(tmp, { force: true })
  const keep = dest.replace(/\.jpg$/, '.png')
  if (png !== keep) renameSync(png, keep)
  console.error(`No sips or ffmpeg to shrink the shot: kept the full-size PNG ${keep}.`)
  return keep
}
