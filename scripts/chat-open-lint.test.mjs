import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lintText } from './lint.mjs'

const rel = 'src/renderer/src/components/Probe.tsx'
const chatOpen = (body) => lintText(rel, `import { sessionHash } from '@/data/sessions'\nimport { chatHref } from '@/data/chat-open'\nexport function probe(s: { provider: 'claude-code'; id: string }) {\n  ${body}\n}\n`).filter((p) => p.rule === 'chat-open' || /chat-open/.test(p.message))

test('setting the URL to a chat fails, however the value is wrapped', () => {
  for (const body of [
    'window.location.hash = sessionHash(s).slice(1)',
    'location.hash = sessionHash(s)',
    'window.location.replace(chatHref(s.id))',
    "history.replaceState(null, '', chatHref(s.id))",
    'go(sessionHash(s).slice(1))',
    'window.location.hash = (s.id ? sessionHash(s) : chatHref(s.id))'
  ])
    assert.equal(chatOpen(body).length, 1, body)
})

test('a transcript mounted without chat-open fails', () => {
  const found = lintText('src/renderer/src/components/ProbeTranscript.tsx', `import { useAgentView } from '@/data/agent-view'\nexport function ProbeTranscript({ id }: { id: string }) {\n  const [view] = useAgentView(50, id)\n  return <div>{view?.items.length}</div>\n}\n`).filter((p) => p.rule === 'chat-open')
  assert.equal(found.length, 1)
  assert.match(found[0].message, /mounts a transcript without going through chat-open/)
  const window = lintText('src/renderer/src/data/chat-window.ts', `import { useAgentView } from '@/data/agent-view'\nexport function useChatWindow(fixed?: string) {\n  return useAgentView(50, fixed)\n}\n`).filter((p) => p.rule === 'chat-open')
  assert.equal(window.length, 1, 'chat-window without mountingChat')
})

test('a transcript through useChatWindow passes', () => {
  const found = lintText('src/renderer/src/components/ProbeTranscript.tsx', `import { useChatWindow } from '@/data/chat-window'\nexport function ProbeTranscript({ id }: { id: string }) {\n  const { view } = useChatWindow(id)\n  return <div>{view?.items.length}</div>\n}\n`).filter((p) => p.rule === 'chat-open')
  assert.equal(found.length, 0)
})

test('links, lookups and openSession pass', () => {
  for (const body of ['return <a href={sessionHash(s)}>x</a>', 'const names: Record<string, string> = {}; return names[sessionHash(s)]', 'openSession(s)'])
    assert.equal(chatOpen(body).length, 0, body)
})
