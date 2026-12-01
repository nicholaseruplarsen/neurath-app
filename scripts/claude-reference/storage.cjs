const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const {FRAME_FIELDS}=require('./sidebar-state.cjs')
async function readSnapshot(profile) {
  if (!fs.existsSync(path.join(profile, 'Local Storage')) && !fs.existsSync(path.join(profile, 'IndexedDB'))) return {}
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-layout-snapshot-'))
  let application
  try {
    for (const name of ['Local Storage', 'IndexedDB']) if (fs.existsSync(path.join(profile, name))) fs.cpSync(path.join(profile, name), path.join(temporary, name), { recursive: true })
    application = await require('@playwright/test')._electron.launch({ args: [path.join(__dirname, 'storage-main.cjs')], env: { ...process.env, REFERENCE_STORAGE_PROFILE: temporary } })
    const page = await application.firstWindow()
    await page.waitForURL('https://claude.ai/')
    const snapshot = await page.evaluate(async () => {
      const databases = new Set((await indexedDB.databases()).map(db => db.name))
      const read = (name, store, key) => new Promise(resolve => {
        if (!databases.has(name)) return resolve(undefined)
        const request = indexedDB.open(name)
        request.onerror = () => resolve(undefined)
        request.onsuccess = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(store)) { db.close(); return resolve(undefined) }
          const transaction = db.transaction(store), objectStore = transaction.objectStore(store)
          const result = key ? objectStore.get(key) : objectStore.getAll()
          transaction.oncomplete = () => { resolve(result.result); db.close() }
          transaction.onerror = () => { resolve(undefined); db.close() }
        }
      })
      const queryCache = await read('keyval-store', 'keyval', 'react-query-cache')
      const allowed = new Set(['chat_conversation_list', 'project_list', 'sessions_api_list_sessions', 'cc-project-channels'])
      const queries = (queryCache?.clientState?.queries || []).filter(query => allowed.has(query.queryKey?.[0])).map(query => ({ kind: query.queryKey[0], data: query.state?.data }))
      const trees = (await read('claude-conversation-store', 'trees') || []).map(row => ({ uuid: row.conversationUuid, product: row.product, messages: row.tree?.messages || [] }))
      return { frame: localStorage.getItem('dframe-store'), queries, trees }
    })
    const parsed = JSON.parse(snapshot.frame || '{}'), state = parsed.state || parsed
    return { layout: { state: Object.fromEntries(FRAME_FIELDS.filter(key => state[key] !== undefined).map(key => [key, state[key]])), version: parsed.version || 0 }, queries: snapshot.queries, trees: snapshot.trees }
  } finally { await application?.close(); fs.rmSync(temporary, { recursive: true, force: true }) }
}
module.exports = { readSnapshot, FRAME_FIELDS }
