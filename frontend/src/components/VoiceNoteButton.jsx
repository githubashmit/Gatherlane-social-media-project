import { useEffect, useRef, useState } from 'react'

export default function VoiceNoteButton({ disabled, onFile, onError }) {
  const [recording, setRecording] = useState(false)
  const [starting, setStarting] = useState(false)
  const active = useRef(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const current = active.current
      if (current) {
        clearTimeout(current.timer)
        current.stream.getTracks().forEach((track) => track.stop())
      }
    }
  }, [])

  async function toggle() {
    if (active.current?.recorder.state === 'recording') {
      active.current.recorder.stop()
      return
    }
    setStarting(true)
    let stream
    try {
      const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type))
      if (!mimeType) throw new Error('Recording is unavailable in this browser.')
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) { stream.getTracks().forEach((track) => track.stop()); return }
      const recorder = new MediaRecorder(stream, { mimeType })
      const chunks = []
      const timer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 120000)
      active.current = { recorder, stream, timer }
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => { if (mounted.current) onError('Recording could not continue.') }
      recorder.onstop = () => {
        clearTimeout(timer)
        stream.getTracks().forEach((track) => track.stop())
        active.current = null
        if (!mounted.current) return
        setRecording(false)
        const type = mimeType.split(';')[0]
        if (chunks.length) onFile(new File(chunks, 'Voice note.' + type.split('/')[1], { type }))
      }
      recorder.start()
      setRecording(true)
    } catch {
      stream?.getTracks().forEach((track) => track.stop())
      if (mounted.current) onError('Could not record audio. Check microphone permission and browser support.')
    } finally {
      if (mounted.current) setStarting(false)
    }
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return null
  return <button type="button" className="chat-tool" disabled={(disabled && !recording) || starting}
    aria-label={recording ? 'Stop recording voice note' : 'Record voice note'} aria-pressed={recording}
    title={recording ? 'Stop recording' : 'Record voice note'} onClick={toggle}>
    {recording ? '■' : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-3 0h6" />
    </svg>}
  </button>
}
