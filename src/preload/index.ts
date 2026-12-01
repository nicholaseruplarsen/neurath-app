import { contextBridge, ipcRenderer } from 'electron'
import type { ActivityView, Provider, SearchMatch, SessionItem, SessionStores, SessionSummary, SessionTranscript } from '../shared/sessions'
import type { ExperimentsResult, RunlogStatus } from '../shared/runlog'
import type { BackendStatus } from '../shared/backend'
import type { TernMode, TernStatus } from '../shared/tern'
import type { AgentsResult } from '../shared/agents'
import type { FollowState } from '../shared/follow'
import type { Preview } from '../shared/preview'
import type { AgentStatus, AgentView, ChatMatch, ChatSummary, LiveReply, ChatCommands } from '../shared/agent'
import type { DirListing, FileContent, GitInfo, FileSearch, FileWrite } from '../shared/files'
import type { Attachment, AttachmentData, AttachmentRef } from '../shared/attachments'

const api = {
  platform: process.platform,
  call: <T = unknown>(method: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke('backend:call', method, ...args),
  capture: (): Promise<Uint8Array> => ipcRenderer.invoke('window:capture'),
  config: (): Promise<{ demo: boolean; stores: SessionStores; runlogUrl: string; filesRoot: string }> => ipcRenderer.invoke('neurath:config'),
  sessions: {
    list: (): Promise<SessionSummary[]> => ipcRenderer.invoke('sessions:list'),
    read: (provider: Provider, id: string, limit?: number): Promise<SessionTranscript | null> => ipcRenderer.invoke('sessions:read', provider, id, limit),
    item: (provider: Provider, id: string, index: number, cold?: boolean): Promise<SessionItem | null> => ipcRenderer.invoke('sessions:item', provider, id, index, cold),
    search: (provider: Provider, id: string, query: string): Promise<SearchMatch[]> => ipcRenderer.invoke('sessions:search', provider, id, query),
    export: (provider: Provider, id: string, suggested: string): Promise<string | null> => ipcRenderer.invoke('sessions:export', provider, id, suggested),
    activity: (): Promise<ActivityView> => ipcRenderer.invoke('sessions:activity'),
    attachment: (provider: Provider, id: string, attachmentId: string): Promise<AttachmentData | null> => ipcRenderer.invoke('sessions:attachment', provider, id, attachmentId)
  },
  attachments: {
    add: (name: string, bytes: Uint8Array): Promise<Attachment> => ipcRenderer.invoke('attachments:add', name, bytes),
    read: (id: string): Promise<AttachmentData | null> => ipcRenderer.invoke('attachments:read', id),
    save: (ref: AttachmentRef, source?: { provider: Provider; id: string }): Promise<string | null> => ipcRenderer.invoke('attachments:save', ref, source),
    open: (ref: AttachmentRef, source?: { provider: Provider; id: string }): Promise<string> => ipcRenderer.invoke('attachments:open', ref, source),
    previewPdf: (ref: AttachmentRef, source?: { provider: Provider; id: string }): Promise<string> => ipcRenderer.invoke('attachments:previewPdf', ref, source)
  },
  backend: {
    status: (): Promise<BackendStatus> => ipcRenderer.invoke('backend:status'),
    restart: (): Promise<void> => ipcRenderer.invoke('backend:restart'),
    pid: (): Promise<number | undefined> => ipcRenderer.invoke('backend:pid'),
    onStatus: (fn: (s: BackendStatus) => void): (() => void) => {
      const listener = (_e: unknown, s: BackendStatus) => fn(s)
      ipcRenderer.on('backend:status', listener)
      return () => ipcRenderer.removeListener('backend:status', listener)
    }
  },
  runlog: {
    status: (): Promise<RunlogStatus> => ipcRenderer.invoke('runlog:status'),
    experiments: (): Promise<ExperimentsResult> => ipcRenderer.invoke('runlog:experiments')
  },
  tern: {
    status: (): Promise<TernStatus> => ipcRenderer.invoke('tern:status'),
    retry: (): Promise<TernStatus> => ipcRenderer.invoke('tern:retry'),
    mode: (): Promise<TernMode> => ipcRenderer.invoke('tern:mode'),
    setMode: (mode: TernMode): Promise<TernStatus> => ipcRenderer.invoke('tern:setMode', mode)
  },
  agents: {
    list: (fresh = false): Promise<AgentsResult> => ipcRenderer.invoke('agents:list', fresh)
  },
  agent: {
    view: (limit?: number): Promise<AgentView> => ipcRenderer.invoke('agent:view', limit),
    send: (text: string, attachments: AttachmentRef[] = [], nonce?: string, chat?: string): Promise<AgentStatus> => ipcRenderer.invoke('agent:send', text, attachments, nonce, chat),
    remove: (id: string): Promise<AgentStatus> => ipcRenderer.invoke('agent:remove', id),
    update: (id: string, text: string, attachments: AttachmentRef[]): Promise<AgentStatus> => ipcRenderer.invoke('agent:update', id, text, attachments),
    sendNow: (id: string): Promise<AgentStatus> => ipcRenderer.invoke('agent:sendNow', id),
    commands: (): Promise<ChatCommands> => ipcRenderer.invoke('agent:commands'),
    retry: (id: string): Promise<AgentStatus> => ipcRenderer.invoke('agent:retry', id),
    discard: (id: string): Promise<AgentStatus> => ipcRenderer.invoke('agent:discard', id),
    chats: (): Promise<ChatSummary[]> => ipcRenderer.invoke('agent:chats'),
    newChat: (): Promise<AgentStatus> => ipcRenderer.invoke('agent:newChat'),
    openChat: (id: string): Promise<AgentStatus> => ipcRenderer.invoke('agent:openChat', id),
    renameChat: (id: string, title: string): Promise<ChatSummary[]> => ipcRenderer.invoke('agent:renameChat', id, title),
    archiveChat: (id: string, archived: boolean): Promise<ChatSummary[]> => ipcRenderer.invoke('agent:archiveChat', id, archived),
    openInClaudeApp: (id: string): Promise<string> => ipcRenderer.invoke('agent:openInClaudeApp', id),
    searchChats: (query: string, includeArchived: boolean): Promise<ChatMatch[]> => ipcRenderer.invoke('agent:searchChats', query, includeArchived),
    live: (): Promise<LiveReply | null> => ipcRenderer.invoke('agent:live'),
    stop: (): Promise<AgentStatus> => ipcRenderer.invoke('agent:stop')
  },
  files: {
    list: (root: string, path: string): Promise<DirListing> => ipcRenderer.invoke('files:list', root, path),
    read: (root: string, path: string): Promise<FileContent> => ipcRenderer.invoke('files:read', root, path),
    write: (root: string, path: string, text: string, was: string): Promise<FileWrite> => ipcRenderer.invoke('files:write', root, path, text, was),
    trash: (root: string, path: string): Promise<void> => ipcRenderer.invoke('files:trash', root, path),
    search: (query: string): Promise<FileSearch> => ipcRenderer.invoke('files:search', query),
    git: (root: string): Promise<GitInfo | null> => ipcRenderer.invoke('files:git', root),
    image: (path: string): Promise<AttachmentData & { width?: number; height?: number }> => ipcRenderer.invoke('files:image', path),
    openImage: (path: string): Promise<string> => ipcRenderer.invoke('files:openImage', path),
    saveCopy: (root: string, path: string): Promise<string | null> => ipcRenderer.invoke('files:saveCopy', root, path),
    pick: (): Promise<string | null> => ipcRenderer.invoke('files:pick')
  },
  preview: {
    state: (): Promise<Preview | null> => ipcRenderer.invoke('preview:state'),
    onChange: (fn: (p: Preview | null) => void): (() => void) => {
      const listener = (_e: unknown, p: Preview | null) => fn(p)
      ipcRenderer.on('preview:state', listener)
      return () => ipcRenderer.removeListener('preview:state', listener)
    },
    stop: (): Promise<void> => ipcRenderer.invoke('preview:stop')
  },
  float: {
    open: (id: string, title: string, slot: number): Promise<boolean> => ipcRenderer.invoke('float:open', id, title, slot),
    close: (id: string): Promise<void> => ipcRenderer.invoke('float:close', id),
    warm: (id: string, title: string, slot: number): Promise<boolean> => ipcRenderer.invoke('float:warm', id, title, slot),
    destroy: (id: string): Promise<void> => ipcRenderer.invoke('float:destroy', id),
    minimize: (): Promise<void> => ipcRenderer.invoke('float:minimize'),
    moveTo: (x: number, y: number): void => ipcRenderer.send('float:moveTo', x, y),
    focusMain: (): Promise<void> => ipcRenderer.invoke('float:focusMain'),
    onTop: (id: string, on?: boolean): Promise<boolean> => ipcRenderer.invoke('float:onTop', id, on),
    isOnTop: (id: string): Promise<boolean> => ipcRenderer.invoke('float:isOnTop', id),
    onClosed: (fn: (id: string) => void): (() => void) => {
      const listener = (_e: unknown, id: string) => fn(id)
      ipcRenderer.on('float:closed', listener)
      return () => ipcRenderer.removeListener('float:closed', listener)
    }
  },
  follow: {
    state: (): Promise<FollowState> => ipcRenderer.invoke('follow:state'),
    onState: (fn: (s: FollowState) => void): (() => void) => {
      const listener = (_e: unknown, s: FollowState) => fn(s)
      ipcRenderer.on('follow:state', listener)
      return () => ipcRenderer.removeListener('follow:state', listener)
    }
  }
}

export type NeurathApi = Omit<typeof api, 'float'> & { float?: typeof api.float }

contextBridge.exposeInMainWorld('neurath', api)
