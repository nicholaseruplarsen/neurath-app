import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error TS5097: node --test needs the .ts extension
import { decide, COMPUTE, SCHOLAR, SEER, SALVATORE, VENTURE, WR_DATA } from './notice-route.ts'

const T = Date.parse('2026-11-29T12:00:00Z')
const go = (n: { from: string; id?: string; title: string; body?: string }, s = {}, now = T) => decide(n, s, now)

test('each source goes to its owner', () => {
  const cases: [Parameters<typeof go>[0], string][] = [
    [{ from: 'r2publish', id: 'r2publish-budget-2026-11-29', title: 'r2publish skipped: R2 budget' }, WR_DATA.owner],
    [{ from: 'r2publish-retention', id: 'r2-retention-2026-11-29-regime', title: 'R2 retention: 2 regime trim lists to approve' }, WR_DATA.owner],
    [{ from: 'r2-storage-check', id: 'r2-storage-2026-11-29', title: 'R2 storage 9.52 GB (free tier 10 GB)' }, SALVATORE.owner],
    [{ from: 'devbox-watcher', id: 'watch-r2pub-held-2026-11-29T01-25-01-01-00', title: 'R2 budget held publishes' }, SALVATORE.owner],
    [{ from: 'devbox-watcher', id: 'watch-wr-cycle-2026-11-26T22-07-05Z', title: 'datahub cycle failed' }, VENTURE.owner],
    [{ from: 'runlog-platform', id: 'overdue-venture:e7-6149', title: 'Overdue predictions' }, SCHOLAR.owner],
    [{ from: 'compute', id: 'compute:compute-00:disk:fail:2026-11-28T07:04:24Z', title: 'compute-00: compute paused new jobs (disk)' }, COMPUTE.owner],
    [{ from: 'mac-link-check', id: 'mac-link-down-1795770112', title: 'Mac link down' }, COMPUTE.owner],
    [{ from: 'seer-interim-weekly', id: 'seer-interim-2026-W48', title: 'Seer interim weekly' }, SEER.owner],
  ]
  for (const [n, owner] of cases) {
    const d = go(n)
    assert.equal(d.drop, false, n.from)
    if (!d.drop) assert.equal(d.owner, owner, `${n.from} ${n.id}`)
  }
  const other = go({ from: 'some-new-script', title: 'x' })
  assert.ok(!other.drop && other.owner === null && other.name === 'Jarvis')
})

test('trim lists tell the owner it approves them itself', () => {
  const d = go({ from: 'r2publish-retention', title: 'R2 retention: 1 prices trim lists to approve' })
  assert.ok(!d.drop && /You approve this yourself/.test(d.text) && /md5-checked/.test(d.text))
  const b = go({ from: 'r2publish', title: 'r2publish skipped: R2 budget' })
  assert.ok(!b.drop && !/approve this yourself/.test(b.text))
})

test('gha-usage repeats are dropped, a changed number is not', () => {
  const n = { from: 'gha-usage', id: 'gha-usage-2026-11-28', title: 'GitHub Actions: 412 min', body: 'of 2000' }
  const first = go(n)
  assert.equal(first.drop, false)
  const again = go({ ...n, id: 'gha-usage-2026-11-29' }, first.state)
  assert.equal(again.drop, true)
  assert.equal(go({ ...n, title: 'GitHub Actions: 900 min' }, first.state).drop, false)
})

test('routine worktree sweeps are dropped, anything else is not', () => {
  assert.equal(go({ from: 'worktree-sweep', title: 'Worktree sweep: 2 removed (clean, merged, idle > 3 d):' }).drop, true)
  assert.equal(go({ from: 'worktree-sweep', title: 'Worktree sweep: 0 removed (clean, merged, idle > 3 d).' }).drop, true)
  assert.equal(go({ from: 'worktree-sweep', title: 'Worktree sweep removed a dirty worktree' }).drop, false)
})

test('compute-00 disk flapping: one fail a day, oks dropped', () => {
  const f = (at: string) => ({ from: 'compute', id: `compute:compute-00:disk:fail:${at}`, title: 'compute-00: compute paused new jobs (disk)' })
  const ok = { from: 'compute', id: 'compute:compute-00:disk:ok:2026-11-28T08:35:04Z', title: 'compute-00: disk check passing again' }
  const a = go(f('2026-11-28T07:04Z'), {}, Date.parse('2026-11-28T07:04Z'))
  assert.equal(a.drop, false)
  assert.equal(go(ok, a.state).drop, true)
  assert.equal(go(f('2026-11-28T09:35Z'), a.state, Date.parse('2026-11-28T09:35Z')).drop, true)
  assert.equal(go(f('2026-11-29T08:00Z'), a.state, Date.parse('2026-11-29T08:00Z')).drop, false)
})

test('"back up" notices are dropped', () => {
  assert.equal(go({ from: 'mac-link-check', id: 'mac-link-up-1795688673', title: 'Mac link back up' }).drop, true)
  assert.equal(go({ from: 'anything', title: 'devbox is back up' }).drop, true)
})
