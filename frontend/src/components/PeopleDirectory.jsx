import { useEffect, useState } from 'react'
import PostImage from './PostImage.jsx'
import ProtectedImage from './ProtectedImage.jsx'

function PeopleSearch({ token, onSelect, initialQuery = '' }) {
  const [name, setName] = useState(initialQuery)
  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(Boolean(initialQuery.trim()))
  const [error, setError] = useState('')
  const query = name.trim()

  useEffect(() => {
    if (!query) return

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ name: query })
        const response = await fetch('/api/people?' + params, {
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token },
        })
        const data = await response.json()

        if (controller.signal.aborted) return
        if (!response.ok) {
          setError(data.message || 'Could not search for people.')
          return
        }
        setPeople(data)
      } catch {
        if (!controller.signal.aborted) setError('Could not search for people.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 250)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, token])

  function changeName(event) {
    const nextName = event.target.value
    setName(nextName)
    if (nextName.trim() === query) return
    setPeople([])
    setError('')
    setLoading(Boolean(nextName.trim()))
  }

  return (
    <div className="dashboard-card space-y-2 p-4">
      <label className="block font-medium">
        Search by name, username, or headline
        <input
          type="search"
          value={name}
          maxLength={80}
          onChange={changeName}
          className="mt-1 block w-full rounded border border-slate-300 p-2"
        />
      </label>
      {loading && <p role="status">Searching…</p>}
      {error && <p role="alert">{error}</p>}
      {query && !loading && !error && people.length === 0 && <p>No matching accounts.</p>}

      {people.length > 0 && (
        <ul className="divide-y divide-slate-200">
          {people.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                onClick={() => onSelect(person)}
                className="w-full py-2 text-left text-blue-700 hover:underline"
              >
                <span className="block font-semibold">{person.name}</span>
                {person.username && <span className="block text-sm text-slate-600">@{person.username}</span>}
                {person.headline && <span className="block text-sm text-slate-600">{person.headline}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PersonProfile({ personId, token, onClose, onFollowChange, onMessage }) {
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function loadProfile() {
      try {
        const response = await fetch('/api/people/' + personId, {
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token },
        })
        const data = await response.json()

        if (controller.signal.aborted) return
        if (!response.ok) {
          setError(data.message || 'Could not load this profile.')
          return
        }
        setProfile(data)
      } catch {
        if (!controller.signal.aborted) setError('Could not load this profile.')
      }
    }

    loadProfile()
    return () => controller.abort()
  }, [personId, token])

  return (
    <section className="dashboard-card space-y-3 p-4" aria-label="Account profile">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="wrap-anywhere text-lg font-semibold">{profile?.name ?? 'Profile'} {profile?.verified && <span className="verified-check" title="Email verified" aria-label="Email verified">&#10003;</span>}</h2>
        <button type="button" onClick={onClose} className="rounded border border-slate-300 px-3 py-1">
          Close
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!profile && !error && <p role="status">Loading profile…</p>}

      {profile && (
        <>
          {profile.hasCover && <div className="profile-banner rounded-xl overflow-hidden">
            <ProtectedImage path={'/api/people/' + profile.id + '/cover'} token={token} alt="Profile cover"
              className="profile-cover" optional />
          </div>}
          <ProtectedImage
            path={'/api/people/' + profile.id + '/photo'}
            token={token}
            alt={'Profile photo of ' + profile.name}
            className="size-20 rounded-full object-cover"
            optional
          />
          {!profile.isOwnProfile && (
            <div className="flex flex-wrap gap-2">
              <FollowButton
                personId={profile.id}
                token={token}
                initiallyFollowing={profile.following} initiallyPending={profile.pendingFollow}
                onFollowChange={onFollowChange}
              />
              <button type="button" className="g-quiet" onClick={() => onMessage(profile.id)}>
                Message
              </button>
            </div>
          )}
          {profile.username && <p className="text-sm text-slate-600">@{profile.username}</p>}
          {profile.headline && <p className="wrap-anywhere font-semibold">{profile.headline}</p>}
          {profile.location && <p className="wrap-anywhere text-sm text-slate-600">{profile.location}</p>}
          {profile.bio && <p className="wrap-anywhere whitespace-pre-wrap">{profile.bio}</p>}

          <ul className="profile-links">
            {[...new Set([profile.website, ...(profile.socialLinks ?? [])].filter(Boolean))].map((url) =>
              <li key={url}><a href={url} target="_blank" rel="noreferrer">{new URL(url).hostname}</a></li>)}
          </ul>
          <h3 className="font-semibold">Recent posts</h3>
          {profile.privateProfile && <p>Follow this private account to see its posts.</p>}
          {!profile.privateProfile && profile.posts.length === 0 && <p>No posts yet.</p>}
          {profile.posts.map((post) => (
            <article key={post.id} className="rounded-lg border border-slate-200 p-3">
              <p className="wrap-anywhere whitespace-pre-wrap">{post.caption}</p>
              <a className="post-open" href={'#post/' + post.id}>Open post</a>
              {(post.hasPhoto || post.hasVideo) && <PostImage postId={post.id} token={token} author={profile.name} video={post.hasVideo} />}
            </article>
          ))}
        </>
      )}
    </section>
  )
}

export function FollowButton({ personId, token, initiallyFollowing, initiallyPending = false, onFollowChange, followLabel = 'Follow' }) {
  const [pending, setPending] = useState(initiallyPending)
  const [following, setFollowing] = useState(initiallyFollowing)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function toggleFollow() {
    if (saving) return

    setSaving(true)
    setError('')

    try {
      const response = await fetch('/api/people/' + personId + '/follow', {
        method: following || pending ? 'DELETE' : 'PUT',
        headers: { Authorization: 'Bearer ' + token },
      })
      const data = await response.json()

      if (!response.ok) {
        setError(data.message || 'Could not update this follow.')
        return
      }

      setFollowing(data.following)
      setPending(Boolean(data.pending))
      onFollowChange()
    } catch {
      setError('Could not update this follow. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={toggleFollow}
        disabled={saving}
        className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
      >
        {saving ? 'Saving…' : following ? 'Unfollow' : pending ? 'Cancel request' : followLabel}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

export default function PeopleDirectory({ token, onFollowChange, onMessage, initialQuery, initialPerson }) {
  const [person, setPerson] = useState(initialPerson ?? null)

  return (
    <section className="space-y-4" aria-label="Find people">
      <PeopleSearch token={token} onSelect={setPerson} initialQuery={initialQuery} />
      {person && (
        <PersonProfile
          key={person.id}
          personId={person.id}
          token={token}
          onClose={() => setPerson(null)}
          onFollowChange={onFollowChange}
          onMessage={onMessage}
        />
      )}
    </section>
  )
}
