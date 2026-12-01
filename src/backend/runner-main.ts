const arg = (flag: string) => process.argv[process.argv.indexOf(flag) + 1]
const has = (flag: string) => process.argv.includes(flag)
const fail = (e: unknown) => {
  console.error(e)
  process.exit(1)
}

if (has('--holder')) {
  import('./holder').then((m) => m.serveHolder(arg('--holder')), fail)
} else if (has('--acp-stream')) {
  import('./acp-stream').then((m) => m.serveAcpStream(process.argv.slice(process.argv.indexOf('--acp-stream') + 1))).then((code) => process.exit(code), fail)
} else if (has('--pty-host')) {
  import('./pty-host').then((m) => m.servePtyHost(arg('--pty-host')), fail)
} else {
  const run = async (): Promise<void> => {
    if (has('--tasks-mcp')) {
      const [{ serveTasksMcp }, { agentConfig }] = await Promise.all([import('./coordinator'), import('./agent')])
      return serveTasksMcp(arg('--tasks-mcp'), agentConfig())
    }
    if (has('--mcp-http')) return (await import('./mcp-http')).serveMcpHttp()
    if (has('--agent-supervisor')) return (await import('./shared-runner')).runSupervisor()
    if (has('--agent-runner')) return (await import('./agent')).runAgentQueue(arg('--agent-runner'))
    throw new Error('usage: runner.js --agent-runner <chat> | --agent-supervisor | --holder <dir> | --tasks-mcp <chat>')
  }
  const chat = has('--agent-runner') ? arg('--agent-runner') : null
  const said = (how: string) => {
    if (chat) console.log(`${new Date().toISOString()} ${chat}'s runner (pid ${process.pid}) exits: ${how}`)
  }
  if (chat)
    for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130]] as const)
      process.once(sig, () => {
        said(sig)
        process.exit(code)
      })
  run().then(
    () => {
      said('done')
      process.exit(0)
    },
    (e) => {
      console.error(e)
      said(`error: ${(e as Error)?.message ?? e}`)
      process.exit(1)
    }
  )
}
