// All synthetic data lives in this explicit demo adapter. No original backend runs.
const DEFAULT_ORG = '00000000-0000-4000-8000-000000000002'
const DEFAULT_MODEL = 'claude-sonnet-4-5-20250929'
function createAdapter(options = {}) {
  let initialLocale
  const dataset = options.dataset || { sessions: [], transcripts: {}, chats: [], projects: [] }
  const ORG = dataset.organizationUuid || DEFAULT_ORG
  const preferences = { sidebarMode: 'chat', ...dataset.preferences }
  const sessions = (dataset.sessions || []).filter(session => !session.referenceHidden && session.sessionType!=='cowork'), transcripts = dataset.transcripts || {}
  const MODEL = sessions[0]?.model?.replace(/\[.*$/, '') || DEFAULT_MODEL
  const account = { uuid: dataset.accountUuid || '00000000-0000-4000-8000-000000000001', full_name: dataset.accountName || 'Template', display_name: dataset.accountName || 'Template', email_address: 'template@localhost', is_verified: true, age_is_verified: true, settings: { has_finished_claudeai_onboarding: true }, invites: [], memberships: [{ role: 'owner', organization: { uuid: ORG, name: 'Local template', capabilities: ['chat', 'claude_pro', 'raven'], settings: { claude_code_web_enabled: true, claude_code_desktop_enabled: true }, rate_limit_tier: 'default_claude_pro' } }] }
  if(dataset.accountProfile){for(const key of ['full_name','display_name','email_address'])if(typeof dataset.accountProfile[key]==='string')account[key]=dataset.accountProfile[key];const org=dataset.accountProfile.memberships?.find(row=>row.organization?.uuid===ORG);if(org){Object.assign(account.memberships[0],{role:org.role});Object.assign(account.memberships[0].organization,{name:org.organization.name||'Personal',capabilities:org.organization.capabilities,settings:{...org.organization.settings,claude_code_web_enabled:true,claude_code_desktop_enabled:true}})}}
  const projects = (dataset.projects || []).map(project => ({ ...project, creator: project.creator || { uuid: account.uuid, full_name: account.full_name } }))
  const models = [...new Set([MODEL, ...sessions.map(session => session.model?.replace(/\[.*$/, '')).filter(Boolean)])].map(id => {
    const match = id.match(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)/)
    const name = match ? `${match[1][0].toUpperCase() + match[1].slice(1)} ${match[2]}.${match[3]}` : id
    return { id, name, section: 'main', disabled_reason: null, supports_vision: true, supports_files: true }
  })
  const bootstrap = { account, feature_flags: {}, statsig: {}, growthbook: { features: {} }, featureFlagsOrgUuid: ORG, model_selector_state: [{ id: 'chat', model: MODEL }, { id: 'code', model: MODEL },...(options.localBackend?[{id:'cowork',model:MODEL}]:[])], model_selector_config: [{ id: 'chat', models, default_model: MODEL }, { id: 'code', models, default_model: MODEL },...(options.localBackend?[{id:'cowork',models,default_model:MODEL}]:[])], current_user_access: { features: ['claude_code', 'claude_code_desktop', 'claude_code_web',...(options.localBackend?['cowork']:[])].map(feature => ({ feature, status: 'available' })) }, classic_mode_available: true, melange_available: false,system_prompts:{},cowork_sysprompt_map:{} }
  const gatedLocale=require('./locale.cjs').loadGatedLocale(options.root,options.locale||'en-US');if(gatedLocale)bootstrap.gated_messages=gatedLocale
  if (dataset.channels?.length||options.localBackend) for (const flag of ['amber_tributary_heron', 'amber_tributary_osprey',...(options.localBackend?['yukon_silver','papi_mcp','claudeai_custom_connector_edit_url','chilling_sloth_clocks','claude_ai_unified_routines','claudeai_cc_epitaxy_session_presets_main']:[])]) {
    let hash = 0
    for (const character of flag) hash = (hash * 31 + character.charCodeAt(0)) | 0
    bootstrap.feature_flags[String(hash >>> 0)] = true
    bootstrap.feature_flags[flag] = true
    bootstrap.growthbook.features[flag] = {defaultValue:true}
    bootstrap.growthbook.features[String(hash >>> 0)] = { defaultValue: true }
  }
  function ipc(channel, args = []) {
    const parts = channel.split('_$_'), method = parts.at(-1), service = parts.at(-2)
    if (channel.includes('sessionsBridgeStatus')) return { conflict: false, dispatchAgentName: null }
    if (channel.includes('hybridTransition')) return { kind: 'none' }
    if (channel.includes('managedRendererConfig')) return { disableEssentialTelemetry: true, disableNonessentialTelemetry: true }
    if (channel.includes('updaterState')) return { status: 'idle', isManualCheck: false }
    if (channel.includes('bootstrapState')) return { pendingRestart: false, phase: 'ready', login: { provider: 'anthropic' } }
    if (channel.includes('compositing')) return { software: false }
    if (channel.includes('cliImport')) return { stage: 'closed', seq: 0 }
    if (channel.includes('supportBundleState')) return { stage: 'closed' }
    if (channel.includes('connectedFilesState')) return { files: [] }
    if (/interactiveAuth|grandPrixStatus/.test(channel)) return { state: 'idle', status: 'idle' }
    if (method === 'getInitialLocale') return initialLocale??=require('./locale.cjs').loadLocale(options.root,options.locale||'en-US')
    if (method === 'getAppName') return 'Claude'
    if (method === 'getBuildProps') return options.buildProps || { appVersion: 'Local reference', buildType: 'prod', commitHash: 'UNKNOWN', commitTimestamp: '', isNestBuild: false }
    if (method === 'getSupport') return { url: '', email: '' }
    if (method === 'status' && service === 'Buddy') return { status: 'disconnected' }
    if (method === 'deviceStatus' && service === 'Buddy') return { connected: false }
    if (channel.includes('FindInPage') && channel.includes('density')) return 'comfortable'
    if (method === 'getPreferences') return { ...preferences }
    if (method === 'setPreference') { preferences[args[0]] = args[1]; return { ...preferences } }
    if (method === 'isEnabled' && service === 'CoworkFilePreview') return false
    if (method === 'getStatus' && service === 'ClaudeCode') return 'ready'
    if (method === 'getSystemInfo') return { app_version: 'reference', os_version: 'macOS', platform: 'darwin', arch: 'arm64', total_memory: 17179869184, cpu_model: 'Local reference' }
    if (method === 'getAll') return service === 'LocalSessions' ? sessions : []
    if (method === 'getAllSessionPreviewTabs') return []
    if (method === 'getSessionList') return { sessions, loadGeneration: 1, archivedPending: false }
    if (method === 'getSession') return sessions.find(session => session.sessionId === args[0]) || null
    if (method === 'requestTranscriptPort') return false
    if (method === 'getTranscript') return transcripts[args[0]] || []
    if (method === 'getTranscriptPage' || method === 'getTranscriptTail') {
      const rows = transcripts[args[0]] || [], before = method === 'getTranscriptPage' ? args[1] : ''
      const end = before ? Math.max(0, rows.findIndex(row => row.uuid === before)) : rows.length
      const limit = (method === 'getTranscriptPage' ? args[2] : args[1]) || 200
      return { found: !!transcripts[args[0]], messages: rows.slice(Math.max(0, end - limit), end), hasMore: end > limit, totalRows: rows.length }
    }
    if (method === 'getCodeStats') return require('./code-stats.cjs').codeStats(dataset)
    if (method === 'getProjectFileListIfChanged' || method === 'getSessionMissReason') return null
    if (method === 'getDefaultEffort') return 'high'
    if (method === 'getDefaultBrowserName') return 'Default browser'
    if (method === 'isStartupOnLoginEnabled' || method === 'isMenuBarEnabled') return false
    if (method === 'getGlobalShortcut') return 'Alt+Space'
    if (method === 'getAuthorizationStatus') return 'authorized'
    if (method === 'getGitInfo') return null
    if (method === 'getGitStateSnapshot') return { repositories: [], gitInfo: null }
    if (method === 'personOpenedSession' || method === 'warmSession') return null
    if (method === 'getLocalMcpServers') return []
    if (method === 'getContextUsage') return null
    if (method === 'checkTrust') return { trusted: false, sources: [], hasDangerousFeatures: false }
    if (method === 'getAutoImportStatus') return { state: 'idle' }
    if (method === 'getPendingSSHPasswordRequests' || method === 'listGlobalOutputStyles') return []
    if (method === 'declareSSHPromptKinds') return null
    if (method === 'getSSHHostToolGrants') return {}
    if (method === 'getLocalSandboxStatus') return { status: 'unavailable', unavailableReason: 'Desktop sandbox management is unavailable; execution uses Claude Code’s configured permissions.' }
    if (method === 'isAvailable' && service === 'Launch') return false
    if (method === 'getStatus' && service === 'WakeScheduler') return { available: false, enabled: false }
    if (method === 'isOpenInDefaultAppEnabled') return false
    if (method === 'prewarmAuth') return null
    if (service === 'LocalSessionPresets' && method === 'load') return []
    if (channel.includes('activeServers')) return []
    if (channel.includes('attachment')) return null
    if (channel.includes('remoteControlServeStatus')) return { status: 'idle' }
    if (/^(getSSHConfigs|listWslDistros|getDetectedProjects|getSupportedCommands|getAgents|getSessionCliMcpServers)$/.test(method)) return []
    if (method === 'getSupportedFeatures') return { chillingSlothEnterprise: { status: 'supported' }, localAgentMode: { status: options.localBackend?'supported':'unavailable' }, yukonSilver:{status:options.localBackend?'supported':'unavailable'}, sideSessions: { status: 'supported' }, nestedArchiveKeepsFamily: { status: 'supported' } }
    if (/^(getSessionsBridgeEnabled|getBridgeConsent|getAppFocused|getKeptHidden|claimMenuStart)$/.test(method)) return false
    if (method === 'getConfigHealth') return { status: 'healthy', issues: [], errors: [] }
    if (method === 'resolveLocalSettings') return { model: MODEL, permissionMode: 'default', allowedTools: [], settings: {} }
    if (method === 'checkGitAvailable') return { available: false, reason: 'not-found' }
    if (method === 'getVisibility') return 'visible'
    if (method === 'getImportCapabilities') return { available: false, local1PSessionCount: 0, canImport: false }
    if (method === 'getState') return {}
    if (method === 'getZoomFactor') return 1
    if (/^(getFullscreen|isExtensionsEnabled|isLocalDevMcpEnabled|isHostLoopModeEnabled|isHostLoopDevOverrideActive)$/.test(method)) return false
    if (/^(markListenerReady|prepare|ready|requestLocaleChange)$/.test(method)) return null
    if (channel === 'artifact-window-open-gate:state') return { enabled: false }
    if (/^(getDefaultWorkspaceFolders|getDirectMcpServerStatuses|getManagedAskToolNames|getInstalledExtensionsWithState|getAllSpaces|getRemoteSessionSpaces|list|listServers|listSwitchableProfiles|list-mcp-servers)$/.test(method)) return []
    // Renderer telemetry and capability announcements do not perform user actions.
    if (/^report/.test(method) || method === 'titleBarReady') return null
    const announcements={BuddyRemoteFeed:['sync'],Account:['setAccountDetails'],BuddyBleTransport:['reportState'],CloudMove:['setCloudMoveListening'],Custom3pSetup:['setHybridOrgList'],FindInPageProvider:['setProviderActive'],Launch:['setRoutedLinkConfirmReady'],LocalPlugins:['syncRemotePlugins'],LocalSessions:['setAccountBranchPrefix','setAvailableCodeModels','setBackgroundTasksShortcutArmed','setCodeSettingAvailability','setCustomGroups','setFocusedSession','setSessionPaneMenuState','setShellPtyTitle','setThinkingSummariesWanted','setVisibility'],OsEntryPlaces:['report'],MenuEvents:['claimEditCommands'],QuickEntry:['setRecentChats'],Resources:['setFindInPageClaimed','setFocusedCwd'],WindowControl:['setIncognitoMode','setThemeMode'],WindowLayout:['setLayoutCommandListening']}
    if (announcements[service]?.includes(method)) return null
    throw new Error(`Local reference adapter does not implement ${service}.${method}`)
  }
  function api(pathname, method = 'GET') {
    if (method !== 'GET') return { status: 501, body: { error: { type: 'local_reference_unimplemented', message: `Local reference does not implement ${method} ${pathname}` } } }
    let body
    const channel = pathname.match(/^\/v1\/code\/channels\/([^/]+)(?:\/(.*))?$/)
    if (channel) {
      const record = dataset.channels?.find(row => row.id === channel[1])
      if (!record) return { status: 404, body: { error: { message: 'Code project is not in the local snapshot.' } } }
      if (channel[2] === 'messages/stream') return { status: 204 }
      if (!channel[2]) return { status: 200, body: record }
      if (channel[2] === 'config') return { status: 200, body: { model: MODEL, instructions: '', plugins: [], connectors: [] } }
      if (channel[2] === 'timeline' || channel[2]?.startsWith('threads/') || ['resources', 'files', 'attachments', 'members', 'agents', 'connectors'].includes(channel[2])) return { status: 200, body: { data: [], has_more: false, next_cursor: null } }
    }
    const conversation = pathname.match(/\/chat_conversations\/([^/]+)$/)
    if (conversation) {
      const chat = dataset.chats?.find(chat => chat.uuid === conversation[1])
      const messages = dataset.hubTranscripts?.[conversation[1]]
      if (!messages) return { status: 501, body: { error: { type: 'local_reference_not_cached', message: 'This conversation’s message body was not cached locally.' } } }
      return { status: 200, body: { ...chat, uuid: conversation[1], name: chat?.name || 'Cached conversation', model: chat?.model || MODEL, settings: chat?.settings || {}, chat_messages: messages, current_leaf_message_uuid: chat?.current_leaf_message_uuid || messages.at(-1)?.uuid } }
    }
    const remote = pathname.match(/^\/v1\/(?:code\/)?sessions\/([^/]+)(?:\/(.*))?$/)
    if (remote) {
      const id = remote[1].replace(/^cse_/, 'session_')
      if (remote[2] === 'events') return { status: 200, body: { data: (dataset.remoteTranscripts?.[id] || []).map(row => ({ event_id: row.uuid, payload: row, created_at: row.timestamp || row.created_at })), has_more: false, next_cursor: null } }
      const session = dataset.remoteSessions?.find(session => session.id === id)
      if (!remote[2] && session) return { status: 200, body: session }
      if (!remote[2] && dataset.remoteTranscripts?.[id]) {
        const project = dataset.channels?.find(channel => channel.overview_session_id?.replace(/^cse_/, 'session_') === id)
        return { status: 200, body: { id, type: 'session', title: project?.name || 'Cached conversation', session_status: 'paused', session_context: { model: MODEL, sources: [], outcomes: [] }, tags: [], created_at: project?.created_at || dataset.importedAt, updated_at: project?.last_message_at || dataset.importedAt } }
      }
    }
    const projectRequest = pathname.match(/\/projects\/([^/]+)(?:\/(.*))?$/)
    if (projectRequest) {
      const project = projects.find(project => project.uuid === projectRequest[1])
      if (!project) return { status: 404, body: { error: { message: 'Project is not in the local snapshot.' } } }
      const suffix = projectRequest[2]
      if (!suffix) return { status: 200, body: { ...project, prompt_template: project.prompt_template || '', docs: [] } }
      if (suffix === 'conversations_v2') return { status: 200, body: { data: dataset.chats?.filter(chat => (chat.project?.uuid || chat.project) === project.uuid) || [], has_more: false } }
      if (['files', 'syncs', 'accounts', 'docs'].includes(suffix)) return { status: 200, body: [] }
    }
    if (/^\/(?:edge-)?api\/bootstrap(?:\/[^/]+\/app_start)?$/.test(pathname)) body = bootstrap
    else if (pathname.endsWith('/current_user_access')) body = bootstrap.current_user_access
    else if (pathname === '/v1/code/sessions') body = { object: 'list', data: dataset.remoteSessions || [], has_more: false, last_id: null }
    else if (pathname === '/v1/code/channels') body = { data: (dataset.channels || []).filter(row => !row.archived_at && !row.disabled_at), has_more: false, next_cursor: null }
    else if (pathname === '/v1/code/triggers' || /\/environments$/.test(pathname)) body = { object: 'list', data: [], has_more: false, last_id: null }
    else if (pathname === '/api/account_profile') body = { conversation_preferences: '', ...account }
    else if (pathname === '/api/account/settings') body = account.settings
    else if (pathname.endsWith('/chat_conversations_v2')) body = { data: dataset.chats || [], has_more: false, next_cursor: null }
    else if (pathname.endsWith('/projects_v2')) body = { data: projects, pagination: { total: projects.length, limit: 30, offset: 0, has_more: false }, has_archived: false }
    else if (pathname.endsWith('/projects')) body = projects
    else if (pathname.endsWith('/chat_conversations')) body = dataset.chats || []
    else if (/\/activation\/[^/]+\/tasks$/.test(pathname)) body = { tasks: [] }
    else if (/\/(projects|chat_conversations|member_invites|discoverable|tasks|models|sync_sources)$/.test(pathname)) body = []
    else if (pathname.endsWith('/user_settings')) body = { enabled: true, has_completed_onboarding: true, default_model: MODEL }
    else if (pathname.endsWith('/feature_settings')) body = { claude_code_web_enabled: true, claude_code_desktop_enabled: true }
    else if (pathname.endsWith('/subscription_status')) body = {...dataset.subscriptionProfile,status:dataset.subscriptionProfile?.status||'active',tier:account.memberships[0].organization.capabilities.includes('claude_max')?'max':'pro'}
    else if(pathname.endsWith('/cowork_settings'))return {status:200,body:{enabled:!!options.localBackend}}
    else if (/\/(members_limit|sync\/settings|sync\/github\/auth)$/.test(pathname)) body = {}
    else if (pathname.includes('/event_logging/')) return { status: 204 }
    else return { status: 501, body: { error: { type: 'local_reference_unimplemented', message: `Local reference does not implement ${method} ${pathname}` } } }
    return { status: 200, body }
  }
  return { ipc, api }
}
module.exports = { createAdapter }
