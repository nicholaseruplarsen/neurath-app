import { createContext, useContext, useMemo } from 'react'
import { useKbIndex } from '@/data/notes'
import { useSessions } from '@/data/sessions'

export interface FileRefScope {
  bases: string[]
  post?: string
  where: 'pane' | 'files'
}

export const FileRefScopeContext = createContext<FileRefScope | null>(null)

export const useFileRefScope = () => useContext(FileRefScopeContext)

export function usePostScope(postId: string): FileRefScope {
  const index = useKbIndex()
  const { sessions } = useSessions()
  const posts = index.value?.posts
  const chats = useMemo(() => {
    const out: string[] = []
    let p = posts?.find((x) => x.id === postId)
    while (p) {
      for (const c of [p.updatedChat, p.createdChat]) if (c && !out.includes(c)) out.push(c)
      const parent = p.parent
      p = parent ? posts?.find((x) => x.id === parent) : undefined
    }
    return out
  }, [posts, postId])
  const key = chats
    .map((c) => sessions.find((s) => s.id === c || s.id.startsWith(c))?.cwd)
    .filter((d, i, all): d is string => !!d && all.indexOf(d) === i)
    .join('\u0001')
  return useMemo(() => ({ bases: key ? key.split('\u0001') : [], post: postId, where: 'pane' }), [key, postId])
}
