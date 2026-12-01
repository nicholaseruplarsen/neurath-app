import { usePolled, warm } from '@/data/polled'
import type { NotebookList, NotebookProject, NotebookStatus } from '../../../shared/notebooks'

export const NOTEBOOKS_OPEN_KEY = 'notebooks.open'
export const NOTEBOOKS_WIDTH_KEY = 'notebooks.listWidth'
export const NOTEBOOKS_FOLDED_KEY = 'notebooks.folded'

export interface NotebookRef {
  project: NotebookProject
  name: string
}

const call = <T>(method: string, ...args: unknown[]) => window.neurath.call<T>(method, ...args)
const loadStatus = () => call<NotebookStatus | null>('notebooks.status')
const loadList = () => call<NotebookList | null>('notebooks.list')

export const useNotebookStatus = () => usePolled<NotebookStatus | null>('notebooks.status', loadStatus, 20_000, false)
export const useNotebookList = () => usePolled<NotebookList | null>('notebooks.list', loadList, 30_000)

export function warmNotebooks(): void {
  void warm('notebooks.status', loadStatus)
  void warm('notebooks.list', loadList)
}
