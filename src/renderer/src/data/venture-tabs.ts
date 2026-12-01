// Not part of this release: src/renderer/src/data/venture-tabs.ts was replaced by a stub with the same exports.
import { removed } from '../../../shared/removed'
import type { IconName } from '@/components/icons';
export type AppsView = 'programs' | 'questions';
export type WrTab = (typeof WR_TABS)[number];
export type WrPanel = Exclude<WrTab, 'data' | 'applications'>;
declare const __isPanel: (t: WrTab) => t is WrPanel;
declare const __wrTabOf: (stored: unknown) => WrTab;
declare const __WR_TAB_INFO: Record<WrTab, {
    label: string;
    icon: IconName;
    title: string;
}>;
declare const __wrDashboardUrl: (panel: WrPanel, theme: 'dark' | 'light') => string;
export const WR_TAB_KEY = "venture.tab"
export const APPS_OPEN_KEY = "venture.apps.open"
export const APPS_VIEW_KEY = "venture.apps.view"
export const WR_TABS = ['data', 'markets', 'forecast', 'proof', 'applications'] as const
export const isPanel = removed('isPanel') as unknown as typeof __isPanel
export const wrTabOf = removed('wrTabOf') as unknown as typeof __wrTabOf
export const WR_TAB_INFO = removed('WR_TAB_INFO') as unknown as typeof __WR_TAB_INFO
export const WR_FRONTEND = "http://127.0.0.1:5173"
export const wrDashboardUrl = removed('wrDashboardUrl') as unknown as typeof __wrDashboardUrl
