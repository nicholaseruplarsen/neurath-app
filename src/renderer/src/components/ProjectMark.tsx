import { Icon, type IconName } from '@/components/icons'
import { projectColor, type ClaudeProject } from '@/data/projects'
import { CLAUDE_ICON_FAMILY, useClaudeIcons } from '@/data/claude-icons'
import { useTheme } from '@/data/theme'

const ICONS: Record<string, IconName> = { flask: 'flask', beaker: 'flask', planet: 'planet', orbit: 'planet', owl: 'owl', folder: 'folder', terminal: 'terminal', chat: 'chat', sparkle: 'sparkle', lock: 'lock' }

export function ProjectMark({ project, size = 20 }: { project: Pick<ClaudeProject, 'icon' | 'color' | 'name'>; size?: number }) {
  const [theme] = useTheme()
  const glyphs = useClaudeIcons()
  const color = projectColor(project.color, theme) ?? 'var(--text-muted)'
  const glyph = project.icon ? glyphs?.[project.icon] : undefined
  const icon = project.icon ? ICONS[project.icon.toLowerCase()] : undefined
  return (
    <span className="project-mark" style={{ width: size, height: size, color }} title={project.icon ? `${project.icon} icon` : undefined} aria-hidden>
      {glyph ? (
        <span className="project-mark-glyph" style={{ fontFamily: `'${CLAUDE_ICON_FAMILY}'`, fontSize: Math.round(size * 0.8) }}>
          {String.fromCodePoint(glyph)}
        </span>
      ) : icon ? (
        <Icon name={icon} size={Math.round(size * 0.7)} />
      ) : (
        <span className="project-mark-initial" style={{ fontSize: Math.round(size * 0.55) }}>
          {project.name.trim()[0]?.toUpperCase() ?? '?'}
        </span>
      )}
    </span>
  )
}

export function ClaudeGlyph({ name, fallback, size = 16 }: { name: string; fallback: IconName; size?: number }) {
  const glyph = useClaudeIcons()?.[name]
  if (!glyph) return <Icon name={fallback} size={size} />
  return (
    <span className="claude-glyph" style={{ width: size, height: size, fontFamily: `'${CLAUDE_ICON_FAMILY}'`, fontSize: size }} aria-hidden>
      {String.fromCodePoint(glyph)}
    </span>
  )
}
