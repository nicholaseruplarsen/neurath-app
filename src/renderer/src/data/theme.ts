import { useCallback, useEffect, useState } from 'react'
import { useThemePack } from './theme-pack'

export type Theme = 'light' | 'dark'
export type ThemeChoice = Theme | 'system'
const KEY = 'harness.theme'
const listeners = new Set<(c: Theme | null) => void>()

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    return null
  }
}

function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
  }
  for (const on of listeners) on(choice === 'system' ? null : choice)
}

export function useThemeChoice(): ThemeChoice {
  const [choice, setChoice] = useState<Theme | null>(stored)
  useEffect(() => {
    listeners.add(setChoice)
    return () => void listeners.delete(setChoice)
  }, [])
  return choice ?? 'system'
}

export function useTheme(): [Theme, () => void] {
  const [choice, setChoice] = useState<Theme | null>(stored)
  const [system, setSystem] = useState<Theme>(systemTheme)
  useThemePack()

  useEffect(() => {
    listeners.add(setChoice)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystem(mq.matches ? 'dark' : 'light')
    mq.addEventListener('change', onChange)
    onChange()
    return () => {
      listeners.delete(setChoice)
      mq.removeEventListener('change', onChange)
    }
  }, [])

  const toggle = useCallback(() => setThemeChoice((stored() ?? systemTheme()) === 'dark' ? 'light' : 'dark'), [])

  return [choice ?? system, toggle]
}
