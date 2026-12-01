import { backendPoll, usePolled, warm } from './polled'
import { PROJECTS_STATUS_KEY } from './project-status'
import type { ProjectsStatusView } from '../../../shared/project-status'
import type { Task } from '../../../shared/coordinator'

const tasksKey = (id: string) => `coordinator.tasks:${id}`
const tasksLoad = (id: string) => backendPoll<Task[]>('coordinator.tasks', id, true)

export function useOpenTasks(id: string | null): Task[] {
  const { value } = usePolled<Task[]>(tasksKey(id ?? ''), id ? tasksLoad(id) : () => Promise.resolve([]), 5000, false)
  return value ?? []
}

export function warmOverview(id: string): void {
  void warm(tasksKey(id), tasksLoad(id))
  void warm(PROJECTS_STATUS_KEY, () => window.neurath.call<ProjectsStatusView | null>('projects.status'))
}
