import { openAgent } from '@/data/home'
import { useProjectsStatus } from '@/data/project-status'
import { ProjectCards } from '@/screens/ProjectsStatus'

export function PhoneStatus() {
  const { value, error, reload } = useProjectsStatus()
  return (
    <div className="screen ph-screen">
      <h1 className="ph-screen-title">Vision</h1>
      <div className="ph-projects">
        <ProjectCards view={value} error={error} reload={() => void reload()} onOpen={(id) => openAgent(id)} />
      </div>
    </div>
  )
}
