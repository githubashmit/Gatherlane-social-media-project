import { useEffect, useRef, useState } from 'react'
import { AccountAvatar } from './PostImage.jsx'

export default function StoriesRail({ session, refresh, posting, onCreate, onViewAll }) {
  const [stories, setStories] = useState(null)
  const [error, setError] = useState(false)
  const rail = useRef(null)
  const { token, user } = session

  useEffect(() => {
    const controller = new AbortController()

    async function loadStories() {
      try {
        const response = await fetch('/api/posts?feed=stories', {
          headers: { Authorization: 'Bearer ' + token },
          signal: controller.signal,
        })
        if (!response.ok) throw new Error('Could not load statuses.')
        const data = await response.json()
        if (controller.signal.aborted) return
        setStories(data)
        setError(false)
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    }

    loadStories()
    return () => controller.abort()
  }, [token, refresh])

  function scroll(direction) {
    rail.current?.scrollBy({ left: direction * rail.current.clientWidth * 0.75 })
  }

  return (
    <section className="story-section" aria-labelledby="story-heading">
      <div className="story-heading">
        <h2 id="story-heading">Status</h2>
        <div className="story-controls">
          {stories?.length > 0 && (
            <>
              <button type="button" className="subtle-button story-arrow" aria-label="Previous statuses"
                onClick={() => scroll(-1)}>&larr;</button>
              <button type="button" className="subtle-button story-arrow" aria-label="Next statuses"
                onClick={() => scroll(1)}>&rarr;</button>
            </>
          )}
          <button type="button" className="subtle-button" onClick={onViewAll}>View all</button>
        </div>
      </div>
      <div ref={rail} className="story-rail">
        <button type="button" className="story-tile story-create" disabled={posting} onClick={onCreate}>
          <span className="story-plus" aria-hidden="true">+</span>
          <span>Create status</span>
        </button>
        {!error && stories?.map((story) => (
          <a key={story.id} href={'#post/' + story.id} className="story-tile"
            aria-label={'View status by ' + story.author}>
            <span className="story-ring">
              <AccountAvatar id={story.authorId} name={story.author.replace(/^@/, '')} token={token} />
            </span>
            <span className="story-author">{story.authorId === user.id ? 'You' : story.author}</span>
          </a>
        ))}
        {(error || !stories?.length) && (
          <p className="story-status" role="status">
            {error ? 'Could not load statuses.' : stories ? 'No active statuses yet.' : 'Loading statuses...'}
          </p>
        )}
      </div>
    </section>
  )
}
