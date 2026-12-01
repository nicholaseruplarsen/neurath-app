export type Edit = { text: string; was: string } | null

export const dirtyOf = (e: Edit): boolean => e !== null && e.text !== e.was

export const typed = (prev: Edit, text: string, disk: string | undefined): Edit => ({ text, was: prev?.was ?? disk ?? '' })

export const commitsNow = (shown: Edit, next: Edit): boolean => dirtyOf(shown) !== dirtyOf(next)
