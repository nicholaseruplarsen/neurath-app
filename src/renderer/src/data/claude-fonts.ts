let loading: Promise<void> | undefined

export function loadClaudeFonts(): Promise<void> {
  return loading ??= window.neurath.call<{ normal: string; italic: string } | null>('projects.fonts').then(async fonts => {
    if (!fonts) return
    await Promise.all((['normal', 'italic'] as const).map(async style => {
      const bytes = Uint8Array.from(atob(fonts[style]), c => c.charCodeAt(0))
      const face = new FontFace('Neurath Reference Sans', bytes, { weight: '300 800', style })
      await face.load()
      document.fonts.add(face)
    }))
    document.documentElement.dataset.referenceFont = 'loaded'
  }).catch(() => {})
}
