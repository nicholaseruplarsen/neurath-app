import { createElement, lazy, Suspense, type ComponentType } from 'react'
import { phoneBuild } from '@/data/phone'

const screenLoads: (() => Promise<unknown>)[] = []

export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Chunk = lazy(() => load().then((m) => ({ default: m[name] as ComponentType<any> })))
  screenLoads.push(load)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Screen = (props: any) => createElement(Suspense, { fallback: null }, createElement(Chunk, props))
  return Screen as M[K]
}

export const Overview = lazyNamed(() => import('@/screens/Overview'), 'Overview')
export const LiveOverview = lazyNamed(() => import('@/screens/LiveOverview'), 'LiveOverview')
export const ResearchGraph = lazyNamed(() => import('@/screens/ResearchGraph'), 'ResearchGraph')
export const FileExplorer = lazyNamed(() => import('@/screens/FileExplorer'), 'FileExplorer')
export const LiveFileExplorer = lazyNamed(() => import('@/screens/LiveFileExplorer'), 'LiveFileExplorer')
export const HarnessEditor = lazyNamed(() => import('@/screens/HarnessEditor'), 'HarnessEditor')
export const ResearchRunlog = lazyNamed(() => import('@/screens/ResearchRunlog'), 'ResearchRunlog')
export const ResearchNotebooks = lazyNamed(() => import('@/screens/ResearchNotebooks'), 'ResearchNotebooks')
export const ResearchTracker = lazyNamed(() => import('@/screens/ResearchTracker'), 'ResearchTracker')
export const TernWorkspace = lazyNamed(() => import('@/screens/TernWorkspace'), 'TernWorkspace')
export const Compute = lazyNamed(() => import('@/screens/Compute'), 'Compute')
export const ResearchPlatform = lazyNamed(() => import('@/screens/ResearchPlatform'), 'ResearchPlatform')
export const ProjectsStatus = lazyNamed(() => import('@/screens/ProjectsStatus'), 'ProjectsStatus')
export const Tools = lazyNamed(() => import('@/screens/Tools'), 'Tools')
export const Life = lazyNamed(() => import('@/screens/Life'), 'Life')
export const Discover = lazyNamed(() => import('@/screens/Discover'), 'Discover')
export const TracesScreen = lazyNamed(() => import('@/components/TracesPanel'), 'TracesScreen')
export const Releases = lazyNamed(() => import('@/screens/Releases'), 'Releases')
export const VentureOverview = lazyNamed(() => import('@/screens/VentureOverview'), 'VentureOverview')
export const StateMachines = lazyNamed(() => import('@/screens/StateMachines'), 'StateMachines')
export const Architecture = lazyNamed(() => import('@/screens/Architecture'), 'Architecture')
export const Skills = lazyNamed(() => import('@/screens/Skills'), 'Skills')
export const TeamDiagram = lazyNamed(() => import('@/screens/TeamDiagram'), 'TeamDiagram')
export const Companies = lazyNamed(() => import('@/screens/Companies'), 'Companies')
export const Gridex = lazyNamed(() => import('@/screens/Gridex'), 'Gridex')
export const Team = lazyNamed(() => import('@/screens/Team'), 'Team')
export const Projects = lazyNamed(() => import('@/screens/Projects'), 'Projects')
export const Project = lazyNamed(() => import('@/screens/Project'), 'Project')
export const Change = lazyNamed(() => import('@/screens/Change'), 'Change')
export const Session = lazyNamed(() => import('@/screens/Session'), 'Session')
export const AgentProfile = lazyNamed(() => import('@/screens/AgentProfile'), 'AgentProfile')
export const PhoneResearch = lazyNamed(() => import('@/screens/PhoneResearch'), 'PhoneResearch')
export const Conversations = lazyNamed(() => import('@/screens/Conversations'), 'Conversations')

if (!phoneBuild) setTimeout(() => { for (const load of screenLoads) void load().catch(() => {}) }, 0)
