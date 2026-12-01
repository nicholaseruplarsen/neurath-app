// Not part of this release: src/backend/r2-volumes.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { R2Prefix, R2Volumes } from '../shared/skypilot';
interface Obj {
    key: string;
    size: number;
    last_modified: string;
}
declare function __sumPrefixes(bucket: string, objs: Obj[]): R2Prefix[];
declare class __R2VolumesView {
    private last;
    private asking;
    private askedAt;
    view(force?: boolean): R2Volumes;
    private ask;
}
export type R2VolumesView = __R2VolumesView
export type {};
export const sumPrefixes = removed('sumPrefixes') as unknown as typeof __sumPrefixes
export const R2VolumesView = removed('R2VolumesView') as unknown as typeof __R2VolumesView
