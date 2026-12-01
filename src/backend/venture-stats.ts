// Not part of this release: src/backend/venture-stats.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { BoxStats } from '../shared/venture';
import type { VentureHealth } from './venture-health';
declare class __VentureStats {
    private box;
    private hosts;
    private last;
    private asking;
    private askedAt;
    constructor(box: VentureHealth, hosts?: () => string[]);
    view(): BoxStats | null;
}
export type VentureStats = __VentureStats
export const VentureStats = removed('VentureStats') as unknown as typeof __VentureStats
