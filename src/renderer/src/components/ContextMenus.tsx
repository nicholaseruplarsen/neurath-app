import { useEffect, useState } from 'react'
import { openBeside } from '@/data/chat-groups'
import { goHome } from '@/data/home'
import { createPortal } from 'react-dom'
import { updatePersistent } from '@/data/persist'
import { openFloatingChat, targetFromHref } from '@/data/floating-chat'
import { floatPinItem } from '@/data/agent-menu'
import { QUOTE_EVENT, rangeMarkdown, replyQuote, type QuoteDetail } from '@/data/quote'
import { CONTEXT_ITEMS_EVENT } from '@/data/closed-cards'
import { askName, onAskConfirm, onAskName, onMenuError, type ConfirmAsk, type MenuItem, type NameAsk } from '@/data/menu'
import { usePresence } from '@/data/motion'
import { ContextMenu } from '@/components/ContextMenu'
import { ForwardMessage } from '@/components/ForwardMessage'
import { askForward, forwardOf, onAskForward, type ForwardAsk } from '@/data/forward'
import { pinsNow, setPin } from '@/data/pins'
import { coldBlocked } from '@/data/cold-actions'
import { pinToNotes, sourceOf } from '@/data/learn-notes'
import { PinnedNotice } from '@/components/PinnedNotice'
import { REACTION_EMOJIS, reactionsNow, reactTargetOf, toggleReaction, type ReactTarget } from '@/data/reactions'

type Menu = { x: number; y: number; items: MenuItem[]; reactions?: { target: ReactTarget | null; why?: string; has: string[] } }

