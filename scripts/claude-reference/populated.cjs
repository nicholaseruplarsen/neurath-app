const fs = require('node:fs'), path = require('node:path')
const { capture, DEFAULT_ROUTES } = require('./capture.cjs')
function populatedRoutes(dataset) {
  const routes = [...DEFAULT_ROUTES]
  const fork = dataset.sessions?.find(session => session.forkedFromSessionId)
  const selected = dataset.sessions?.find(session => session.sessionId === fork?.forkedFromSessionId) || dataset.sessions?.[0]
  if (selected) {
    routes.push({ route: '/epitaxy/' + selected.sessionId, name: 'code-conversation', label: 'Code conversation' })
    routes.push({ route: '/epitaxy/' + selected.sessionId, name: 'tool-output', label: 'Expanded tool output', action: 'tools' })
  }
  if (fork) routes.push({ route: '/epitaxy/' + fork.sessionId, name: 'code-fork', label: 'Forked conversation' })
  const project = dataset.projects?.find(project => !project.archived_at && project.is_starter_project) || dataset.projects?.[0]
  if (project) routes.push({ route: '/project/' + project.uuid, name: 'project-detail', label: 'Project detail' })
  const hub = Object.keys(dataset.hubTranscripts || {})[0]
  if (hub) routes.push({ route: '/chat/' + hub, name: 'chat-conversation', label: 'Regular chat conversation' })
  const remote = dataset.remoteSessions?.find(session => dataset.remoteTranscripts?.[session.id]?.length)
  if (remote) routes.push({ route: '/epitaxy/' + remote.id.replace(/^session_/, 'cse_'), name: 'remote-conversation', label: 'Cached remote Code conversation' })
  const channel = dataset.channels?.[0]
  if (channel) routes.push({ route: '/epitaxy/project/' + channel.id, name: 'code-project', label: 'Code project' })
  return routes
}
async function capturePopulated(template, output) {
  const dataset = JSON.parse(fs.readFileSync(path.join(template, 'dataset.json'), 'utf8'))
  return capture(template, output, populatedRoutes(dataset))
}
module.exports = { capturePopulated, populatedRoutes }
