// Not part of this release: src/renderer/src/data/venture-overview.ts was replaced by a stub with the same exports.
import { removed } from '../../../shared/removed'
import type { IconName } from '@/components/icons';
import type { BoxStats, Flow, FlowHealth, Health, R2Usage, Site, SourceDetail, SourceDetails } from '../../../shared/venture';
export type { Flow, FlowHealth, SourceDetail } from '../../../shared/venture';
export interface OverviewData {
    health: Health;
    flow: Flow;
    sources?: SourceDetails;
    site?: Site;
    r2?: R2Usage;
    stats?: BoxStats | null;
    root?: string;
}
declare function __useOverview(): import("./polled").Polled<OverviewData | null>;
export interface FlowLink {
    label: string;
    title: string;
    href?: string;
    file?: string;
    copy?: string;
}
export interface FlowRow {
    key: string;
    name: string;
    health: FlowHealth;
    value: string;
    title: string;
    href?: string;
}
export interface FlowNode {
    id: string;
    column: string;
    name: string;
    icon?: IconName;
    health: FlowHealth;
    line: string;
    stats?: string[];
    rows?: FlowRow[];
    meters?: {
        label: string;
        share: number;
        text: string;
        plain?: boolean;
        title?: string;
    }[];
    links?: FlowLink[];
    facts: [string, string][];
    problems: string[];
    tail?: {
        title: string;
        lines: string[];
    }[];
    small?: boolean;
    detail?: SourceDetail;
    rate?: {
        in: number;
        out: number;
        who: string[];
    };
}
export interface FlowColumn {
    id: string;
    label: string;
    hint: string;
    bare?: boolean;
}
declare const __COLUMNS: FlowColumn[];
export interface ColumnHead {
    title: string;
    health: FlowHealth;
    line: string;
    stats?: string[];
    meters?: {
        label: string;
        share: number;
        text: string;
        plain?: boolean;
        title?: string;
    }[];
    links?: FlowLink[];
    gauges?: {
        label: string;
        value: string;
        heat: number;
        title: string;
    }[];
    rates?: {
        title: string;
        top: [string, string];
        bottom: [string, string];
    }[];
}
declare function __columnHeads(data: OverviewData, nodes?: FlowNode[]): Partial<Record<string, ColumnHead>>;
declare function __flowNodes(data: OverviewData, now: number): FlowNode[];
declare function __flowEdges(nodes: FlowNode[]): [string, string][];
export const useOverview = removed('useOverview') as unknown as typeof __useOverview
export const COLUMNS = removed('COLUMNS') as unknown as typeof __COLUMNS
export const columnHeads = removed('columnHeads') as unknown as typeof __columnHeads
export const flowNodes = removed('flowNodes') as unknown as typeof __flowNodes
export const flowEdges = removed('flowEdges') as unknown as typeof __flowEdges
