import { Profiler } from 'react'
import { Shell } from '@/shell'
import { floatWindowId } from './data/float-pins'
import { lazyNamed } from './data/lazy-screens'
import { PreviewHost } from './components/Attachments'
import { LagNotice } from './components/JournalPanel'
import { installTextInput } from './data/text-input'
import { journalRender } from './data/journal'
import { installMarkdownCopy } from './data/quote'

installTextInput()
installMarkdownCopy()

const floatId = floatWindowId()
const FloatWindowPage = lazyNamed(() => import('./components/FloatWindowPage'), 'FloatWindowPage')
const NotesWindowPage = lazyNamed(() => import('./components/NotesFloat'), 'NotesWindowPage')

export function Root() {
  if (floatId)
    return (
      <>
        {floatId === 'learn-notes' ? <NotesWindowPage /> : <FloatWindowPage id={floatId} />}
        <PreviewHost />
      </>
    )
  return (
    <>
      <Profiler id="app" onRender={journalRender}>
        <Shell />
      </Profiler>
      <PreviewHost />
      <LagNotice />
    </>
  )
}
