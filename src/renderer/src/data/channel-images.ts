import { useEffect, useState } from 'react'
import { usePersistentState } from './persist'
import { LIMITS, type Attachment } from '../../../shared/attachments'

interface ImageDraft {
  images: Attachment[]
  pending: { key: string; name: string; error?: string }[]
  add: (files: File[]) => void
  remove: (id: string) => void
  dismiss: (key: string) => void
  clear: () => void
  restore: (images: Attachment[]) => void
}

let counter = 0

export function useImageDraft(draftKey: string): ImageDraft {
  const [images, setImages] = usePersistentState<Attachment[]>(draftKey, [])
  const [pending, setPending] = useState<ImageDraft['pending']>([])
  const settle = (key: string, error?: string) => setPending((ps) => (error ? ps.map((p) => (p.key === key ? { ...p, error } : p)) : ps.filter((p) => p.key !== key)))
  const add = (files: File[]) => {
    let room = LIMITS.files - images.length - pending.filter((p) => !p.error).length
    for (const file of files) {
      const key = `img${counter++}`
      const name = file.name || 'Pasted image'
      if (!file.type.startsWith('image/')) {
        setPending((ps) => [...ps, { key, name, error: 'Not attached: a project message carries images' }])
        continue
      }
      if (room-- <= 0) {
        setPending((ps) => [...ps, { key, name, error: `Not attached: a message carries at most ${LIMITS.files} images` }])
        continue
      }
      setPending((ps) => [...ps, { key, name }])
      file
        .arrayBuffer()
        .then((buf) => window.neurath.attachments.add(name, new Uint8Array(buf)))
        .then(
          (a) => {
            setImages((xs) => (xs.some((x) => x.id === a.id) ? xs : [...xs, a]))
            settle(key)
          },
          (e) => settle(key, (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''))
        )
    }
  }
  return {
    images,
    pending,
    add,
    remove: (id) => setImages((xs) => xs.filter((x) => x.id !== id)),
    dismiss: (key) => setPending((ps) => ps.filter((p) => p.key !== key)),
    clear: () => setImages([]),
    restore: (back) => setImages((xs) => [...back.filter((b) => !xs.some((x) => x.id === b.id)), ...xs])
  }
}

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

export function pastedFiles(data: DataTransfer): File[] {
  const files = [...data.files]
  if (files.length) return files
  return [...data.items].flatMap((i) => (i.kind === 'file' ? [i.getAsFile()] : [])).filter((f): f is File => f !== null)
}

export async function clipboardImages(): Promise<File[]> {
  try {
    const out: File[] = []
    for (const item of await navigator.clipboard.read()) {
      const type = IMAGE_TYPES.find((t) => item.types.includes(t))
      if (type) out.push(new File([await item.getType(type)], `Pasted image.${type.split('/')[1]}`, { type }))
    }
    return out
  } catch {
    return []
  }
}

export function onlyFileNames(text: string, files: File[]): boolean {
  const names = new Set(files.map((f) => f.name))
  return !text || text.split(/\r?\n/).every((line) => !line || names.has(line.split('/').pop() ?? line))
}

const pictures = new Map<string, string | null>()

export function useChannelImage(project: string, file: string, mime: string): string | null | undefined {
  const key = `${project}:${file}`
  const [src, setSrc] = useState(pictures.get(key))
  useEffect(() => {
    if (pictures.has(key)) return setSrc(pictures.get(key))
    let live = true
    window.neurath
      .call<string | null>('channels.image', project, file, mime)
      .catch(() => null)
      .then((url) => {
        if (url) pictures.set(key, url)
        if (live) setSrc(url ?? null)
      })
    return () => void (live = false)
  }, [key, project, file, mime])
  return src
}