export function ContextMenus() {
  const [menu, setMenu] = useState<Menu | null>(null)
  const [rename, setRename] = useState<(NameAsk & { error?: string; saving?: boolean }) | null>(null)
  const [confirm, setConfirm] = useState<(ConfirmAsk & { error?: string; busy?: boolean }) | null>(null)
  const [error, setError] = useState('')
  const renameIn = usePresence(rename), confirmIn = usePresence(confirm), errorIn = usePresence(error)
  useEffect(() => onMenuError(setError), [])
  useEffect(() => onAskName((ask) => setRename({ ...ask })), [])
  useEffect(() => onAskConfirm((ask) => setConfirm({ ...ask })), [])
  const [forward, setForward] = useState<ForwardAsk | null>(null)
  useEffect(() => onAskForward(setForward), [])
  useEffect(() => {
    const open = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('[role="menu"], [role="dialog"]:not(.float-card)')) return
      const editor = target.closest<HTMLTextAreaElement | HTMLInputElement>('textarea, input:not([type="file"])')
      const message = target.closest<HTMLElement>('.pc-msg, .t-send, .t-msg')
      const sidebar = target.closest<HTMLAnchorElement>('a.nav-chat')
      const link = target.closest<HTMLAnchorElement>('a[href]')
      const selection = window.getSelection()
      const selected = selection?.toString() ?? ''
      const items: MenuItem[] = []
      const copy = async (text: string) => { await navigator.clipboard.writeText(text) }
      if (editor) {
        const start = editor.selectionStart ?? 0, end = editor.selectionEnd ?? 0
        const editable = !editor.readOnly && !editor.disabled
        const restore = () => { editor.focus({ preventScroll: true }); editor.setSelectionRange(start, end) }
        const command = (name: string) => { restore(); document.execCommand(name) }
        const readOnly = editable ? undefined : 'This field is read-only'
        items.push(
          { label: 'Undo', key: 'z', disabled: readOnly, run: () => command('undo') },
          { label: 'Redo', key: 'y', disabled: readOnly, run: () => command('redo') },
          { label: 'Cut', key: 'x', separator: true, disabled: readOnly ?? (start === end ? 'Select text first' : undefined), run: async () => { await copy(editor.value.slice(start, end)); command('delete') } },
          { label: 'Copy', key: 'c', disabled: start === end ? 'Select text first' : undefined, run: () => copy(editor.value.slice(start, end)) },
          { label: 'Paste', key: 'v', disabled: readOnly, run: async () => { const text = await navigator.clipboard.readText(); restore(); document.execCommand('insertText', false, text) } },
          { label: 'Select All', key: 'a', separator: true, run: () => { editor.focus(); editor.select() } }
        )
      } else if (sidebar) {
        const key = sidebar.getAttribute('href')!
        const name = sidebar.querySelector('.nav-chat-title')?.textContent ?? sidebar.textContent ?? ''
        const pin = sidebar.closest('.nav-chat-row')?.querySelector<HTMLButtonElement>('.nav-chat-pin')
        const project = sidebar.classList.contains('nav-project')
        const pinned = project ? sidebar.dataset.pinned !== 'false' : pin?.getAttribute('aria-pressed') === 'true'
        const target = project ? null : targetFromHref(key)
        items.push(
          {
            label: 'Open in',
            items: [
              { label: 'This window', key: '1', run: () => sidebar.click() },
              { label: 'Pop-out', key: '2', disabled: target ? undefined : 'A project opens only in the window', run: () => openFloatingChat(target!) },
              target?.id ? floatPinItem(target.id) : { label: 'Pin as Floating Chat', disabled: 'A project opens only in the window' },
              {
                label: 'Split right',
                key: '3',
                hint: 'Beside the chat on New chat',
                disabled: target?.id ? undefined : 'A project opens only in the window',
                run: () => {
                  openBeside('harness', { provider: target!.provider, id: target!.id!, title: name })
                  goHome()
                }
              }
            ]
          },
          { label: pinned ? 'Unpin' : 'Pin', key: 'p', separator: true, run: () => { if (pin) pin.click(); else updatePersistent<Record<string, boolean>>('sidebar.projectPins', {}, old => ({ ...old, [key]: !pinned })) } },
          { label: 'Rename…', key: 'r', run: () => askName({ title: 'Rename', value: name, note: 'This name is saved in Neurath.', save: (v) => { updatePersistent<Record<string, string>>('sidebar.names', {}, old => ({ ...old, [key]: v })) } }) },
          { label: 'Copy link', key: 'l', run: () => copy(sidebar.href) }
        )
        if (!project) items.push(
          { label: 'Archive', key: 'a', separator: true, disabled: 'This imported session is read-only. Archive it in its source app.' },
          { label: 'Delete', key: 'd', danger: true, disabled: 'This imported session is read-only. Delete it in its source app.' }
        )
      } else {
        if (selected) items.push({ label: 'Copy', key: 'c', run: () => copy(selected) })
        const quoted = selected && message && selection?.rangeCount ? rangeMarkdown(selection.getRangeAt(0)) : ''
        if (quoted && message)
          items.push({
            label: 'Quote',
            key: 'q',
            disabled: message.closest('[data-quote]') ? undefined : 'This chat has no message box here',
            run: () => message.dispatchEvent(new CustomEvent(QUOTE_EVENT, { bubbles: true, detail: { text: quoted } satisfies QuoteDetail }))
          })
        if (link) items.push(
          { label: 'Open link', key: 'o', separator: !!items.length, run: () => link.click() },
          { label: 'Copy link', key: 'l', run: () => copy(link.href) }
        )
        if (message) {
          const text = message.querySelector<HTMLElement>('.message-content')?.innerText ?? message.querySelector<HTMLElement>('.t-msg-body')?.innerText ?? message.innerText
          const reply = message.querySelector<HTMLButtonElement>('.pc-replies')
          const box = message.closest('[data-quote]')
          if (reply) items.push({ label: 'Reply', key: 'r', separator: !!items.length, run: () => reply.click() })
          else
            items.push({
              label: 'Reply',
              key: 'r',
              separator: !!items.length,
              disabled: box ? undefined : 'This chat has no message box here',
              run: () => {
                const index = Number(message.closest<HTMLElement>('[data-index]')?.dataset.index)
                const detail: QuoteDetail = { text: replyQuote(message.dataset.markdown ?? text), index: Number.isInteger(index) ? index : undefined, clipped: message.dataset.clipped === 'true', cold: message.dataset.cold === 'true', from: message.dataset.sender || undefined }
                message.dispatchEvent(new CustomEvent(QUOTE_EVENT, { bubbles: true, detail }))
              }
            })
          items.push(
            { label: 'Copy message', key: 'c', separator: true, run: () => copy(text) },
            { label: 'Copy as Markdown', key: 'm', run: () => copy(message.dataset.markdown ?? text) },
            { label: 'Forward…', key: 'f', separator: true, hint: 'To Jarvis or another agent', disabled: coldBlocked(message.dataset), run: () => askForward(forwardOf(message, text)) }
          )
          const pinAt = reactTargetOf(message)
          const isPinned = !!pinAt && pinsNow(pinAt.chat).some((p) => p.index === pinAt.index)
          items.push({
            label: isPinned ? 'Unpin message' : 'Pin message',
            key: 'p',
            hint: isPinned ? undefined : 'To this chat’s header',
            disabled: pinAt ? undefined : (coldBlocked(message.dataset) ?? 'This message has no place in a chat log to pin'),
            run: () => pinAt && setPin({ chat: pinAt.chat, index: pinAt.index, on: !isPinned, text: (message.dataset.markdown ?? text).replace(/\s+/g, ' ').trim().slice(0, 400), from: message.dataset.sender || message.dataset.from || undefined, at: pinAt.at })
          })
          items.push({
            label: quoted ? 'Pin selection to notes' : 'Pin to notes',
            key: 'n',
            hint: '⌥⌘P · Learn › Notes, with a link back',
            run: async () => { await pinToNotes(quoted || (message.dataset.markdown ?? text), sourceOf(message)) }
          })
        }
        const own: MenuItem[] = []
        target.dispatchEvent(new CustomEvent(CONTEXT_ITEMS_EVENT, { bubbles: true, detail: { items: own } }))
        items.push(...own.map((item, i) => (i === 0 && items.length ? { ...item, separator: true } : item)))
      }
      if (!items.length) return
      e.preventDefault()
      e.stopPropagation()
      setError('')
      const bounds = target.getBoundingClientRect()
      const x = Number.isFinite(e.clientX) && e.clientX > 0 ? e.clientX : bounds.left
      const y = Number.isFinite(e.clientY) && e.clientY > 0 ? e.clientY : bounds.bottom
      const reactTo = message && !editor ? reactTargetOf(message) : null
      setMenu({ x, y, items, reactions: message && !editor ? { target: reactTo, why: coldBlocked(message.dataset), has: reactTo ? reactionsNow(reactTo.chat, reactTo.index) : [] } : undefined })
    }
    document.addEventListener('contextmenu', open, true)
    return () => document.removeEventListener('contextmenu', open, true)
  }, [])
  const save = async (r: NonNullable<typeof rename>) => {
    const v = r.value.trim()
    if (!v && !r.allowEmpty) return
    setRename({ ...r, saving: true, error: undefined })
    try {
      await r.save(v)
      setRename(null)
    } catch (e) {
      setRename({ ...r, saving: false, error: e instanceof Error ? e.message : String(e) })
    }
  }
  const go = async (c: NonNullable<typeof confirm>) => {
    setConfirm({ ...c, busy: true, error: undefined })
    try {
      await c.run()
      setConfirm(null)
    } catch (e) {
      setConfirm({ ...c, busy: false, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return (
    <>
      <PinnedNotice />
      <ContextMenu
        at={menu}
        items={menu?.items ?? []}
        onClose={() => setMenu(null)}
        header={menu?.reactions && (
          <div className="context-reactions" role="group" aria-label="Reactions">
            {REACTION_EMOJIS.map((emoji, i) => {
              const target = menu.reactions!.target
              const on = menu.reactions!.has.includes(emoji)
              return (
                <button
                  key={emoji}
                  type="button"
                  className={on ? 'is-on' : undefined}
                  data-menu-key={String(i + 1)}
                  disabled={!target}
                  aria-pressed={on}
                  title={target ? `${on ? 'Remove' : 'React'} ${emoji} (${i + 1})` : (menu.reactions!.why ?? 'This message has no place in a chat log to react to')}
                  aria-label={`${on ? 'Remove reaction' : 'React'} ${emoji}`}
                  onClick={() => {
                    setMenu(null)
                    if (target) void toggleReaction(target, emoji)
                  }}
                >
                  {emoji}
                </button>
              )
            })}
          </div>
        )}
      />
      {createPortal(<>
        {forward && <ForwardMessage ask={forward} onClose={() => setForward(null)} />}
        {renameIn.shown && (r => <div className={`context-dialog-backdrop${renameIn.leaving ? ' is-leaving' : ''}`} aria-hidden={renameIn.leaving || undefined}><form className="context-rename" role="dialog" aria-modal="true" aria-label={r.title} onSubmit={e => {
          e.preventDefault()
          if (rename) void save(rename)
        }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setRename(null) } }}>
          <h3>{r.title}</h3><input className="input" autoFocus aria-label="Name" value={r.value} readOnly={renameIn.leaving || r.saving} onFocus={e => e.currentTarget.select()} onChange={e => rename && setRename({ ...rename, value: e.target.value, error: undefined })} />
          {r.error ? <p className="small context-rename-error" role="alert">{r.error}</p> : r.note && <p className="muted small">{r.note}</p>}
          <div><button type="button" className="btn" onClick={() => setRename(null)}>Cancel</button><button className="btn" disabled={(!r.value.trim() && !r.allowEmpty) || r.saving}>{r.saving ? 'Saving…' : 'Save'}</button></div>
        </form></div>)(renameIn.shown)}
        {confirmIn.shown && (c => <div className={`context-dialog-backdrop${confirmIn.leaving ? ' is-leaving' : ''}`} aria-hidden={confirmIn.leaving || undefined}><form className="context-rename" role="alertdialog" aria-modal="true" aria-label={c.title} onSubmit={e => {
          e.preventDefault()
          if (confirm && !confirm.busy) void go(confirm)
        }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setConfirm(null) } }}>
          <h3>{c.title}</h3>
          {c.error ? <p className="small context-rename-error" role="alert">{c.error}</p> : <p className="muted small">{c.note}</p>}
          <div><button type="button" className="btn" autoFocus onClick={() => setConfirm(null)}>Cancel</button><button className="btn" disabled={c.busy || confirmIn.leaving}>{c.busy ? `${c.action}…` : c.action}</button></div>
        </form></div>)(confirmIn.shown)}
        {errorIn.shown && <div className={`context-error${errorIn.leaving ? ' is-leaving' : ''}`} role="alert">{errorIn.shown}<button type="button" onClick={() => setError('')}>Dismiss</button></div>}
      </>, document.body)}
    </>
  )
}
