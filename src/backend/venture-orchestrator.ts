// Not part of this release: src/backend/venture-orchestrator.ts was replaced by a stub with the same exports.
import { removed } from '../shared/removed'
import type { ManagedChat } from './chats';
declare const __MEMBERS: {
    title: string;
    repo: string | null;
    role: string;
}[];
declare function __memberSpec(c: Pick<ManagedChat, 'title'>): (typeof MEMBERS)[number] | undefined;
declare function __ensureOrchestrator(dir: string, root: string): {
    id: string;
    members: ManagedChat[];
};
declare function __orchestratorPrompt(members: ManagedChat[], cwd: string): string;
export const ORCHESTRATOR_TITLE = "Venture orchestrator"
export const MEMBERS = removed('MEMBERS') as unknown as typeof __MEMBERS
export const memberSpec = removed('memberSpec') as unknown as typeof __memberSpec
export const ensureOrchestrator = removed('ensureOrchestrator') as unknown as typeof __ensureOrchestrator
export const orchestratorPrompt = removed('orchestratorPrompt') as unknown as typeof __orchestratorPrompt
