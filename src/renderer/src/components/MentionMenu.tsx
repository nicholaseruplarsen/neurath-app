import { TWEET_HELP, type MentionMenuState } from '@/data/mention-menu'
import { AgentAvatar } from '@/components/AgentAvatar'

export function MentionMenu({ menu }: { menu: MentionMenuState }) {
  const { shown, matches, agents, terminal, tweets, tweetQuery, selected, setSelected, complete, list } = menu
  if (!shown) return null
  const pick = (path: string, i: number) => ({
    'data-i': i,
    role: 'option',
    'aria-selected': i === selected,
    className: 'slash-item',
    onMouseMove: () => setSelected(i),
    onMouseDown: (e: React.MouseEvent) => {
      e.preventDefault()
      complete(path)
    }
  })
  if (tweetQuery !== null && !matches.length)
    return (
      <div className="slash mention">
        <p className="slash-hint muted small" style={{ padding: '8px 12px', margin: 0 }}>
          {tweetQuery.trim().length < 2 ? 'Type words from a liked or bookmarked tweet (or its author)' : 'No liked or bookmarked tweet has those words'}
        </p>
      </div>
    )
  return (
    <div className="slash mention">
      <ul className="slash-list" ref={list} role="listbox" aria-label={tweetQuery !== null ? 'Liked and bookmarked tweets to insert' : 'Agents and files to mention'}>
        {matches.map((path, i) => {
          if (path === TWEET_HELP)
            return (
              <li key={path} {...pick(path, i)} title="Search your X likes and bookmarks, and insert one as context">
                <span className="slash-name">@x: a tweet</span>
                <span className="slash-hint muted small">from your likes and bookmarks</span>
              </li>
            )
          const tweet = tweets.find((t) => `tweet:${t.uid}` === path)
          if (tweet)
            return (
              <li key={path} {...pick(path, i)} title={`${tweet.text}\n\nInserts the tweet as context`}>
                <span className="slash-name">{tweet.author ? `@${tweet.author}` : 'tweet'}</span>
                <span className="slash-hint muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {(tweet.at ?? '').slice(0, 10)} · {tweet.feeds.map((f) => (f.feed === 'x.bookmarks' ? 'bookmarked' : 'liked')).join(', ')} · {tweet.text.replace(/\s+/g, ' ').slice(0, 90)}
                </span>
              </li>
            )
          const agent = agents.find((a) => `agent:${a.id}` === path)
          if (agent)
            return (
              <li
                key={path}
                data-i={i}
                role="option"
                aria-selected={i === selected}
                className="slash-item"
                title={`Link to ${agent.name}'s chat`}
                onMouseMove={() => setSelected(i)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  complete(path)
                }}
              >
                <span className="slash-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <AgentAvatar agent={agent} size={18} jarvis={agent.kind === 'jarvis'} />
                  {agent.name}
                </span>
                {agent.role && <span className="slash-hint muted small">{agent.role}</span>}
              </li>
            )
          const term = terminal.find((t) => t.key === path)
          if (term)
            return (
              <li
                key={path}
                data-i={i}
                role="option"
                aria-selected={i === selected}
                className="slash-item"
                onMouseMove={() => setSelected(i)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  complete(path)
                }}
              >
                <span className="slash-name">{term.name}</span>
                <span className="slash-hint muted small">{term.hint}</span>
              </li>
            )
          const cut = path.lastIndexOf('/')
          return (
            <li
              key={path}
              data-i={i}
              role="option"
              aria-selected={i === selected}
              className="slash-item"
              onMouseMove={() => setSelected(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                complete(path)
              }}
            >
              <span className="slash-name">{path.slice(cut + 1)}</span>
              {cut > 0 && <span className="slash-hint muted small">{path.slice(0, cut)}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
