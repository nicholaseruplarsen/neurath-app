const path = require('node:path')
const [command, ...args] = process.argv.slice(2)
const output = path.resolve(args[0] || path.join(require('node:os').homedir(), 'Desktop/claude-harness/template'))
async function main() {
  if (command === 'serve') {
    if (process.env.HARNESS_DEMO !== '1') throw new Error('Run npm run serve (HARNESS_DEMO=1) to enable the isolated reference account adapter.')
    const runtime = await require('./browser.cjs').serve(output, {autoSync:process.env.CLAUDE_REFERENCE_AUTO_SYNC!=='0',backend: process.env.REFERENCE_BACKEND === 'offline' ? undefined : 'claude-code'})
    console.log('Interactive local workspace: ' + runtime.url + (runtime.workspace.dataset.defaultRoute || '/new'))
    console.log('Local backend: Claude Code. Workspace changes persist separately from imported history.')
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => runtime.close().then(() => process.exit()))
    return
  }
  if (command === 'capture-browser') return require('./capture-browser.cjs').captureBrowser(output, path.resolve(args[1] || path.join(output, 'browser-captures')), args.slice(2).length ? args.slice(2) : undefined)
  if (command === 'extract') {
    const reuseIndex = args.indexOf('--reuse-assets-from')
    if (reuseIndex >= 0 && (!args[reuseIndex + 1] || args[reuseIndex + 1].startsWith('--'))) throw Error('--reuse-assets-from requires a previous template directory')
    return require('./extract.cjs').extract(output, reuseIndex < 0 ? {} : { reuseRoot: path.resolve(args[reuseIndex + 1]) })
  }
  if (command === 'audit-update') {console.log(JSON.stringify(require('./update-audit.cjs').auditUpdate(output,{deep:args.includes('--deep')}),null,2));return}
  if (command === 'package-app') {console.log(JSON.stringify(require('./package-app.cjs').packageApp(output,{...args[1]&&{destination:path.resolve(args[1])},...process.env.CLAUDE_REPLICA_ELECTRON_APP&&{electronApp:process.env.CLAUDE_REPLICA_ELECTRON_APP}}),null,2));return}
  if (command === 'import') return require('./import.cjs').importLocal(output)
  if (command === 'capture-populated') return require('./populated.cjs').capturePopulated(output, path.resolve(args[1] || path.join(output, 'populated')))
  if (command === 'capture') return require('./capture.cjs').capture(output, path.resolve(args[1] || path.join(output, 'captures')), args.slice(2).length ? args.slice(2) : undefined)
  if (command === 'compare' && args.length >= 3) return require('./compare.cjs').compare(output, path.resolve(args[1]), path.resolve(args[2]), path.resolve(args[3] || path.join(output, 'comparison')))
  throw new Error('Usage: npm run claude:reference -- package-app [template] [destination.app] | audit-update [template] [--deep] | extract [template] [--reuse-assets-from previous-template] | import [template] | capture-populated [template] [captures] | capture [template] [captures] [routes…] | compare <template> <reference-captures> <candidate-captures> [diff-output]')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
