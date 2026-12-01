export const THEME_ID = /^[a-z0-9][a-z0-9-]{0,40}$/

export interface ThemePackSummary {
  id: string
  name: string
  error: string | null
}

export interface ThemePack {
  id: string
  name: string
  tokens: Record<string, string>
  light: Record<string, string>
  dark: Record<string, string>
  css: string
  icons: Record<string, string>
  problems: string[]
}

const block = (selector: string, vars: Record<string, string>) => {
  const lines = Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`)
  return lines.length ? `${selector} {\n${lines.join('\n')}\n}\n` : ''
}

const BOTH_THEMES = ':root:root'
const LIGHT_ONLY = ":root:not([data-theme='dark'])"
const DARK_ONLY = ":root[data-theme='dark']"

export const themeCss = (p: ThemePack): string => [block(BOTH_THEMES, p.tokens), block(LIGHT_ONLY, p.light), block(DARK_ONLY, p.dark), p.css].join('\n')
