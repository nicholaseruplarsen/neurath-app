import workletUrl from './dictation-worklet.js?url&no-inline'

export interface DictationRecording {
  begin: () => void
  stop: () => Promise<void>
  cancel: () => void
}

export async function recordDictation(onAudio: (audio: Uint8Array) => void, onEnded: () => void): Promise<DictationRecording> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone recording is unavailable in this window.')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false })
  } catch (error) {
    const name = (error as DOMException).name
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('Allow Neurath (or Electron) in System Settings → Privacy & Security → Microphone, then try again.')
    if (name === 'NotFoundError') throw new Error('Connect a microphone, then try again.')
    throw new Error('The microphone could not start. Check your input device and try again.')
  }
  let context: AudioContext | null = null
  let node: AudioWorkletNode | null = null
  let source: MediaStreamAudioSourceNode | null = null
  const release = () => {
    stream.getTracks().forEach((track) => { track.onended = null; track.stop() })
    node?.disconnect(); source?.disconnect()
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }
  try {
    context = new AudioContext({ sampleRate: 16000 })
    if (context.sampleRate !== 16000) throw new Error('This audio device cannot record at the rate Claude dictation needs.')
    await context.audioWorklet.addModule(workletUrl)
    await context.resume()
    node = new AudioWorkletNode(context, 'dictation-pcm', { channelCount: 1, channelCountMode: 'explicit' })
    source = context.createMediaStreamSource(stream)
    source.connect(node)
    node.connect(context.destination)
    let stopped: (() => void) | null = null
    let cancelled = false
    node.port.onmessage = ({ data }) => {
      if (data === 'stopped') stopped?.()
      else if (!cancelled && data instanceof ArrayBuffer) onAudio(new Uint8Array(data))
    }
    node.onprocessorerror = onEnded
    for (const track of stream.getAudioTracks()) track.onended = onEnded
    return {
      begin: () => node?.port.postMessage('start'),
      stop: () => new Promise<void>((resolve) => {
        const finish = () => { clearTimeout(timeout); stopped = null; release(); resolve() }
        const timeout = setTimeout(finish, 1000)
        stopped = finish
        node?.port.postMessage('stop')
      }),
      cancel: () => { cancelled = true; release(); stopped?.() }
    }
  } catch (error) { release(); throw error }
}
