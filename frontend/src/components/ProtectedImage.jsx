import { useEffect, useRef, useState } from 'react'

export default function ProtectedImage({ path, token, alt, className, optional = false, video = false, audio = false, download = false, lazy = false }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(!video && !lazy)
  const placeholder = useRef(null)

  useEffect(() => {
    if (ready || !placeholder.current) return
    if (!('IntersectionObserver' in window)) {
      setReady(true)
      return
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setReady(true)
        observer.disconnect()
      }
    }, { rootMargin: '200px' })
    observer.observe(placeholder.current)
    return () => observer.disconnect()
  }, [ready])

  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    let objectUrl

    async function load() {
      try {
        const response = await fetch(path, {
          headers: { Authorization: 'Bearer ' + token },
          signal: controller.signal,
        })
        if (optional && response.status === 404) return
        if (!response.ok) throw new Error('Could not load media.')
        const file = await response.blob()
        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(file)
          setUrl(objectUrl)
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    }

    load()
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, token, optional, ready])

  if (failed) return optional ? null : <p className="post-media-status">Could not load this media.</p>
  if (!url) return optional ? null : <p ref={placeholder} className="post-media-status" role="status">Loading {video ? 'video' : audio ? 'voice note' : download ? 'document' : 'photo'}…</p>
  if (download) return <a className="subtle-button" href={url} download={alt}>{alt}</a>
  if (audio) return <audio src={url} controls aria-label={alt} className={className} />
  if (video) return <video src={url} controls playsInline aria-label={alt} className={className} />

  return <img src={url} alt={alt} className={className} />
}
