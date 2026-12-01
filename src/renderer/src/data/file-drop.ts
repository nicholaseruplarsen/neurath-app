import { useState, type DragEvent } from 'react'

export function useFileDrop(enabled: boolean, add: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false)
  const hasFiles = (e: DragEvent) => enabled && [...e.dataTransfer.types].includes('Files')
  const drop = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(true)
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(false)
      add([...e.dataTransfer.files])
    }
  }
  return { dragging, drop }
}
