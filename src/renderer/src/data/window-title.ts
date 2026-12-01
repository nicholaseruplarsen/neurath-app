export function setWindowTitle(...parts: (string | undefined)[]): void {
  const seen = new Set(['neurath'])
  const named = parts.map((p) => p?.trim()).filter((p): p is string => !!p && !seen.has(p.toLowerCase()) && !!seen.add(p.toLowerCase()))
  document.title = ['Neurath', ...named].join(' · ')
}
