import { useMemo, useRef, useState } from 'react'
import { loadPersistent, updatePersistent, usePersistentState } from '@/data/persist'
import { LIMITS, formatBytes, type Attachment } from '../../../shared/attachments'

interface Pending {
  key: string
  name: string
  error?: string
  draft: string
}

export type Staged = Attachment & { key: string; order?: number }

const insertInOrder = (list: Staged[], a: Staged): Staged[] => {
  const at = list.findIndex((x) => (x.order ?? 0) > (a.order ?? 0))
  return at < 0 ? [...list, a] : [...list.slice(0, at), a, ...list.slice(at)]
}

export interface Submission {
  nonce: string
  text: string
  refs: { id: string; name: string; key: string }[]
}

const newKey = () => `a${crypto.randomUUID().slice(0, 12)}`

export function useStaging(draftKey: string) {
  const [stored, setStaged] = usePersistentState<Staged[]>(draftKey, [])
  const staged = useMemo(() => withKeys(stored), [stored])
  const [allPending, setPending] = useState<Pending[]>([])
  const pending = allPending.filter((p) => p.draft === draftKey)
  const counter = useRef(0)
  const cancelled = useRef(new Set<string>())

  const settle = (key: string, change: Partial<Pending> | null) =>
    setPending((ps) => (change ? ps.map((p) => (p.key === key ? { ...p, ...change } : p)) : ps.filter((p) => p.key !== key)))

  const add = (files: File[]) => {
    const draft = draftKey
    const savedDraft = () => withKeys(loadPersistent<Staged[]>(draft, []))
    const largest = Math.max(LIMITS.imageBytes, LIMITS.pdfBytes, LIMITS.textBytes)
    let room = LIMITS.files - staged.length - pending.filter((p) => !p.error).length
    for (const file of files) {
      const key = `p${counter.current}`
      const order = Date.now() * 1000 + counter.current++
      const name = file.name || 'Pasted image'
      if (room <= 0) {
        setPending((ps) => [...ps, { key, draft, name, error: `Not attached: a message can carry at most ${LIMITS.files} attachments` }])
        continue
      }
      room--
      if (file.size > largest) {
        setPending((ps) => [...ps, { key, draft, name, error: `${formatBytes(file.size)} is larger than any attachment Neurath can send (${formatBytes(largest)})` }])
        continue
      }
      setPending((ps) => [...ps, { key, draft, name }])
      const live = () => !cancelled.current.has(key)
      file
        .arrayBuffer()
        .then(async (buf) => {
          if (!live()) throw new Cancelled()
          const a = await window.neurath.attachments.add(name, new Uint8Array(buf))
          if (a.kind === 'image') {
            try {
              const data = a.name === name ? null : await window.neurath.attachments.read(a.id)
              const bytes = data ? Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0)) : buf
              ;(await createImageBitmap(new Blob([bytes], { type: a.mediaType }))).close()
            } catch {
              throw new Error(`${name} can’t be decoded as an image, so it can’t be sent. Export or save it again and attach the new file`)
            }
          }
          return a
        })
        .then(
          (a) => {
            if (!live()) return
            const current = savedDraft()
            const total = current.reduce((n, x) => n + x.size, 0) + a.size
            if (current.some((x) => x.id === a.id)) return settle(key, { error: `Already attached as ${current.find((x) => x.id === a.id)!.name}` })
            if (total > LIMITS.totalBytes) return settle(key, { error: `Not attached: attachments would add up to ${formatBytes(total)}; the most one message can carry is ${formatBytes(LIMITS.totalBytes)}` })
            updatePersistent<Staged[]>(draft, [], (s) => insertInOrder(withKeys(s), { ...a, key: newKey(), order }))
            settle(key, null)
          },
          (e: Error) => {
            if (e instanceof Cancelled || !live()) return
            settle(key, { error: e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
          }
        )
    }
  }
  return {
    staged,
    pending,
    checking: pending.some((p) => !p.error),
    add,
    remove: (key: string) => setStaged((s) => withKeys(s).filter((a) => a.key !== key)),
    dismiss: (key: string) => {
      cancelled.current.add(key)
      settle(key, null)
    },
    removeSent: (keys: string[]) => setStaged((s) => withKeys(s).filter((a) => !keys.includes(a.key))),
    restore: (items: Staged[]) =>
      setStaged((s) => {
        const current = withKeys(s)
        return [...items.filter((a) => !current.some((x) => x.key === a.key)), ...current]
      }),
    merge: (attachments: Attachment[]) =>
      setStaged((s) => {
        const current = withKeys(s)
        return [...current, ...attachments.filter((a) => !current.some((x) => x.id === a.id)).map((a) => ({ ...a, key: newKey() }))]
      }),
  }
}

class Cancelled extends Error {}

const withKeys = (list: Staged[]): Staged[] => list.map((a, i) => (a.key ? a : { ...a, key: `legacy${i}-${a.id.slice(0, 8)}` }))
