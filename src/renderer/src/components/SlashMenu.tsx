import type { ReactNode } from 'react'
import type { SlashMenuState } from '@/data/slash-menu'

function highlight(name: string, query: string): ReactNode {
  const i = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1
  if (i < 0) return name
  return (
    <>
      {name.slice(0, i)}
      <b>{name.slice(i, i + query.length)}</b>
      {name.slice(i + query.length)}
    </>
  )
}

export function SlashMenu({ menu }: { menu: SlashMenuState }) {
  const { open, query, commands, matches, selected, setSelected, complete, list } = menu
  if (!open) return null
  const current = matches[selected]
  return (
    <div className="slash">
      <ul className="slash-list" ref={list} role="listbox" aria-label="Slash commands">
        {!commands && <li className="slash-note muted small">Asking Claude Code for its commands…</li>}
        {commands && !commands.commands.length && !matches.length && <li className="slash-note muted small">{commands.error ? `Couldn’t list Claude Code’s commands: ${commands.error}` : 'Claude Code listed no commands here.'}</li>}
        {commands && commands.commands.length > 0 && !matches.length && <li className="slash-note muted small">No command starts with or contains “{query}”.</li>}
        {matches.map((c, i) => (
          <li
            key={c.name}
            data-i={i}
            role="option"
            aria-selected={i === selected}
            className="slash-item"
            onMouseMove={() => setSelected(i)}
            onMouseDown={(e) => {
              e.preventDefault()
              complete(c)
            }}
          >
            <span className="slash-name">{highlight(c.name, query ?? '')}</span>
            {c.argumentHint && <span className="slash-hint muted small">{c.argumentHint}</span>}
          </li>
        ))}
      </ul>
      {current?.description && (
        <div className="slash-about small" role="note">
          {current.description.replace(/\s*\((user|project|plugin[^)]*)\)$/, '')}
        </div>
      )}
    </div>
  )
}
