// Not part of this release: src/backend/venture.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { SessionSummary } from '../shared/sessions';
import type { Health, VentureView } from '../shared/venture';
declare function __ventureRoot(): string;
declare function __ventureView(root: string, sessions: () => Promise<SessionSummary[]>, health: () => Health): Promise<VentureView>;
export const ventureRoot = removed('ventureRoot') as unknown as typeof __ventureRoot
export const ventureView = removed('ventureView') as unknown as typeof __ventureView
