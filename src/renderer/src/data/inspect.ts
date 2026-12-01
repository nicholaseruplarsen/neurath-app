import type { ChatSummary } from '../../../shared/agent'
import type { CoordinatorProject } from '../../../shared/coordinator'
import { updatePersistent } from './persist'
import { draftKeys } from './drafts'
import { harnessTarget, newChatIn, openFloatingChat } from './floating-chat'

const INSPECT_EVENT = 'neurath:inspect'

export function toggleInspect(): void {
  window.dispatchEvent(new Event(INSPECT_EVENT))
}

export function onToggleInspect(run: () => void): () => void {
  window.addEventListener(INSPECT_EVENT, run)
  return () => window.removeEventListener(INSPECT_EVENT, run)
}

interface Inspected {
  components: string[]
  tag: string
  classes: string[]
  label: string | null
  text: string
  html: string
}

type Fiber = { type: unknown; return: Fiber | null }

const fiberOf = (el: Element): Fiber | null => {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
  return key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null
}

function componentChain(el: Element, max = 8): string[] {
  const names: string[] = []
  for (let f = fiberOf(el); f && names.length < max; f = f.return) {
    const t = f.type as { name?: string; displayName?: string } | string | null
    const name = typeof t === 'function' ? ((t as { displayName?: string }).displayName ?? (t as { name: string }).name) : null
    if (name && /^[A-Z]/.test(name) && names.at(-1) !== name) names.push(name)
  }
  return names
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)

export function inspect(el: Element): Inspected {
  return {
    components: componentChain(el),
    tag: el.tagName.toLowerCase(),
    classes: [...el.classList],
    label: el.getAttribute('aria-label') ?? el.getAttribute('title'),
    text: cut((el.textContent ?? '').replace(/\s+/g, ' ').trim(), 160),
    html: cut(el.outerHTML.replace(/\s+/g, ' '), 600)
  }
}

export function inspectLabel(i: Inspected): string {
  const cls = i.classes[0] ? `.${i.classes[0]}` : ''
  return i.components[0] ? `${i.components[0]} · ${i.tag}${cls}` : `${i.tag}${cls}`
}

function inspectPrompt(i: Inspected): string {
  const lines = [
    'In the Neurath app, I picked this element with the inspector:',
    '',
    i.components.length ? `- React components (innermost first): ${i.components.join(' ← ')}` : '- Not inside a named React component',
    `- Element: <${i.tag}>${i.classes.length ? ` with classes ${i.classes.map((c) => `\`${c}\``).join(' ')}` : ''}`,
    i.label ? `- Label: “${i.label}”` : null,
    i.text ? `- Text: “${i.text}”` : null,
    '',
    'Markup:',
    '```html',
    i.html,
    '```',
    '',
    'Find it under src/renderer/src (styles in styles/app.css), follow CLAUDE.md, and change it so that: '
  ]
  return lines.filter((l) => l !== null).join('\n')
}

export async function chatAbout(i: Inspected, repo: string): Promise<void> {
  const [coordinators, chats] = await Promise.all([
    window.neurath.call<CoordinatorProject[]>('coordinator.list').catch(() => null),
    window.neurath.agent.chats().catch((): ChatSummary[] | null => null)
  ])
  const harness = harnessTarget(coordinators, chats)
  if (harness) {
    updatePersistent<string>(draftKeys(harness.id).text, '', (d) => (d.trim() ? `${d.replace(/\n*$/, '')}\n\n${inspectPrompt(i)}` : inspectPrompt(i)))
    openFloatingChat('harness')
    return
  }
  const target = newChatIn(repo)
  updatePersistent(`floatingChat.draft:${target.provider}:${target.id}`, '', inspectPrompt(i))
  openFloatingChat(target)
}
