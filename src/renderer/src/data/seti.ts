import theme from '@/assets/seti/seti.json'

interface Def {
  fontCharacter: string
  fontColor?: string
}
interface Map {
  file: string
  fileExtensions?: Record<string, string>
  fileNames?: Record<string, string>
  languageIds?: Record<string, string>
}

const defs = theme.iconDefinitions as Record<string, Def>
const dark = theme as unknown as Map
const light = (theme as unknown as { light: Map }).light

const LANG: Record<string, string> = {
  py: 'python', pyi: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact',
  json: 'json', jsonc: 'jsonc', md: 'markdown', markdown: 'markdown', tex: 'latex', ltx: 'latex', sty: 'tex', cls: 'tex', bib: 'bibtex', css: 'css', scss: 'scss', less: 'less',
  html: 'html', htm: 'html', sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript', yml: 'yaml', yaml: 'yaml', rs: 'rust', go: 'go', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp',
  java: 'java', rb: 'ruby', txt: 'plaintext', xml: 'xml', sql: 'sql', r: 'r', jl: 'julia', lua: 'lua', php: 'php', swift: 'swift', kt: 'kotlin', ps1: 'powershell', bat: 'bat',
  ipynb: 'jupyter', cs: 'csharp', fs: 'fsharp', dart: 'dart', vue: 'vue', svelte: 'svelte', toml: 'toml', ini: 'ini', dockerfile: 'dockerfile', makefile: 'makefile', log: 'log', csv: 'csv'
}

function pick(m: Map, name: string): string {
  const lower = name.toLowerCase()
  const byName = m.fileNames?.[lower]
  if (byName) return byName
  const parts = lower.split('.')
  for (let i = 1; i < parts.length; i++) {
    const ext = parts.slice(i).join('.')
    const hit = m.fileExtensions?.[ext]
    if (hit) return hit
  }
  const ext = parts.length > 1 ? parts[parts.length - 1] : lower
  const lang = LANG[ext]
  return (lang && m.languageIds?.[lang]) || m.file
}

export interface SetiGlyph {
  char: string
  dark: string
  light: string
}

const glyph = (id: string) => String.fromCodePoint(parseInt((defs[id]?.fontCharacter ?? '\\E023').replace(/^\\/, ''), 16))

export function setiIcon(path: string): SetiGlyph {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const d = pick(dark, name)
  const l = pick(light, name)
  return { char: glyph(d), dark: defs[d]?.fontColor ?? 'currentColor', light: defs[l]?.fontColor ?? defs[d]?.fontColor ?? 'currentColor' }
}
