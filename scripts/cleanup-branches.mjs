import { execFileSync, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
export function eligible(branch, hash, attached, prs, ancestor) {
  if (branch === 'main' || branch === 'master' || branch === 'dev' || /^\d+\.\d+$/.test(branch) || branch === 'preview' || branch.startsWith('saved/') || attached.has(branch)) return false
  if (prs.some(p => p.headRefName === branch && p.state === 'OPEN')) return false
  return ancestor || prs.some(p => p.headRefName === branch && p.headRefOid === hash && p.state === 'MERGED' && (['main', 'dev'].includes(p.baseRefName) || /^\d+\.\d+$/.test(p.baseRefName)))
}
export function cleanup(apply = false) {
  const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const git = (...args) => run('git', args)
  git('fetch', 'origin', '--prune')
  const prs = JSON.parse(run('gh', ['pr', 'list', '--state', 'all', '--limit', '1000', '--json', 'state,headRefName,headRefOid,baseRefName']))
  const attached = new Set([...git('worktree', 'list', '--porcelain').matchAll(/^branch refs\/heads\/(.+)$/gm)].map(m => m[1]))
  for (const row of git('for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads').split('\n')) {
    const [branch, hash] = row.split(' ')
    const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', hash, 'origin/dev']).status === 0
    if (!eligible(branch, hash, attached, prs, ancestor)) continue
    if (apply) {
      if (git('worktree', 'list', '--porcelain').split('\n').includes(`branch refs/heads/${branch}`)) continue
      git('update-ref', '-d', `refs/heads/${branch}`, hash)
    }
    console.log(`${apply ? 'Removed' : 'Would remove'} merged local branch ${branch}`)
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cleanup(process.argv.includes('--apply'))
