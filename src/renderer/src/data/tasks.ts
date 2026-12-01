import type { CoordinatorProject, Task, TaskState } from '../../../shared/coordinator'
import { backendPoll, usePolled } from './polled'
import { useEffect } from 'react'
import { chatRequestCount, requestOpenChat } from './requests'
import { openJarvisFirst } from './home'
import { currentCentre } from './agent-view'

export function useTasks(coordinator: string | null) {
  return usePolled<Task[]>(`coordinator.tasks:${coordinator ?? ''}`, coordinator ? backendPoll<Task[]>('coordinator.tasks', coordinator, true) : () => Promise.resolve([]), 5000)
}

export const TASK_LABEL: Record<TaskState, string> = {
  needs_you: 'Needs you',
  running: 'Working',
  waiting: 'Idle',
  paused: 'Paused for sleep',
  failed: 'Failed',
  closed: 'Closed'
}

export function taskTitle(t: Task): string {
  const log = t.log.slice(-4).map((l) => `${l.at.slice(11, 16)} ${TASK_LABEL[l.state]}: ${l.why}`).join('\n')
  return `${t.title}\n${t.last ? `\n${t.last.slice(-300)}\n` : ''}\n${log}`
}

export function useCoordinators() {
  return usePolled<CoordinatorProject[]>('coordinator.list', backendPoll<CoordinatorProject[]>('coordinator.list'), 4000).value
}

export async function newCoordinatorProject(): Promise<string | null> {
  const folder = await window.neurath.files.pick()
  if (!folder) return null
  const status = await window.neurath.call<{ sessionId: string | null }>('coordinator.new', folder)
  return status.sessionId
}

export function openHomeChat(): void {
  window.neurath.call<CoordinatorProject[]>('coordinator.list').then(
    (list) => {
      const home = list.find((c) => c.name === 'Harness')
      if (home) requestOpenChat(home.id)
    },
    () => {}
  )
}

let homeOpened = false

export function useHomeChat(): void {
  useEffect(() => {
    if (homeOpened) return
    homeOpened = true
    const asked = chatRequestCount()
    if (asked || currentCentre()) return
    void openJarvisFirst(() => chatRequestCount() !== asked).then((found) => {
      if (found) return
      window.neurath.call<CoordinatorProject[]>('coordinator.list').then(
        (list) => {
          const home = list.find((c) => c.name === 'Harness')
          if (home && chatRequestCount() === asked) requestOpenChat(home.id)
        },
        () => {}
      )
    })
  }, [])
}
