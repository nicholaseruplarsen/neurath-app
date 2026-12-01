// Not part of this release: src/backend/venture-flow.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { Flow } from '../shared/venture';
import type { VentureHealth } from './venture-health';
declare class __VentureFlow {
    private box;
    private dir;
    private cache;
    private last;
    private asking;
    private askedAt;
    constructor(box: VentureHealth, dir?: string, cache?: string | null);
    private remembered;
    private remember;
    view(force?: boolean): Flow;
}
export type VentureFlow = __VentureFlow
export const VentureFlow = removed('VentureFlow') as unknown as typeof __VentureFlow
