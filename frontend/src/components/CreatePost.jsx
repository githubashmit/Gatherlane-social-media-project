import { useEffect, useRef, useState } from 'react'
import { AccountAvatar } from './PostImage.jsx'
import NavigationIcon from './NavigationIcon.jsx'

const formats = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  mp4: 'video/mp4', webm: 'video/webm',
}

export default function CreatePost({ session, onPost, posting, disabled, category, onCategoryChange, storyRequest }) {
  const [caption, setCaption] = useState('')
  const [attachment, setAttachment] = useState(null)
  const [preview, setPreview] = useState('')
  const [visibilityOverride, setVisibility] = useState(null)
  const visibility = visibilityOverride ?? session.user.preferences?.audience ?? 'community'
  const [feeling, setFeeling] = useState('')
  const [showFeeling, setShowFeeling] = useState(false)
  const [error, setError] = useState('')
  const captionInput = useRef(null)
  const photoInput = useRef(null)
  const videoInput = useRef(null)

  useEffect(() => {
    if (!attachment) return
    const url = URL.createObjectURL(attachment)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [attachment])

  useEffect(() => {
    if (!storyRequest) return
    captionInput.current?.focus()
  }, [storyRequest])

  function pickFile(event, kind) {
    const file = event.target.files?.[0]
    if (!file) return

    const type = file.type || formats[file.name.split('.').pop().toLowerCase()]
    const limit = kind === 'video' ? 6 : 2

    if (!Object.values(formats).includes(type) || !type.startsWith(kind + '/') ||
        !file.size || file.size > limit * 1024 * 1024) {
      setError(kind === 'video' ? 'Choose an MP4 or WebM video up to 6 MB.' : 'Choose a JPEG, PNG, or WebP photo up to 2 MB.')
      return
    }

    setAttachment(file.type ? file : new File([file], file.name, { type }))
    setError('')
  }

  async function publish(event) {
    event.preventDefault()
    if (disabled || (!caption.trim() && !attachment)) return

    setError('')
    const saved = await onPost({ caption, category, visibility, feeling, attachment })
    if (!saved) return

    setCaption('')
    setVisibility(null)
    setAttachment(null)
    setFeeling('')
    setShowFeeling(false)
    onCategoryChange('update')
  }

  return (
    <form onSubmit={publish} className="dashboard-card composer" aria-label="Create post">
      <div className="composer-entry">
        <AccountAvatar id={session.user.id} name={session.user.name} token={session.token} />
        <textarea ref={captionInput}
          aria-label="What's on your mind?"
          placeholder="What's on your mind?"
          rows={2}
          maxLength={10000}
          value={caption}
          disabled={posting}
          onChange={(event) => setCaption(event.target.value)}
        />
      </div>

      {attachment && preview && (
        <div className="composer-preview">
          {attachment.type.startsWith('video/')
            ? <video src={preview} controls playsInline aria-label="Video preview" />
            : <img src={preview} alt="Photo preview" />}
          <button type="button" className="subtle-button" disabled={posting} onClick={() => setAttachment(null)}>
            Remove attachment
          </button>
        </div>
      )}

      <div className="composer-actions">
        <div className="composer-tools">
          <input ref={photoInput} hidden type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={(event) => { pickFile(event, 'image'); event.target.value = '' }} />
          <input ref={videoInput} hidden type="file" accept="video/mp4,video/webm,.mp4,.webm"
            onChange={(event) => { pickFile(event, 'video'); event.target.value = '' }} />
          <button type="button" disabled={posting} onClick={() => photoInput.current?.click()}>
            <NavigationIcon name="image" /> Add photo
          </button>
          <button type="button" disabled={posting} onClick={() => videoInput.current?.click()}>
            <NavigationIcon name="video" /> Add video
          </button>
          <button type="button" disabled={posting} aria-expanded={showFeeling} onClick={() => setShowFeeling(!showFeeling)}>
            <NavigationIcon name="feeling" /> {feeling || 'Feeling'}
          </button>
        </div>
        <div className="composer-footer">
          <label className="composer-select">
            <span className="sr-only">Post visibility</span>
            <select value={visibility} onChange={(event) => setVisibility(event.target.value)}>
              <option value="community">Gatherlane members</option>
              <option value="private">Only me</option>
            </select>
          </label>
          <label className="composer-select">
            <span className="sr-only">Post type</span>
            <select value={category} onChange={(event) => onCategoryChange(event.target.value)}>
              <option value="update">Update</option>
              <option value="opportunity">Opportunity</option>
              <option value="story">24-hour status</option>
            </select>
          </label>
          <button type="submit" className="primary-button" disabled={disabled || (!caption.trim() && !attachment)}>
            {posting ? 'Posting…' : 'Post'}
          </button>
        </div>
      </div>

      {showFeeling && (
        <label className="composer-select">
          Feeling or activity
          <select value={feeling} onChange={(event) => setFeeling(event.target.value)}>
            {['', 'Happy', 'Excited', 'Grateful', 'Learning', 'Working'].map((item) =>
              <option key={item} value={item}>{item || 'Choose a feeling'}</option>
            )}
          </select>
        </label>
      )}
      {error && (
        <div className="g-error mt-3 flex flex-wrap items-center justify-between gap-2">
          <p role="alert">{error}</p>
          <button type="button" className="subtle-button" onClick={() => setError('')}>
            Dismiss
          </button>
        </div>
      )}
    </form>
  )
}
