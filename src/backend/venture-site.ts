// Not part of this release: src/backend/venture-site.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { Site } from '../shared/venture';
declare class __VentureSite {
    private last;
    private asking;
    private askedAt;
    view(force?: boolean): Site;
    private ask;
}
export type VentureSite = __VentureSite
export const VentureSite = removed('VentureSite') as unknown as typeof __VentureSite
