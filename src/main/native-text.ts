import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function installNativeTextInput(): void {
  if (process.platform !== 'darwin') return
  const source = join(app.getAppPath(), 'src/main/native/text-input.m')
  if (!existsSync(source)) return
  const dir = join(homedir(), '.neurath', 'cache', 'native-text')
  const marker = join(dir, 'loaded')
  if (existsSync(marker) && !alive(Number(readFileSync(marker, 'utf8')))) {
    rmSync(marker, { force: true })
    console.warn(`[native-text] the last launch with it didn't quit cleanly; skipped this once`)
    return
  }
  const hash = createHash('sha1').update(readFileSync(source)).update(process.versions.electron).update(process.arch).digest('hex').slice(0, 12)
  const lib = join(dir, `text-input-${hash}.node`)
  const load = (): void => {
    const font = join(app.getAppPath(), 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')
    if (existsSync(font)) process.env.NEURATH_TEXT_FONT = font
    try {
      writeFileSync(marker, String(process.pid))
      app.once('will-quit', () => {
        if (existsSync(marker) && readFileSync(marker, 'utf8') === String(process.pid)) rmSync(marker, { force: true })
      })
      process.dlopen({ exports: {} } as NodeJS.Module, lib)
    } catch (err) {
      rmSync(marker, { force: true })
      console.warn('[native-text] could not load:', err)
    }
  }
  if (existsSync(lib)) return load()
  mkdirSync(dir, { recursive: true })
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
  execFile(
    'clang',
    ['-fobjc-arc', '-bundle', '-undefined', 'dynamic_lookup', '-framework', 'AppKit', '-framework', 'CoreText', '-arch', arch, '-mmacosx-version-min=12.0', '-O2', '-o', lib, source],
    { timeout: 120_000 },
    (err, _out, stderr) => (err ? console.warn('[native-text] clang failed; Apple autocorrect stays off:', stderr || err.message) : load())
  )
}

function alive(pid: number): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
