import { useState } from 'react'
import { ProjectMark } from '@/components/ProjectMark'
import { projectHash, useProjects } from '@/data/projects'
import { HubBoard } from '@/components/HubBoard'
import { usePolled } from '@/data/polled'
import type { HubView } from '../../../shared/hub'

function SharedHubs() {
  const { value, error, reload } = usePolled('hub.list', () => window.neurath.call<HubView[]>('hub.list'), 15000)
  const hubs = (value ?? []).filter((v): v is Extract<HubView, { ok: true }> => v.ok)
  return <section className="projects-hubs" aria-label="Shared hubs">
    <h2>Shared hubs</h2>
    {error ? <p role="alert">{error}</p> : !value ? <p className="muted">Looking for hub/ folders…</p> : !hubs.length
      ? <p className="muted">No shared hubs. A Desktop folder with hub/HUB.md shows here (format: docs/shared-hub.md).</p>
      : <div className="projects-grid">{hubs.map(h => <div className="project-hub-card" key={h.folder}><HubBoard view={h} onChanged={() => void reload()} /></div>)}</div>}
  </section>
}

export function Projects() {
  const result = useProjects()
  const [query, setQuery] = useState('')
  const projects = result?.ok ? result.projects.filter(p => p.name.toLowerCase().includes(query.toLowerCase())) : []
  return <section className="screen projects-directory">
    <header><h1>Projects</h1></header>
    <SharedHubs />
    <input className="input" aria-label="Search projects" placeholder="Search projects" value={query} onChange={e => setQuery(e.target.value)} />
    {!result ? <p className="muted">Loading projects…</p> : !result.ok ? <p role="alert">{result.reason}</p> :
      <div className="projects-grid">{projects.map(project => <a className="project-tile" href={projectHash(project.id)} key={project.id}>
        <ProjectMark project={project} size={28} />
        <h2>{project.name}</h2>
        {project.folders[0] && <p className="muted">{project.folders[0]}</p>}
      </a>)}</div>}
    {result?.ok && !projects.length && <p className="muted">{query ? 'No matching projects.' : 'No projects have been imported yet.'}</p>}
  </section>
}
