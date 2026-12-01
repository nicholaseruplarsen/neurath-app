// Replays the 2026-11-20 06:46–06:56Z Mac-route observations (reconstructed from ~/.neurath/mac-route.log
// reasons, one check every 15 s) through decideRoute and prints the switches. Run: npx tsx scripts/mac-route-replay.ts
import { decideRoute, type RouteObs, type RouteState } from '../src/backend/mac-route'

const t0 = Date.parse('2026-11-20T06:46:51Z')
const at = (hhmmss: string) => Date.parse(`2026-11-20T${hhmmss}Z`)
// State that held from each time on, per the log: what each logged reason says was observed.
const phases: [number, Omit<RouteObs, 'at' | 'sshGone'>][] = [
  [at('06:46:51'), { tsAnswers: false, relayed: false, tunnelOk: false }], // start: neither answers
  [at('06:47:21'), { tsAnswers: true, relayed: false, tunnelOk: true }],
  [at('06:52:57'), { tsAnswers: true, relayed: true, tunnelOk: true }], // relayed through hkg
  [at('06:54:11'), { tsAnswers: true, relayed: true, tunnelOk: false }], // tunnel 502 / access tcp not running
  [at('06:55:02'), { tsAnswers: false, relayed: false, tunnelOk: true }], // no answer in 8 s (2 checks)
  [at('06:55:41'), { tsAnswers: true, relayed: false, tunnelOk: true }] // direct again
]
let s: RouteState = { route: null, since: 0, fails: 0, oks: 0 }
const switches: string[] = []
for (let t = t0; t <= at('06:56:59'); t += 15_000) {
  const obs = [...phases].reverse().find(([from]) => t >= from)![1]
  const r = decideRoute(s, { at: t, sshGone: false, ...obs })
  if (r.to) switches.push(`${new Date(t).toISOString().slice(11, 19)} ${s.route ?? 'none'} → ${r.to}: ${r.reason}`)
  s = r.state
}
const real = switches.filter((l) => !l.includes(' none → '))
console.log(switches.join('\n'))
console.log(`switches (excluding start): ${real.length} (old code: 4)`)
process.exit(real.length <= 1 ? 0 : 1)
