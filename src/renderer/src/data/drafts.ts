import { clearPersistent, loadPersistent, updatePersistent } from './persist'
import { asQuote } from './quote'

export const INBOX = { text: 'harness.draft', attachments: 'harness.draftAttachments', submission: 'harness.draftSubmission', quote: 'harness.draftQuote', quoteFrom: 'harness.draftQuoteFrom' }

export const draftKeys = (chat: string) => ({
  text: `${INBOX.text}:${chat}`,
  attachments: `${INBOX.attachments}:${chat}`,
  submission: `${INBOX.submission}:${chat}`,
  quote: `${INBOX.quote}:${chat}`,
  quoteFrom: `${INBOX.quoteFrom}:${chat}`
})

interface DraftAttachment {
  id: string
  key?: string
}

export function adoptInbox(chat: string): void {
  const keys = draftKeys(chat)
  const text = loadPersistent<string>(INBOX.text, '')
  const attachments = loadPersistent<DraftAttachment[]>(INBOX.attachments, [])
  const submission = loadPersistent<object | null>(INBOX.submission, null)
  const quote = loadPersistent<string>(INBOX.quote, '')
  if (quote) {
    const own = loadPersistent<string>(keys.quote, '')
    if (own && own !== quote) updatePersistent<string>(keys.text, '', (d) => `${asQuote(own)}${d}`)
    updatePersistent<string>(keys.quote, '', quote)
    updatePersistent<string>(keys.quoteFrom, '', loadPersistent<string>(INBOX.quoteFrom, ''))
    updatePersistent<string>(INBOX.quote, '', '')
    updatePersistent<string>(INBOX.quoteFrom, '', '')
  }
  if (!text && !attachments.length && submission === null) return
  if (text)
    updatePersistent<string>(keys.text, '', (own) => {
      if (!own.trim()) return text
      if (own.includes(text.trim())) return own
      return `${own.replace(/\n*$/, '')}\n\n${text}`
    })
  if (attachments.length)
    updatePersistent<DraftAttachment[]>(keys.attachments, [], (own) => {
      const keysTaken = new Set(own.map((a) => a.key))
      const added = attachments.filter((a) => !own.some((o) => o.id === a.id)).map((a) => (a.key && !keysTaken.has(a.key) ? a : { ...a, key: `m${crypto.randomUUID().slice(0, 12)}` }))
      return added.length ? [...own, ...added] : own
    })
  if (submission !== null) updatePersistent<object | null>(keys.submission, null, (own) => own ?? (submission as object))
  updatePersistent<string>(INBOX.text, '', '')
  clearPersistent(INBOX.attachments)
  updatePersistent<object | null>(INBOX.submission, null, null)
}
