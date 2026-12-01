import type { TerminalContextBlock } from '@/data/terminal-context'

export function TerminalContextBlocks({ blocks }: { blocks: TerminalContextBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => (
        <details key={i} className="t-recall t-termctx">
          <summary>
            Terminal: {b.tab}, last {b.lines} line{b.lines === 1 ? '' : 's'}
          </summary>
          <p className="t-recall-note">Sent with your message because the terminal was open and you had run a command in it. Secrets are redacted; turn this off with “Don’t Share with Chats” in a terminal’s menu.</p>
          <pre className="t-termctx-body">{b.body}</pre>
        </details>
      ))}
    </>
  )
}
