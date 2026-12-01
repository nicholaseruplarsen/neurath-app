// Not part of this release: src/renderer/src/screens/ProjectsStatus.tsx was replaced by a stub with the same exports.
import { NotInRelease } from '../../../shared/removed-ui'
import type { ReactNode } from 'react';
import type { Field, ProjectStatus, ProjectsStatusView } from '../../../shared/project-status';
declare function __ProjectsStatus(): import("react").JSX.Element;
declare function __ProjectCards({ view, error, reload, onOpen }: {
    view: ProjectsStatusView | null;
    error: string | null;
    reload: () => void;
    onOpen: (chat: string) => void;
}): import("react").JSX.Element;
declare function __StatusRows({ p, onOpen, reload, hide }: {
    p: ProjectStatus;
    onOpen: (chat: string) => void;
    reload: () => void;
    hide?: boolean;
}): import("react").JSX.Element;
declare function __Row<T>({ label, field, children, hide }: {
    label: string;
    field: Field<T>;
    children: (v: T) => ReactNode;
    hide?: boolean;
}): import("react").JSX.Element | null;
export const ProjectsStatus = NotInRelease as unknown as typeof __ProjectsStatus
export const ProjectCards = NotInRelease as unknown as typeof __ProjectCards
export const StatusRows = NotInRelease as unknown as typeof __StatusRows
export const Row = NotInRelease as unknown as typeof __Row
