import type { InboxRow } from '../../../shared/inbox'
import { updatePersistent, loadPersistent } from './persist'
import { openFloatingChat } from './floating-chat'
import { FLOAT_PIN_MAX, floatPins, pinFloat } from './float-pins'
import { openTaskInPane, type Pane } from './task-links'
import { GROUP_OF_KEY, GROUP_PINS_KEY, GROUPED_KEY, groupOfRow, markRead, reloadInbox } from './inbox'
import { askName, type MenuItem } from './menu'
import { removeOrchestrator } from './remove-orchestrator'
import { openBeside } from './chat-groups'
import { openProfile } from './agent-profile'
import { archiveChat } from './archive-chat'

export const AGENT_PINS_KEY = 'inbox.pins'

const PANES: Pane[] = ['harness', 'venture', 'jarvis', 'research', 'compute']
const PANE_NAME: Record<Pane, string> = { harness: 'New chat', venture: 'New chat', jarvis: 'New chat', research: 'Research', compute: 'Compute', learn: 'Learn', life: 'Life' }

export function agentMenu(row: InboxRow, ctx: { open: string; onIcon: () => void; iconBlocked?: string; view: MenuItem[]; groups: string[] }): MenuItem[] {
  const jarvis = row.kind === 'jarvis'
  const lead = row.kind === 'orchestrator'
  const task = { id: row.id, title: row.doing && row.kind === 'task' ? row.doing : row.name, cwd: row.cwd ?? '' }
  const home: Pane = PANES.includes(row.scope as Pane) && row.scope !== 'jarvis' ? (row.scope as Pane) : 'harness'
  const pinned = loadPersistent<string[]>(AGENT_PINS_KEY, []).includes(row.id)
  const groupPinned = loadPersistent<string[]>(GROUP_PINS_KEY, []).includes(row.id)
  const shown = ctx.open === row.id
  const kept = lead && (!!row.scope || row.name === 'Harness')
  return [
    { label: 'Profile', hint: 'Its name, role, owner, task and newest messages', run: () => openProfile(row.id) },
    {
      label: 'Open in',
      items: [
        {
          label: 'Split view',
          key: '1',
          hint: 'In New chat’s side pane',
          disabled: jarvis ? 'Jarvis is the chat this screen opens on' : undefined,
          run: () => openTaskInPane(task, false, 'harness')
        },
        { label: 'Pop-out', key: '2', run: () => openFloatingChat({ provider: 'claude-code', id: row.id }) },
        {
          label: 'Side pane',
          key: '3',
          hint: `On ${PANE_NAME[home]}`,
          disabled: jarvis ? 'Jarvis has its own screen' : undefined,
          run: () => openTaskInPane(task, true, home)
        },
        { label: 'Beside Learn', key: '6', hint: 'Docked right of the Learn app', run: () => openTaskInPane(task, true, 'learn') },
        { label: 'Beside Life', key: '7', hint: 'Docked right of the Life dashboard', run: () => openTaskInPane(task, true, 'life') },
        { label: 'Split right', key: '5', hint: 'A pane of its own beside the open chat', run: () => openBeside('harness', { provider: 'claude-code', id: row.id, title: row.name, cwd: row.cwd ?? undefined }) },
        { label: 'Open in', heading: true, separator: true },
        {
          label: 'Finder',
          key: '4',
          hint: row.cwd?.split('/').filter(Boolean).pop(),
          disabled: row.cwd ? undefined : 'This agent has no folder of its own',
          run: () => window.neurath.call('files.reveal', row.cwd)
        }
      ]
    },
    floatPinItem(row.id),
    {
      label: pinned ? 'Unpin' : 'Pin to Top',
      key: 'p',
      separator: true,
      disabled: jarvis ? 'Jarvis always comes first' : undefined,
      run: () => pinAgent(row.id, !pinned)
    },
    {
      label: groupPinned ? 'Unpin from Group' : 'Pin to Group',
      key: 'g',
      hint: groupPinned ? undefined : groupOfRow(row, loadPersistent<Record<string, string>>(GROUP_OF_KEY, {})),
      disabled: jarvis ? 'Jarvis always comes first' : pinned && !groupPinned ? 'Pinned to the top: unpin it first' : undefined,
      run: () => pinToGroup(row.id, !groupPinned)
    },
    row.unread
      ? { label: 'Mark as read', key: 'u', run: () => markRead(row.id) }
      : {
          label: 'Mark as unread',
          key: 'u',
          disabled: shown ? 'It’s open now, so what arrives is read at once: open another agent first' : undefined,
          run: async () => {
            await window.neurath.call('inbox.unread', row.id)
            await reloadInbox()
          }
        },
    {
      label: 'Rename…',
      key: 'r',
      disabled: jarvis || kept ? `${row.name} keeps its name: the app and other agents find it by it` : undefined,
      run: () =>
        askName({
          title: lead ? 'Rename orchestrator' : 'Rename chat',
          value: task.title,
          note: lead ? 'Its name in the Agents list and sidebar; other agents reach it by the new one.' : `The chat’s title, shown beside ${row.name}; ${row.name} keeps its own name.`,
          save: async (title) => {
            await window.neurath.call('agent.renameChat', row.id, title)
            await reloadInbox()
          }
        })
    },
    {
      label: 'Change role…',
      key: 'o',
      hint: row.role,
      run: () =>
        askName({
          title: 'Change role',
          value: row.role,
          allowEmpty: true,
          note: `The tag on ${row.name}’s avatar and in its signature, “${row.name} (${row.role})”. Empty goes back to the role its kind gives it.`,
          save: async (role) => {
            await window.neurath.call('agent.setRole', row.id, role)
            await reloadInbox()
          }
        })
    },
    runnerItem(row),
    {
      label: 'Fork',
      key: 'f',
      hint: lead ? 'A new orchestrator, no tasks' : undefined,
      disabled: jarvis ? 'Jarvis is one chat: fork the tasks it runs instead' : undefined,
      run: async () => {
        const id = await window.neurath.call<string>('agent.forkFrom', row.id)
        openTaskInPane({ id, title: `${task.title} (fork)`, cwd: row.cwd ?? '' }, false, 'harness')
      }
    },
    { label: 'Change icon…', key: 'i', disabled: ctx.iconBlocked, run: ctx.onIcon },
    moveToGroup(row, ctx.groups),
    row.archived ? {
      label: 'Unarchive',
      key: 'a',
      separator: true,
      run: async () => {
        await window.neurath.call('agent.archiveChat', row.id, false)
        await reloadInbox()
      }
    } : lead ? {
      label: 'Remove…',
      key: 'a',
      separator: true,
      danger: true,
      hint: 'Archives its chat',
      disabled: jarvis || kept ? `The app keeps ${row.name} and would start it again: archive the tasks it runs instead` : undefined,
      run: () => removeOrchestrator(row)
    } : {
      label: 'Archive',
      key: 'a',
      separator: true,
      disabled: jarvis ? `The app keeps ${row.name} and would start it again: archive the tasks it runs instead` : undefined,
      hint: row.kind === 'task' ? 'Closes its task' : undefined,
      run: () => archiveChat(row.id)
    },
    { label: 'View', separator: true, items: ctx.view }
  ]
}

