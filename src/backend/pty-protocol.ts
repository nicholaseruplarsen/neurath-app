import { homedir } from 'node:os'
import { join } from 'node:path'

export const PTY_PROTOCOL = 2

export const ptyHostDir = (): string => process.env.NEURATH_PTY_HOST_DIR || join(homedir(), '.neurath', 'pty-host')
export const ptyHostSocket = (dir: string): string => join(dir, `pty-${PTY_PROTOCOL}.sock`)

export type PtyRequest =
  | { n: number; op: 'open'; command: string; args: string[]; cwd?: string; env: Record<string, string>; resizable: boolean; keepMs: number }
  | { n: number; op: 'read'; id: string; from: number; wait: number }
  | { n: number; op: 'write'; id: string; data: string }
  | { n: number; op: 'tail'; id: string; bytes: number }
  | { n: number; op: 'resize'; id: string; cols: number; rows: number }
  | { n: number; op: 'close'; id: string }
  | { n: number; op: 'ping' }

export type PtyReply = { n: number; ok: true; value?: unknown } | { n: number; ok: false; error: string }
