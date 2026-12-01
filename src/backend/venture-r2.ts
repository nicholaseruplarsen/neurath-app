// Not part of this release: src/backend/venture-r2.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { R2Usage } from '../shared/venture';
declare function __cfBinary(): string;
declare class __VentureR2 {
    private last;
    private asking;
    private askedAt;
    private account;
    view(force?: boolean): R2Usage;
    private ask;
}
export type VentureR2 = __VentureR2
export const cfBinary = removed('cfBinary') as unknown as typeof __cfBinary
export const VentureR2 = removed('VentureR2') as unknown as typeof __VentureR2
