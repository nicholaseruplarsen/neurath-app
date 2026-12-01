// Not part of this release: src/backend/venture-watchdog.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { Health, Watchdog } from '../shared/venture';
import type { AgentConfig } from './agent';
declare function __groupOf(job: string, error: string | null): string;
declare function __sigOf(error: string): string;
declare class __VentureWatchdog {
    private config;
    private root;
    private host;
    private remoteDir;
    readonly active: boolean;
    constructor(config: AgentConfig, root: string, host: string, remoteDir: string, active: boolean);
    private file;
    private read;
    private write;
    chatId(): string | null;
    private ensureChat;
    private retire;
    view(): Watchdog;
    setEnabled(enabled: boolean): Watchdog;
    start(): void;
    observe(h: Health): string | null;
    private wake;
    private digest;
}
export type VentureWatchdog = __VentureWatchdog
export const groupOf = removed('groupOf') as unknown as typeof __groupOf
export const sigOf = removed('sigOf') as unknown as typeof __sigOf
export const VentureWatchdog = removed('VentureWatchdog') as unknown as typeof __VentureWatchdog
