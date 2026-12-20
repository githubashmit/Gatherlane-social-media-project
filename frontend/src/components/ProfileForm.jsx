import { useEffect, useRef, useState } from 'react'
import FeedPage from './FeedPage.jsx'
import ProtectedImage from './ProtectedImage.jsx'
import { AccountAvatar } from './PostImage.jsx'
import { FollowButton } from './PeopleDirectory.jsx'
import AccountVerification, { UsernameField } from './AccountVerification.jsx'

function ProfileForm({ token, initial, onSaved }) {
  const [profile, setProfile] = useState(() => ({ ...initial, socialText: initial.socialLinks.join('\n') }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function handleSave(event) {
    event.preventDefault()
    if (saving || !profile.name.trim()) return

    setSaving(true)
    setError('')

    try {
      const response = await fetch('/api/users/me', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({
          name: profile.name,
          bio: profile.bio,
          headline: profile.headline,
          location: profile.location,
          username: profile.username,
          website: profile.website,
          socialLinks: profile.socialText.split('\n').map((link) => link.trim()).filter(Boolean),
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setError(data.message || 'Could not save your profile.')
        return
      }

      onSaved(data)
    } catch {
      setError('Could not save your profile. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
      <form onSubmit={handleSave} className="space-y-3 rounded-lg border border-slate-200 p-4">
        <p className="text-sm text-slate-700">Email address: {profile.email}</p>

        <label className="block">
          Display name
          <input
            required
            maxLength={80}
            value={profile.name}
            disabled={saving}
            onChange={(event) => setProfile({ ...profile, name: event.target.value })}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>

        <UsernameField
          value={profile.username}
          name={profile.name}
          disabled={saving}
          onChange={(username) => setProfile({ ...profile, username })}
        />

        <label className="block">
          Professional headline
          <input
            maxLength={100}
            value={profile.headline ?? ''}
            disabled={saving}
            onChange={(event) => setProfile({ ...profile, headline: event.target.value })}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>

        <label className="block">
          Location
          <input
            maxLength={80}
            value={profile.location ?? ''}
            disabled={saving}
            onChange={(event) => setProfile({ ...profile, location: event.target.value })}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>

        <label className="block">
          Bio
          <textarea
            rows={3}
            maxLength={300}
            value={profile.bio}
            disabled={saving}
            onChange={(event) => setProfile({ ...profile, bio: event.target.value })}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>

        <label className="block">
          Website URL
          <input type="url" maxLength={500} value={profile.website} disabled={saving}
            onChange={(event) => setProfile({ ...profile, website: event.target.value })}
            className="mt-1 block w-full rounded border border-slate-300 p-2" />
        </label>
        <label className="block">
          Social links (one URL per line, up to five)
          <textarea rows={3} maxLength={2505} value={profile.socialText} disabled={saving}
            onChange={(event) => setProfile({ ...profile, socialText: event.target.value })}
            className="mt-1 block w-full rounded border border-slate-300 p-2" />
        </label>

        {error && <p role="alert">{error}</p>}

        <button
          type="submit"
          disabled={saving || !profile.name.trim()}
          className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </form>
  )
}

const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxBytes = 1024 * 1024
const extensionTypes = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
])

function getImageType(file) {
  if (imageTypes.includes(file.type)) return file.type
  if (file.type && file.type !== 'application/octet-stream') return undefined
  return extensionTypes.get(file.name.split('.').pop().toLowerCase())
}


function ProfileImageEditor({ token, kind, exists, onChange }) {
  const [file, setFile] = useState(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const request = useRef(null)
  const limit = kind === 'cover' ? 4 : 1
  const title = kind === 'cover' ? 'Cover photo' : 'Profile photo'

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    return () => { if (file) URL.revokeObjectURL(file.preview) }
  }, [file])

  function select(event) {
    const next = event.target.files[0]
    event.target.value = ''
    setError('')
    setFile(null)
    if (!next) return
    if (!getImageType(next) || !next.size || next.size > limit * maxBytes) {
      setError('Choose a JPEG, PNG, or WebP image up to ' + limit + ' MB.')
      return
    }
    setFile({ image: next, preview: URL.createObjectURL(next) })
  }

  function save(remove = false) {
    if (request.current || (!remove && !file)) return
    const xhr = new XMLHttpRequest()
    request.current = xhr
    setProgress(0)
    setError('')
    xhr.open(remove ? 'DELETE' : 'PUT', '/api/users/me/' + kind)
    xhr.setRequestHeader('Authorization', 'Bearer ' + token)
    if (!remove) xhr.setRequestHeader('Content-Type', getImageType(file.image))
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) setProgress(Math.round(event.loaded / event.total * 100))
    }
    xhr.onloadend = () => {
      request.current = null
      setProgress(null)
    }
    xhr.onerror = () => setError('Could not connect. Try again.')
    xhr.onload = () => {
      if (xhr.status === 204) {
        setFile(null)
        onChange(!remove, title + (remove ? ' removed.' : ' saved.'))
        return
      }
      let message = 'Could not update the image.'
      try { message = JSON.parse(xhr.responseText).message || message } catch { /* use the default message */ }
      setError(message)
    }
    xhr.send(remove ? null : file.image)
  }

  return (
    <div className="profile-image-editor">
      <h3>{title}</h3>
      {file && <img src={file.preview} alt={title + ' preview'} />}
      <label>{title} file
        <input type="file" accept={imageTypes.join(',')} onChange={select} disabled={progress !== null} />
      </label>
      <small>JPEG, PNG, or WebP up to {limit} MB</small>
      {progress !== null && <progress value={progress} max={100} aria-label={title + ' upload progress'} />}
      <div className="profile-actions">
        <button type="button" className="primary-button" onClick={() => save()} disabled={!file || progress !== null}>Upload</button>
        {exists && <button type="button" className="subtle-button" onClick={() => save(true)} disabled={progress !== null}>Remove</button>}
      </div>
      {error && <p role="alert" className="g-error">{error}</p>}
    </div>
  )
}

function ProfilePeople({ profile, relation, token, onClose, onFollowChange }) {
  const dialog = useRef(null)
  const [result, setResult] = useState({ people: [], next: '' })
  const [cursor, setCursor] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const title = relation === 'followers' ? 'Followers' : 'Following'

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const controller = new AbortController()
    const url = '/api/people/' + profile.id + '/' + relation + (cursor ? '?after=' + encodeURIComponent(cursor) : '')
    async function load() {
      try {
        const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal })
        if (!response.ok) throw new Error('Could not load accounts.')
        const data = await response.json()
        if (!controller.signal.aborted) setResult((old) => ({
          people: [...old.people, ...data.people.filter((person) => !old.people.some((item) => item.id === person.id))],
          next: data.next,
        }))
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    return () => controller.abort()
  }, [profile.id, relation, token, cursor, retry])

  return (
    <dialog ref={dialog} onClose={onClose} className="dashboard-card profile-dialog" aria-labelledby="profile-people-title">
      <div className="profile-actions">
        <h2 id="profile-people-title">{title}</h2>
        <button type="button" className="subtle-button" onClick={() => dialog.current.close()}>Close</button>
      </div>
      {loading && <p role="status">Loading accounts…</p>}
      {error && <p role="alert">{error} <button type="button" onClick={() => {
        setError(''); setLoading(true); setRetry((value) => value + 1)
      }}>Try again</button></p>}
      {!loading && !error && !result.people.length && <p>No accounts to show yet.</p>}
      <ul className="profile-people">
        {result.people.map((person) => <li key={person.id}>
          <AccountAvatar id={person.id} name={person.name} token={token} />
          <a href={'#person/' + person.id} onClick={() => dialog.current.close()}>
            <strong>{person.name}</strong>{person.username && <small>@{person.username}</small>}
          </a>
          {person.id !== profile.id && <FollowButton personId={person.id} token={token}
            initiallyFollowing={person.following} onFollowChange={onFollowChange} />}
        </li>)}
      </ul>
      {result.next && !error && <button type="button" disabled={loading} className="subtle-button"
        onClick={() => { setLoading(true); setCursor(result.next) }}>Load more</button>}
    </dialog>
  )
}

