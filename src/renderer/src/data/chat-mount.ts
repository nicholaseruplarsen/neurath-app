export function transcriptChat(fixed: string | null | undefined, centre: string | null | undefined): string | null {
  return fixed || centre || null
}

export function mountPrefetch(last: string | null, next: string | null): string | null {
  return next && next !== last ? next : null
}

export function sidePaneChat(open: boolean, selected: string | null | undefined): string | null {
  return open ? null : selected || null
}
