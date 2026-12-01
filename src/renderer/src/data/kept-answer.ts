import { useEffect } from 'react'
import { keepable } from './keepable'
import { seedPolled } from './polled'

const store = (key: string) => `kept-answer:${key}`

export function seedKept(key: string): void {
  try {
    const text = localStorage.getItem(store(key))
    if (text) seedPolled(key, JSON.parse(text))
  } catch {
    localStorage.removeItem(store(key))
  }
}

export function useKeepAnswer(key: string, value: unknown): void {
  useEffect(() => {
    const text = keepable(value)
    if (!text) return
    try {
      localStorage.setItem(store(key), text)
    } catch {
      return
    }
  }, [key, value])
}
