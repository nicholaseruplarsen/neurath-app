export interface AppSettings {
  autocorrect: boolean
  predictions: boolean
  banners: boolean
  phonePush: boolean
  agentPriority: 'utility' | 'normal'
  autoCompactWindow: number
  longLivedCompactWindow: number
  agentIdleMinutes: number
  sharedRuntime: boolean
  claudeAcp: boolean
  claudeAcpTasks: boolean
}

export const DEFAULT_APP_SETTINGS: AppSettings = { autocorrect: true, predictions: true, banners: true, phonePush: true, agentPriority: 'utility', autoCompactWindow: 400_000, longLivedCompactWindow: 193_000, agentIdleMinutes: 10, sharedRuntime: false, claudeAcp: false, claudeAcpTasks: false }

export interface AppSettingsView {
  settings: AppSettings
  fileError?: string | null
  nativeLive: boolean
  system: { autocorrect: boolean; predictions: boolean }
  coordinator: { workerModel: string | null; maxRunning: number; effort: 'low' | 'medium'; codeMode: boolean }
}
