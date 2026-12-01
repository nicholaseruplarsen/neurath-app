import { copyFileSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, relative, resolve } from 'node:path'
import type { BackendMethod, BackendStatus } from '../shared/backend'
import type { FollowState } from '../shared/follow'
import type { Preview } from '../shared/preview'
import { TernWorkspace } from './tern'

export interface SaveDialog {
  defaultPath: string
  buttonLabel: string
  filters?: { name: string; extensions: string[] }[]
}

export interface IpcHost<Sender> {
  handle(channel: string, fn: (sender: Sender, ...args: any[]) => unknown): void
  backend: { call(method: BackendMethod, args: unknown[], from?: 'main' | 'float'): Promise<unknown>; restart(): void; readonly pid: number | undefined }
  windowOf?(sender: Sender): 'main' | 'float'
  hidden: boolean
  env: NodeJS.ProcessEnv
  saveDialog(sender: Sender, opts: SaveDialog): Promise<string | null>
  pickFolder(sender: Sender): Promise<string | null>
  openPath(path: string): Promise<string>
  openUrl(url: string): Promise<void>
  previewPdf(path: string, title: string): void
  trashItem(path: string): Promise<void>
  status(): BackendStatus
  follow(): FollowState
  preview(): Preview | null
  stopPreview(): void
  capture?(sender: Sender): Promise<Uint8Array>
}

const FORWARDED: [string, BackendMethod][] = [
  ['neurath:config', 'config'],
  ['sessions:list', 'sessions.list'],
  ['sessions:read', 'sessions.read'],
  ['sessions:activity', 'sessions.activity'],
  ['runlog:status', 'runlog.status'],
  ['runlog:experiments', 'runlog.experiments'],
  ['agents:list', 'agents.list'],
  ['agent:view', 'agent.view'],
  ['agent:send', 'agent.send'],
  ['agent:remove', 'agent.remove'],
  ['agent:update', 'agent.update'],
  ['agent:sendNow', 'agent.sendNow'],
  ['agent:commands', 'agent.commands'],
  ['agent:retry', 'agent.retry'],
  ['agent:discard', 'agent.discard'],
  ['agent:chats', 'agent.chats'],
  ['agent:newChat', 'agent.newChat'],
  ['agent:openChat', 'agent.openChat'],
  ['agent:renameChat', 'agent.renameChat'],
  ['agent:archiveChat', 'agent.archiveChat'],
  ['agent:searchChats', 'agent.searchChats'],
  ['agent:live', 'agent.live'],
  ['agent:stop', 'agent.stop'],
  ['attachments:add', 'attachments.add'],
  ['attachments:read', 'attachments.read'],
  ['sessions:attachment', 'sessions.attachment'],
  ['sessions:item', 'sessions.item'],
  ['sessions:search', 'sessions.search'],
  ['files:list', 'files.list'],
  ['files:read', 'files.read'],
  ['files:write', 'files.write'],
  ['files:search', 'files.search'],
  ['files:git', 'files.git'],
  ['files:image', 'files.image']
]

type Ref = { id: string; name: string }
type Source = { provider: string; id: string } | undefined

export interface Registered {
  tern: TernWorkspace
}

export function registerIpc<Sender>(host: IpcHost<Sender>): Registered {
  const { backend, hidden, env } = host
  for (const [channel, method] of FORWARDED) host.handle(channel, (_s, ...args) => backend.call(method, args))
  host.handle('backend:call', (s, method: unknown, ...args) => {
    if (typeof method !== 'string') throw new Error('backend:call needs a method name')
    return backend.call(method as BackendMethod, args, host.windowOf?.(s))
  })

  const saveTo = (sender: Sender, opts: SaveDialog) => (hidden && env.HARNESS_SAVE_PATH) || host.saveDialog(sender, opts)

  host.handle('sessions:export', async (sender, provider: string, id: string, suggested: string) => {
    const markdown = (await backend.call('sessions.export', [provider, id])) as string | null
    if (markdown === null) throw new Error('That session is no longer on this machine')
    const path = await saveTo(sender, { defaultPath: suggested, buttonLabel: 'Export', filters: [{ name: 'Markdown', extensions: ['md'] }] })
    if (!path) return null
    writeFileSync(path, markdown)
    return path
  })
  host.handle('attachments:save', async (sender, ref: Ref, source: Source) => {
    const path = await saveTo(sender, { defaultPath: ref.name, buttonLabel: 'Save' })
    if (!path) return null
    return backend.call('attachments.saveTo', [ref.id, path, source])
  })
  host.handle('attachments:open', async (_s, ref: Ref, source: Source) => {
    const copy = (await backend.call('attachments.export', [ref, source])) as { path: string; kind: string }
    if (copy.kind === 'text') throw new Error('Text files are only shown inside Neurath, so nothing in them can run')
    if (!hidden) {
      const failure = await host.openPath(copy.path)
      if (failure) throw new Error(failure)
    }
    return copy.path
  })
  host.handle('agent:openInClaudeApp', async (_s, id: string) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new Error(`${id} is not a Claude Code session id`)
    const url = `claude://resume?session=${id}`
    if (!hidden) await host.openUrl(url)
    return url
  })
  host.handle('attachments:previewPdf', async (_s, ref: Ref, source: Source) => {
    const copy = (await backend.call('attachments.export', [ref, source])) as { path: string; kind: string }
    if (copy.kind !== 'pdf') throw new Error(`${ref.name} is not a PDF`)
    host.previewPdf(copy.path, ref.name)
    return copy.path
  })
  host.handle('files:openImage', async (_s, path: string) => {
    await backend.call('files.image', [path])
    if (!hidden) {
      const failure = await host.openPath(path)
      if (failure) throw new Error(failure)
    }
    return path
  })
  host.handle('files:trash', async (_s, root: string, rel: string) => {
    const base = resolve(root)
    const full = resolve(base, rel)
    const r = relative(base, full)
    if (!r || r.startsWith('..') || isAbsolute(r)) throw new Error(`${rel} isn’t inside ${root}`)
    await host.trashItem(full)
  })
  host.handle('files:saveCopy', async (sender, root: string, rel: string) => {
    const base = resolve(root)
    const file = resolve(base, rel)
    const inside = relative(base, file)
    if (!isAbsolute(root) || !inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error(`${rel} is outside ${root}`)
    const target = await saveTo(sender, { defaultPath: basename(file), buttonLabel: 'Save' })
    if (!target) return null
    copyFileSync(file, target)
    return target
  })
  host.handle('files:pick', (sender) => (hidden && env.HARNESS_PICK_PATH) || host.pickFolder(sender))
  host.handle('window:capture', (sender) => {
    if (!host.capture) throw new Error('No window to capture here')
    return host.capture(sender)
  })
  host.handle('backend:status', () => host.status())
  host.handle('backend:restart', () => backend.restart())
  host.handle('backend:pid', () => backend.pid)
  host.handle('follow:state', () => host.follow())
  host.handle('preview:state', () => host.preview())
  host.handle('preview:stop', () => host.stopPreview())

  const tern = new TernWorkspace(env, hidden)
  host.handle('tern:status', () => tern.status())
  host.handle('tern:retry', () => tern.retry())
  host.handle('tern:mode', () => tern.mode())
  host.handle('tern:setMode', (_s, mode: unknown) => {
    if (mode !== 'shared' && mode !== 'separate') throw new Error(`Unknown Tern mode: ${String(mode)}`)
    return tern.setMode(mode)
  })
  return { tern }
}
