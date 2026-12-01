export type MdView = 'preview' | 'markdown'
export const MD_VIEW_KEY = 'files.markdownView'

export const mdView = (v: unknown): MdView => (v === 'markdown' ? 'markdown' : 'preview')

export const isMarkdown = (path: string): boolean => /\.(md|markdown|mdown|mkd)$/i.test(path)
