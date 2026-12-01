// Not part of this release: src/backend/venture-health.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { Health, LogId, VentureLog } from '../shared/venture';
declare class __VentureHealth {
    readonly host: string;
    private ssh;
    readonly dir: string;
    private cache;
    private last;
    private asking;
    private askedAt;
    onProbe: ((h: Health) => void) | null;
    constructor(host?: string, ssh?: string, dir?: string, cache?: string | null);
    private remembered;
    private remember;
    view(): Health;
    private logs;
    log(id: LogId): Promise<VentureLog>;
    private readLog;
    terminalArgs(kind: LogId | 'shell', cols: number, rows: number): string[];
    get sshCommand(): string;
    private shared;
    followCommand(id: LogId): string;
    private probe;
    remote(command: string, input: string): Promise<string>;
}
export type VentureHealth = __VentureHealth
export const VentureHealth = removed('VentureHealth') as unknown as typeof __VentureHealth
