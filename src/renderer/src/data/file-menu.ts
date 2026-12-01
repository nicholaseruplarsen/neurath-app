import { useEffect, type RefObject } from 'react'
import { CONTEXT_ITEMS_EVENT, type ContextItem } from '@/data/closed-cards'
import { openFolderInFiles, openInFiles } from '@/data/open-file'
import { menuError } from '@/data/menu'

export function useFileMenu(tree: RefObject<HTMLElement | null>, root: string, where: 'explorer' | 'pane', onMac: boolean): void {
  useEffect(() => {
    const el = tree.current
    if (!el) return
    const add = (e: Event) => {
      const row = (e.target as HTMLElement).closest<HTMLButtonElement>('.tree-row[data-path]')
      if (!row) return
      const rel = row.dataset.path!
      const dir = !row.dataset.file
      const full = `${root === '/' ? '' : root.replace(/\/+$/, '')}/${rel}`
      const notMac = 'This file is only on devbox, not synced to this Mac'
      const items: ContextItem[] = [
        { label: dir ? 'Expand' : 'Open', key: 'o', run: () => row.click() },
        {
          label: 'Show in Finder',
          key: 'f',
          disabled: onMac ? undefined : notMac,
          run: () => Promise.resolve(window.neurath.call('files.reveal', full)).catch(menuError)
        },
        {
          label: 'Open in File explorer',
          key: 'e',
          disabled: where === 'explorer' ? 'This is File explorer' : onMac ? undefined : 'File explorer reads this Mac’s files, and this one is only on devbox',
          run: () => {
            if (!dir) return openInFiles(full, root)
            const parts = rel.split('/')
            openFolderInFiles(root, parts.map((_, i) => parts.slice(0, i + 1).join('/')))
          }
        },
        { label: 'Copy path', key: 'c', separator: true, run: () => navigator.clipboard.writeText(full) },
        { label: 'Copy relative path', key: 'r', run: () => navigator.clipboard.writeText(rel) }
      ]
      ;(e as CustomEvent<{ items: ContextItem[] }>).detail.items.push(...items)
    }
    el.addEventListener(CONTEXT_ITEMS_EVENT, add)
    return () => el.removeEventListener(CONTEXT_ITEMS_EVENT, add)
  }, [tree, root, where, onMac])
}
