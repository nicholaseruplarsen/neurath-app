import { useEffect, useState } from 'react'

const runs = { n: 0 }

export function LoopProbe({ mode }: { mode: string }) {
  const [first] = useState(() => ++runs.n === 1)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!first) return
    if (mode === 'calls') void window.neurath.call('config').catch(() => undefined)
    setN((x) => x + 1)
  }, [n, first, mode])
  return (
    <div className="loop-probe muted small" data-loop-probe={first ? 'looping' : 'calm'}>
      {first ? `Loop test (${mode}): ${n} renders` : 'Loop test: retried, no loop this time'}
    </div>
  )
}
