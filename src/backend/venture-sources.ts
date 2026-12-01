// Not part of this release: src/backend/venture-sources.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { SourceDetails } from '../shared/venture';
import type { VentureHealth } from './venture-health';
declare class __VentureSources {
    private box;
    private cache;
    private last;
    private asking;
    private askedAt;
    constructor(box: VentureHealth, cache?: string | null);
    private remembered;
    view(force?: boolean): SourceDetails;
}
export type VentureSources = __VentureSources
export const VentureSources = removed('VentureSources') as unknown as typeof __VentureSources
