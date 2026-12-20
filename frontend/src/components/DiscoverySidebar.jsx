import { useEffect, useState } from 'react'
import { FollowButton } from './PeopleDirectory.jsx'
import { AccountAvatar } from './PostImage.jsx'

export default function DiscoverySidebar({ token, followVersion, onTopic, onPost, onPerson, onFollowChange, className = '' }) {
  const [discovery, setDiscovery] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function loadDiscovery() {
      try {
        const response = await fetch('/api/discover', {
          headers: { Authorization: 'Bearer ' + token },
          signal: controller.signal,
        })
        const data = await response.json()
        if (controller.signal.aborted) return
        if (!response.ok) throw new Error(data.message || 'Could not load discovery.')
        setError('')
        setDiscovery(data)
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message || 'Could not load discovery.')
      }
    }

    loadDiscovery()
    return () => controller.abort()
  }, [token, revision, followVersion])

  if (error) return (
    <aside className={'dashboard-discovery ' + className} aria-label="Discover">
      <div className="dashboard-card discovery-card">
        <p role="alert">{error}</p>
        <button type="button" className="subtle-button" onClick={() => setRevision((value) => value + 1)}>Try again</button>
      </div>
    </aside>
  )
  if (!discovery) return (
    <aside className={'dashboard-discovery ' + className} aria-label="Discover">
      <div className="dashboard-card feed-skeleton" role="status" aria-label="Loading discovery">
        <span /><span /><span />
      </div>
    </aside>
  )

  return (
    <aside className={'dashboard-discovery ' + className} aria-label="Discover">
      <section className="dashboard-card discovery-card trending-card">
        <h2>Trending hashtags</h2>
        <p className="discovery-detail">Public posts this week</p>
        {discovery.topics.length ? (
          <ol className="discovery-list">
            {discovery.topics.map((item) => (
              <li key={item.tag}>
                <button type="button" onClick={() => onTopic(item.tag)}>
                  <strong>{item.tag}</strong><span>{item.count} {item.count === 1 ? 'post' : 'posts'}</span>
                </button>
              </li>
            ))}
          </ol>
        ) : <p className="discovery-detail">No trending hashtags yet.</p>}
      </section>

      <section className="dashboard-card discovery-card">
        <h2>People you may know</h2>
        {discovery.suggested.length ? (
          <ul className="suggestions-list">
            {discovery.suggested.map((person) => (
              <li key={person.id}>
                <button type="button" className="suggestion-person" onClick={() => onPerson(person)}>
                  <AccountAvatar id={person.id} name={person.username} token={token} />
                  <span><strong>@{person.username}</strong>{person.headline && <small>{person.headline}</small>}</span>
                </button>
                <FollowButton personId={person.id} token={token} initiallyFollowing={false}
                  onFollowChange={onFollowChange} />
              </li>
            ))}
          </ul>
        ) : <p className="discovery-detail">No new suggestions right now.</p>}
      </section>

      <section className="dashboard-card discovery-card">
        <h2>Popular posts</h2>
        {discovery.popular.length ? (
          <ul className="discovery-list">
            {discovery.popular.map((post) => (
              <li key={post.id}>
                <button type="button" onClick={() => onPost(post.id)}>
                  <strong>{post.caption || 'Media post'}</strong><span>{post.likes} {post.likes === 1 ? 'like' : 'likes'}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="discovery-detail">Popular posts will appear as people like them.</p>}
      </section>
      <section className="dashboard-card discovery-card">
        <h2>Discover communities</h2>
        <p className="discovery-detail">Topics with several contributors</p>
        {(discovery.communities ?? []).length ? (
          <ul className="discovery-list">
            {discovery.communities.map((item) => (
              <li key={item.tag}>
                <button type="button" onClick={() => onTopic(item.tag)}>
                  <strong>{item.tag}</strong><span>{item.contributors} contributors</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="discovery-detail">Shared topics will appear here as people post.</p>}
      </section>
      <section className="dashboard-card discovery-card discovery-community">
        <h2>Find your people</h2>
        <p className="discovery-detail">Search for people and topics to shape your Following feed.</p>
        <a href="#explore">Explore Gatherlane <span aria-hidden="true">&rarr;</span></a>
      </section>
    </aside>
  )
}