const tabs = [['mine', 'Posts'], ['media', 'Media'], ['liked', 'Liked posts'], ['saved', 'Saved posts']]

export default function ProfilePage({ session, onSaved, onSessionExpired, onFollowChange }) {
  const { token } = session
  const [profile, setProfile] = useState(null)
  const [editing, setEditing] = useState(false)
  const [revision, setRevision] = useState(0)
  const [imageVersion, setImageVersion] = useState(0)
  const [tab, setTab] = useState('mine')
  const [relation, setRelation] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/users/me', { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal })
        if (controller.signal.aborted) return
        if (response.status === 401) return onSessionExpired()
        if (!response.ok) throw new Error('Could not load your profile.')
        const data = await response.json()
        if (!controller.signal.aborted) {
          setProfile(data)
          setError('')
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message)
      }
    }
    load()
    return () => controller.abort()
  }, [token, revision, onSessionExpired])

  async function share() {
    const url = new URL(window.location.href)
    url.hash = 'person/' + profile.id
    try {
      await navigator.clipboard.writeText(url.href)
      setNotice('Profile link copied.')
    } catch {
      setNotice(url.href)
    }
  }

  if (!profile) return error ? (
    <div className="dashboard-card feed-empty" role="alert">
      {error} <button type="button" className="subtle-button" onClick={() => setRevision((value) => value + 1)}>Try again</button>
    </div>
  ) : <div className="dashboard-card feed-skeleton" role="status" aria-label="Loading profile"><span /><span /><span /></div>

  const checklist = [
    ['Add a profile photo', profile.hasPhoto], ['Add a cover photo', profile.hasCover],
    ['Write your bio', profile.bio], ['Add your location', profile.location],
    ['Verify your email', profile.emailVerified],
  ]
  const completion = Math.round(checklist.filter(([, done]) => done).length / checklist.length * 100)
  const stats = profile.stats

  function imageChanged(field, present, message) {
    setProfile((current) => ({ ...current, [field]: present }))
    setImageVersion((value) => value + 1)
    setNotice(message)
  }

  return (
    <div className="profile-page feed-stack">
      <section className="dashboard-card profile-hero" aria-label="Your profile">
        <div className="profile-banner">
          {profile.hasCover && <ProtectedImage key={imageVersion} path="/api/users/me/cover" token={token}
            alt="Your cover photo" className="profile-cover" optional />}
        </div>
        <div className="profile-intro">
          <AccountAvatar key={imageVersion} id={profile.id} name={profile.name} token={token} className="profile-avatar" />
          <div className="profile-actions profile-header-actions">
            <button type="button" className="primary-button" aria-expanded={editing} onClick={() => setEditing(!editing)}>
              {editing ? 'Close editor' : 'Edit profile'}
            </button>
            <button type="button" className="subtle-button" onClick={share}>Share profile</button>
          </div>
          <h2>{profile.name} {profile.emailVerified && <span className="verified-check" title="Email verified" aria-label="Email verified">✓</span>}</h2>
          {profile.username && <p className="profile-detail">@{profile.username}</p>}
          {profile.headline && <p className="profile-headline">{profile.headline}</p>}
          {profile.location && <p className="profile-detail">{profile.location}</p>}
          {profile.bio && <p className="profile-bio">{profile.bio}</p>}
          {(profile.website || profile.socialLinks.length > 0) && <ul className="profile-links">
            {[...new Set([profile.website, ...profile.socialLinks].filter(Boolean))].map((url) =>
              <li key={url}><a href={url} target="_blank" rel="noreferrer">{new URL(url).hostname}</a></li>)}
          </ul>}
          <div className="profile-stats">
            <span><strong>{stats.posts}</strong> Posts</span>
            <button type="button" onClick={() => setRelation('followers')}><strong>{stats.followers}</strong> Followers</button>
            <button type="button" onClick={() => setRelation('following')}><strong>{stats.following}</strong> Following</button>
            <span><strong>{stats.likes}</strong> Likes received</span>
          </div>
        </div>
      </section>
      {notice && <p role="status" className="profile-notice">{notice}</p>}
      {error && <p role="alert" className="g-error">{error}</p>}
      {editing && <section className="dashboard-card profile-section" aria-label="Edit profile">
        <h2>Edit profile</h2>
        <div className="profile-image-grid">
          <ProfileImageEditor token={token} kind="photo" exists={profile.hasPhoto} onChange={(present, message) => imageChanged('hasPhoto', present, message)} />
          <ProfileImageEditor token={token} kind="cover" exists={profile.hasCover} onChange={(present, message) => imageChanged('hasCover', present, message)} />
        </div>
        <ProfileForm token={token} initial={profile} onSaved={(data) => {
          setProfile((current) => ({ ...current, ...data }))
          onSaved(data, token)
          setNotice('Profile saved.')
          setEditing(false)
        }} />
      </section>}
      <section className="dashboard-card profile-section">
        <h2>Profile completion · {completion}%</h2>
        <progress value={completion} max={100} aria-label="Profile completion" />
        <ul className="profile-checklist">{checklist.filter(([, done]) => !done).map(([label]) => <li key={label}>{label}</li>)}</ul>
      </section>
      <AccountVerification profile={profile} token={token} onVerified={() => setRevision((value) => value + 1)} />
      <section aria-label="Profile activity">
        <div className="feed-tabs profile-tabs" role="group" aria-label="Profile post filters">
          {tabs.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
        </div>
        <FeedPage key={tab} session={session} view={tab} grid onSessionExpired={onSessionExpired}
          onPostChange={() => setRevision((value) => value + 1)} />
      </section>
      {relation && <ProfilePeople key={relation} profile={profile} relation={relation} token={token}
        onClose={() => setRelation('')} onFollowChange={() => {
          onFollowChange()
          setRevision((value) => value + 1)
        }} />}
    </div>
  )
}