function runnerItem(row: InboxRow): MenuItem {
  const pick = async (runner: 'cli' | 'acp') => {
    if (runner === 'acp') {
      const s = await window.neurath.call<{ claudeAcp?: boolean }>('settings.get')
      if (!s.claudeAcp) await window.neurath.call('settings.set', { claudeAcp: true })
    }
    await window.neurath.call('agent.setClaudeRunner', row.id, runner)
    await reloadInbox()
  }
  return {
    label: 'Runner',
    key: 'n',
    hint: row.runner === 'acp' ? 'ACP' : row.runner ? 'Claude Code CLI' : undefined,
    disabled: row.runner ? undefined : 'Only Claude chats have a choice of runner',
    items: [
      { label: 'Claude Code CLI', hint: 'claude -p, the default', checked: row.runner === 'cli', run: () => pick('cli') },
      { label: 'ACP', hint: 'Through claude-agent-acp; remote and box chats still use the CLI', checked: row.runner === 'acp', run: () => pick('acp') }
    ]
  }
}

export function floatPinItem(id: string): MenuItem {
  const pins = floatPins()
  const on = pins.includes(id)
  return {
    label: on ? 'Unpin Floating Chat' : 'Pin as Floating Chat',
    key: 'l',
    hint: on ? undefined : pins.length < FLOAT_PIN_MAX ? `⌥⌘${pins.length + 1}` : undefined,
    disabled: !on && pins.length >= FLOAT_PIN_MAX ? `${FLOAT_PIN_MAX} chats are pinned already: unpin one first` : undefined,
    run: () => void pinFloat(id, !on)
  }
}

function moveToGroup(row: InboxRow, groups: string[]): MenuItem {
  const moved = loadPersistent<Record<string, string>>(GROUP_OF_KEY, {})
  const now = groupOfRow(row, moved)
  const owner = row.group ?? 'Other'
  const put = (g: string) => moveAgentToGroup(row, g)
  return {
    label: 'Move to group',
    key: 'm',
    disabled: row.kind === 'jarvis' ? 'Jarvis always comes first' : undefined,
    items: [
      ...groups.filter((g) => g !== now).map((g) => ({ label: g, hint: g === owner ? 'Its owner' : undefined, run: () => put(g) })),
      {
        label: 'New group…',
        separator: true,
        run: () =>
          askName({
            title: 'New group',
            value: '',
            note: `${row.name} moves into it.`,
            save: (name) => {
              const g = name.trim()
              if (!g) throw new Error('Give the group a name')
              put(g)
            }
          })
      },
      ...(now !== owner ? [{ label: `Back to ${owner}`, run: () => put(owner) }] : [])
    ]
  }
}

export function pinAgent(id: string, pinned: boolean, at?: number): string[] {
  return updatePersistent<string[]>(AGENT_PINS_KEY, [], (p) => {
    const rest = p.filter((x) => x !== id)
    if (!pinned) return rest
    const i = typeof at === 'number' && Number.isInteger(at) ? Math.max(0, Math.min(rest.length, at)) : p.includes(id) ? p.indexOf(id) : rest.length
    return [...rest.slice(0, i), id, ...rest.slice(i)]
  })
}

export function pinToGroup(id: string, pinned: boolean, at?: number): string[] {
  const pins = updatePersistent<string[]>(GROUP_PINS_KEY, [], (p) => {
    const rest = p.filter((x) => x !== id)
    if (!pinned) return rest
    const i = typeof at === 'number' && Number.isInteger(at) ? Math.max(0, Math.min(rest.length, at)) : p.includes(id) ? p.indexOf(id) : rest.length
    return [...rest.slice(0, i), id, ...rest.slice(i)]
  })
  if (pinned) updatePersistent(GROUPED_KEY, false, true)
  return pins
}

export function moveAgentToGroup(row: Pick<InboxRow, 'id' | 'group'>, g: string): void {
  const owner = row.group ?? 'Other'
  updatePersistent<Record<string, string>>(GROUP_OF_KEY, {}, (m) => {
    const rest = Object.fromEntries(Object.entries(m).filter(([id]) => id !== row.id))
    return g === owner ? rest : { ...rest, [row.id]: g }
  })
  updatePersistent(GROUPED_KEY, false, true)
}
