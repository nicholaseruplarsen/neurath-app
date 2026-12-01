import { backendPoll, usePolled } from './polled'
import type { ClaudeProject, ProjectsResult } from '../../../shared/projects'
import type { CloudStatus, SessionSummary } from '../../../shared/sessions'
import { relativeTime } from './sessions'
import { seedKept, useKeepAnswer } from './kept-answer'

export type { ClaudeProject, ProjectsResult }

seedKept('projects.list')

export function useProjects(contentWaitsForIt = true): ProjectsResult | null {
  const value = usePolled('projects.list', backendPoll<ProjectsResult>('projects.list'), (v) => (v?.ok && v.cloud.state === 'waiting' ? 1000 : 8000), contentWaitsForIt).value
  useKeepAnswer('projects.list', value?.ok ? value : null)
  return value
}

export function projectHash(id: string): string {
  return `#/project/${encodeURIComponent(id)}`
}

const HUES: Record<string, { light: string; dark: string; deepLight: string; deepDark: string }> = {
  red: { light: '#d03b3b', dark: '#e66767', deepLight: '#8e2626', deepDark: '#e34948' },
  orange: { light: '#c25124', dark: '#eb6834', deepLight: '#863311', deepDark: '#d95926' },
  yellow: { light: '#a66a00', dark: '#c98500', deepLight: '#734500', deepDark: '#b77700' },
  green: { light: '#009300', dark: '#35b231', deepLight: '#006300', deepDark: '#0ca30c' },
  aqua: { light: '#138e65', dark: '#1baf7a', deepLight: '#065f49', deepDark: '#199e70' },
  blue: { light: '#2a78d6', dark: '#5598e7', deepLight: '#184f95', deepDark: '#3987e5' },
  violet: { light: '#7161e0', dark: '#9085e9', deepLight: '#4a3aa7', deepDark: '#8173e3' },
  magenta: { light: '#c04873', dark: '#e46191', deepLight: '#862a4c', deepDark: '#d55181' },
  gray: { light: '#7b7974', dark: '#97958d', deepLight: '#52514e', deepDark: '#898781' }
}

export function projectColor(color: string | null, theme: 'light' | 'dark'): string | null {
  if (!color) return null
  const [hue, deep] = color.toLowerCase().split('-')
  const h = HUES[hue === 'purple' ? 'violet' : hue]
  if (!h) return null
  return deep === 'deep' ? (theme === 'dark' ? h.deepDark : h.deepLight) : theme === 'dark' ? h.dark : h.light
}

export function projectThreads(sessions: SessionSummary[]): SessionSummary[] {
  const rank = (s: SessionSummary) => (s.cloud?.coordinator ? (s.archived ? 2 : 0) : 1)
  return [...sessions].sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
}

export function cloudNote(cloud: CloudStatus): string {
  switch (cloud.state) {
    case 'off':
      return 'Cloud sessions aren’t read in this setup.'
    case 'waiting':
      return 'Reading the cloud sessions…'
    case 'ok':
      return `Cloud sessions are copies, read through your Claude login ${relativeTime(cloud.at)}.`
    case 'error':
      return `Cloud sessions couldn’t be read ${relativeTime(cloud.at)}: ${cloud.reason}`
  }
}

export function projectFolders(project: ClaudeProject, sessions: SessionSummary[], others = 8): string[] {
  const recent = [...sessions].filter((s) => s.provider === 'claude-code' && s.cwd).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const rest = [...new Set(recent.map((s) => s.cwd!))].filter((f) => !project.folders.includes(f)).slice(0, others)
  return [...project.folders, ...rest]
}
