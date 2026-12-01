const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { readKey, readBody } = require('./cache.cjs')
const SESSION_FIELDS = ['sessionId', 'cliSessionId', 'cwd', 'originCwd', 'createdAt', 'lastActivityAt', 'lastFocusedAt', 'model', 'effort', 'isArchived', 'isStarred', 'title', 'permissionMode', 'forkedFromSessionId', 'forkedAtMessageUuid', 'transcriptUnavailable', 'worktreePath', 'worktreeName', 'branch', 'sourceBranch', 'postTurnSummary', 'completedTurns', 'scheduledTaskId', 'color', 'lineageDetached', 'sessionType']
function files(root, accept, result = []) {
  if (!fs.existsSync(root)) return result
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name)
    if (entry.isDirectory()) files(file, accept, result)
    else if (entry.isFile() && accept(entry.name)) result.push(file)
  }
  return result
}
async function importLocal(output, options = {}) {
  const home = options.home || os.homedir(), profile = options.profile || path.join(home, 'Library/Application Support/Claude')
  const transcriptFiles = files(path.join(home, '.claude/projects'), name => name.endsWith('.jsonl'))
  const index = new Map(transcriptFiles.map(file => [path.basename(file, '.jsonl'), file]))
  const sessions = [], transcripts = {}, skipped = []
  let accountUuid, organizationUuid, accountName
  for (const file of files(path.join(profile, 'claude-code-sessions'), name => /^local_.*\.json$/.test(name))) {
    try {
      const original = JSON.parse(fs.readFileSync(file, 'utf8'))
      const identity = path.relative(path.join(profile, 'claude-code-sessions'), file).split(path.sep)
      if (identity.length === 3) [accountUuid, organizationUuid] = identity
      if (typeof original.sessionId !== 'string' || typeof original.cwd !== 'string') continue
      const session = Object.fromEntries(SESSION_FIELDS.filter(key => original[key] !== undefined).map(key => [key, original[key]]))
      Object.assign(session, { originCwd: session.originCwd || session.cwd, isRunning: false, turnRunning: false, folderExists: fs.existsSync(session.cwd) })
      sessions.push(session)
      const transcript = index.get(session.cliSessionId)
      if (!transcript) { transcripts[session.sessionId] = []; continue }
      const messages = []
      for (const line of fs.readFileSync(transcript, 'utf8').split('\n')) {
        if (!line.trim()) continue
        try {
          const row = JSON.parse(line)
          if (!['user', 'assistant', 'system', 'progress'].includes(row.type)) continue
          if (row.type === 'system' && !['compact_boundary', 'turn_duration', 'local_command'].includes(row.subtype)) continue
          const fields = ['type', 'subtype', 'message', 'uuid', 'parentUuid', 'timestamp', 'isSidechain', 'sessionId', 'toolUseID', 'parentToolUseID', 'data', 'durationMs', 'compactMetadata']
          messages.push(Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])))
        } catch { /* An active CLI may leave its last line incomplete. */ }
      }
      transcripts[session.sessionId] = messages
    } catch (error) { skipped.push({ file: path.basename(file), reason: error.message }) }
  }
  const cowork=require('./cowork-import.cjs').readCoworkSnapshot(profile,options.workspaceFolder||path.join(output,'workspace'));sessions.push(...cowork.sessions);Object.assign(transcripts,cowork.transcripts);skipped.push(...cowork.skipped)
  sessions.sort((a, b) => (b.lastActivityAt || b.createdAt || 0) - (a.lastActivityAt || a.createdAt || 0))
  const chats = new Map(), projects = new Map()
  const cached = files(path.join(profile, 'Cache/Cache_Data'), name => name.endsWith('_0')).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs)
  for (const file of cached) {
    try {
      const key = readKey(file)
      if (!key) continue
      const url = new URL(key)
      if (url.origin !== 'https://claude.ai') continue
      if (url.pathname === '/api/account_profile') {
        const profile = JSON.parse(readBody(file))
        if (typeof profile.full_name === 'string') accountName = profile.full_name
        continue
      }
      if (!/^\/api\/organizations\/[^/]+\/(chat_conversations_v2|projects|projects_v2)$/.test(url.pathname)) continue
      const body = JSON.parse(readBody(file)), rows = Array.isArray(body) ? body : body.data
      if (!Array.isArray(rows)) continue
      const isChat = url.pathname.endsWith('/chat_conversations_v2')
      const fields = isChat ? ['uuid', 'name', 'created_at', 'updated_at', 'is_archived', 'is_starred', 'is_temporary', 'is_multiplayer', 'model', 'project', 'settings', 'summary', 'current_leaf_message_uuid', 'last_read_at', 'last_settled_at', 'platform'] : ['uuid', 'name', 'description', 'is_private', 'is_starred', 'is_starter_project', 'is_harmony_project', 'type', 'subtype', 'settings', 'prompt_template', 'archived_at', 'created_at', 'updated_at', 'permissions', 'docs_count', 'files_count']
      for (const row of rows) if (typeof row.uuid === 'string') {
        const selected = Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]]))
        if (!isChat && row.creator?.uuid) selected.creator = { uuid: row.creator.uuid, full_name: row.creator.full_name || '' }
        ;(isChat ? chats : projects).set(row.uuid, selected)
      }
    } catch { /* Cache entries may expire or be incomplete while Claude runs. */ }
  }
  const offline = options.snapshot || (options.layout === false ? {} : await require('./storage-browser.cjs').readSnapshot(profile))
  const layout = offline.layout, remoteSessions = [], channels = [], hubTranscripts = {}, remoteTranscripts = {}
  for (const query of offline.queries || []) {
    const rows = query.data?.pages ? query.data.pages.flatMap(page => page.data || []) : Array.isArray(query.data) ? query.data : query.data?.data || []
    if (query.kind === 'chat_conversation_list') for (const row of rows) if (row.uuid) {
      const fields = ['uuid', 'name', 'created_at', 'updated_at', 'is_archived', 'is_starred', 'is_temporary', 'is_multiplayer', 'model', 'project', 'settings', 'summary', 'current_leaf_message_uuid']
      chats.set(row.uuid, Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])))
    }
    if (query.kind === 'project_list') for (const row of rows) if (row.uuid) {
      const fields = ['uuid', 'name', 'description', 'type', 'subtype', 'is_private', 'is_starred', 'is_starter_project', 'is_harmony_project', 'created_at', 'updated_at', 'archived_at', 'settings', 'permissions']
      projects.set(row.uuid, { ...Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])), creator: { uuid: row.creator?.uuid || accountUuid, full_name: row.creator?.full_name || '' } })
    }
    if (query.kind === 'sessions_api_list_sessions') for (const row of rows) {
      const fields = ['id', 'title', 'type', 'session_status', 'environment_id', 'environment_kind', 'self_hosted_runner_pool_id', 'created_at', 'updated_at', 'worker_status', 'connection_status', 'status_bucket', 'tags', 'origin', 'unread', 'permission_mode', 'post_turn_summary']
      remoteSessions.push({ ...Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])), session_context: { model: row.session_context?.model, effort_level: row.session_context?.effort_level, sources: [], outcomes: [] } })
    }
    if (query.kind === 'cc-project-channels') for (const row of rows) {
      const fields = ['id', 'name', 'created_at', 'created_by_account_id', 'visibility', 'caller_relations', 'overview_session_id', 'icon', 'color', 'disabled_at', 'archived_at', 'has_unread', 'last_message_at', 'membership']
      channels.push(Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])))
    }
  }
  for (const tree of offline.trees || []) {
    if (tree.product === 'hub') hubTranscripts[tree.uuid] = tree.messages.map(row => {
      const fields = ['uuid', 'sender', 'index', 'parent_message_uuid', 'content', 'created_at', 'updated_at', 'nOptions', 'selectedOption', 'siblingUuids']
      return { ...Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]])), attachments: [], files: [], files_v2: [], sync_sources: [] }
    })
    if (tree.product === 'code') remoteTranscripts[tree.uuid.replace(/^code:/, '').replace(/^cse_/, 'session_')] = tree.messages.filter(row => ['user', 'assistant', 'system', 'progress', 'result'].includes(row.type)).map(row => {
      const fields = ['type', 'subtype', 'message', 'uuid', 'parentUuid', 'timestamp', 'session_id', 'parent_tool_use_id', 'data', 'duration_ms', 'duration_api_ms', 'created_at', 'is_error', 'result', 'num_turns', 'stop_reason', 'usage', 'modelUsage', 'total_cost_usd']
      return Object.fromEntries(fields.filter(key => row[key] !== undefined).map(key => [key, row[key]]))
    })
  }
  const uniqueMessages = new Map(Object.values(transcripts).flat().filter(row => ['user', 'assistant'].includes(row.type)).map(row => [row.uuid, row]))
  const daily = new Map(), modelUsage = {}
  for (const row of uniqueMessages.values()) {
    const date = row.timestamp?.slice(0, 10)
    if (date) { const day = daily.get(date) || { date, messageCount: 0, sessionCount: 0, toolCallCount: 0 }; day.messageCount++; day.toolCallCount += Array.isArray(row.message?.content) ? row.message.content.filter(block => block.type === 'tool_use').length : 0; daily.set(date, day) }
    const model = row.message?.model, usage = row.message?.usage
    if (model && usage) {
      const totals = modelUsage[model] ||= { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }
      for (const [target, source] of [['inputTokens', 'input_tokens'], ['outputTokens', 'output_tokens'], ['cacheReadInputTokens', 'cache_read_input_tokens'], ['cacheCreationInputTokens', 'cache_creation_input_tokens']]) totals[target] += usage[source] || 0
    }
  }
  for (const session of sessions) { const date = new Date(session.createdAt || 0).toISOString().slice(0, 10); const day = daily.get(date); if (day) day.sessionCount++ }
  const dates = [...daily.keys()].sort()
  const stats = { totalSessions: sessions.length, totalMessages: uniqueMessages.size, activeDays: daily.size, firstSessionDate: dates[0] || null, lastSessionDate: dates.at(-1) || null, peakActivityHour: null, streaks: { currentStreak: 0, longestStreak: 0 }, dailyActivity: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)), dailyModelTokens: [], modelUsage }
  const initial = sessions.find(session => session.forkedFromSessionId)?.forkedFromSessionId || sessions[0]?.sessionId
  if (!accountName) try { const config = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')); if (typeof config.oauthAccount?.displayName === 'string') accountName = config.oauthAccount.displayName } catch {}
  const uiPreferences=require('./ui-preferences.cjs').readUiPreferences(profile,{accountUuid,organizationUuid})
  const dataset = { importedAt: new Date().toISOString(), source: 'local-Claude-read-only-snapshot', accountUuid, organizationUuid, accountName:offline.accountProfile?.full_name||offline.accountProfile?.display_name||accountName,accountProfile:offline.accountProfile,subscriptionProfile:offline.subscriptionProfile, layout, stats, defaultRoute: initial ? '/epitaxy/' + initial : '/code', sessions, transcripts, remoteSessions, remoteTranscripts, hubTranscripts, channels, chats: [...chats.values()], projects: [...projects.values()], preferences: { ...uiPreferences, sidebarMode: 'code', userThemeMode: 'dark' }, skipped }
  dataset.sessionPresets=offline.sessionPresets
  dataset.sidebarImport=require('./sidebar-state.cjs').createSidebarImport(layout,{importedAt:dataset.importedAt,sessionPresetStorage:offline.sessionPresetStorage,uiPreferences})
  fs.mkdirSync(output, { recursive: true })
  if(options.translations!==false)await require('./locale-recover.cjs').recoverGatedLocales(profile,output)
  fs.writeFileSync(path.join(output, 'dataset.json'), JSON.stringify(dataset))
  const report = { sessions: sessions.length, forks: sessions.filter(s => s.forkedFromSessionId).length, transcripts: Object.values(transcripts).filter(rows => rows.length).length, messages: Object.values(transcripts).reduce((n, rows) => n + rows.length, 0), chats: chats.size, projects: projects.size, cloudTranscripts: Object.keys(hubTranscripts).length, remoteSessions: remoteSessions.length, remoteTranscripts: Object.keys(remoteTranscripts).length, codeProjects: channels.length, skipped: skipped.length }
  console.log('Imported local snapshot:', JSON.stringify(report))
  return report
}
module.exports = { importLocal, SESSION_FIELDS }
