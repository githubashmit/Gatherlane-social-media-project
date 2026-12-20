import { useEffect, useRef, useState } from 'react'
import CreatePost from './CreatePost.jsx'
import StoriesRail from './StoriesRail.jsx'
import PostCard from './PostCard.jsx'

const categories = [
  ['all', 'Latest'],
  ['stories', 'Status'],
  ['opportunities', 'Opportunities'],
]

export default function FeedPage({ session, followVersion, onSessionExpired, view = 'feed', query = '', postId, commentId, active = true, grid = false, onPostChange }) {
  const [storyRequest, setStoryRequest] = useState(0)
  const [postType, setPostType] = useState('update')
  const [category, setCategory] = useState('all')
  const [posts, setPosts] = useState([])
  const [cursor, setCursor] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [posting, setPosting] = useState(false)
  const [pending, setPending] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [toast, setToast] = useState(null)
  const moreRequest = useRef(null)

  const token = session.token
  const isSingle = view === 'post'
  const feed = view === 'feed' ? category : view === 'explore' ? 'all' : view
  const params = new URLSearchParams({ feed })
  if (view === 'explore' && query) params.set('q', query)
  const endpoint = isSingle ? '/api/posts/' + postId : '/api/posts?' + params
  const followRefresh = view === 'following' ? followVersion : 0

  useEffect(() => {
    const controller = new AbortController()
    moreRequest.current?.abort()

    async function load() {
      setLoading(true)
      setLoadingMore(false)
      setError('')
      setCursor('')
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token },
        })
        const data = await response.json()

        if (controller.signal.aborted) return
        if (response.status === 401) return onSessionExpired()
        if (!response.ok) throw new Error(data.message || 'Could not load posts.')

        setPosts(isSingle ? [data] : data)
        setCursor(response.headers.get('X-Next-Cursor') ?? '')
      } catch (error) {
        if (!controller.signal.aborted) {
          setPosts([])
          setError(error.message || 'Could not load posts.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    load()
    return () => {
      controller.abort()
      moreRequest.current?.abort()
    }
  }, [endpoint, token, isSingle, refresh, followRefresh, onSessionExpired])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4500)
    return () => clearTimeout(timer)
  }, [toast])

  function notify(message, error = false) {
    setToast({ message, error })
  }

  async function loadMore() {
    if (!cursor || loadingMore) return
    const controller = new AbortController()
    moreRequest.current = controller
    setLoadingMore(true)

    try {
      const response = await fetch(endpoint + '&before=' + encodeURIComponent(cursor), {
        signal: controller.signal,
        headers: { Authorization: 'Bearer ' + token },
      })
      const data = await response.json()
      if (controller.signal.aborted) return
      if (response.status === 401) return onSessionExpired()
      if (!response.ok) throw new Error(data.message || 'Could not load more posts.')

      setPosts((current) => [...current, ...data.filter((post) => !current.some((item) => item.id === post.id))])
      setCursor(response.headers.get('X-Next-Cursor') ?? '')
    } catch (error) {
      if (!controller.signal.aborted) notify(error.message || 'Could not load more posts.', true)
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false)
    }
  }

  async function publish({ attachment, ...details }) {
    if (posting) return false
    setPosting(true)

    try {
      const headers = { Authorization: 'Bearer ' + token }
      let body
      if (attachment) {
        body = new FormData()
        Object.entries(details).forEach(([key, value]) => body.append(key, value))
        body.append('photo', attachment)
      } else {
        headers['Content-Type'] = 'application/json'
        body = JSON.stringify(details)
      }

      const response = await fetch('/api/posts', { method: 'POST', headers, body })
      const data = await response.json()
      if (response.status === 401) {
        onSessionExpired()
        return false
      }
      if (!response.ok) throw new Error(data.message || 'Could not publish the post.')

      setCategory(details.category === 'story' ? 'stories' : 'all')
      setRefresh((value) => value + 1)
      notify(details.category === 'story' ? 'Status published.' : 'Post published.')
      return true
    } catch (error) {
      notify(error.message || 'Could not publish the post.', true)
      return false
    } finally {
      setPosting(false)
    }
  }

  async function changePost(post, action) {
    if (pending) return
    const id = typeof post === 'string' ? post : post.id
    if (action === 'delete' && !window.confirm('Delete this post?')) return

    setPending(id)
    const active = action === 'like' ? post.liked : post.saved
    try {
      const path = '/api/posts/' + id + (action === 'delete' ? '' : '/' + action)
      const response = await fetch(path, {
        method: action === 'delete' || active ? 'DELETE' : 'PUT',
        headers: { Authorization: 'Bearer ' + token },
      })
      const data = response.status === 204 ? {} : await response.json()

      if (response.status === 401) return onSessionExpired()
      if (!response.ok) throw new Error(data.message || 'Could not update the post.')

      if (action === 'delete' || (action === 'save' && !data.saved && feed === 'saved') ||
          (action === 'like' && !data.liked && feed === 'liked')) {
        setPosts((current) => current.filter((item) => item.id !== id))
      } else {
        setPosts((current) => current.map((item) => item.id === id ? { ...item, ...data } : item))
      }

      if (action === 'like' && post.authorId === session.user.id) onPostChange?.()
      if (action === 'save') notify(data.saved ? 'Post saved.' : 'Post removed from Saved.')
      if (action === 'delete') {
        onPostChange?.()
        if (feed === 'stories') setRefresh((value) => value + 1)
        notify('Post deleted.')
      }
    } catch (error) {
      notify(error.message || 'Could not update the post.', true)
    } finally {
      setPending(null)
    }
  }

  async function editPost(id, patch) {
    try {
      const response = await fetch('/api/posts/' + id, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (response.status === 401) {
        onSessionExpired()
        return false
      }
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Could not edit the post.')
      setPosts((current) => current.map((post) => post.id === id ? { ...post, ...data } : post))
      notify('Post updated.')
      return true
    } catch (error) {
      notify(error.message, true)
      return false
    }
  }

  async function share(post) {
    const url = new URL(window.location.href)
    url.hash = 'post/' + post.id
    try {
      await navigator.clipboard.writeText(url.href)
      notify(post.visibility === 'private' ? 'Link copied. This post is visible only to you.' : 'Post link copied.')
    } catch {
      notify('Copy this post link: ' + url.href)
    }
  }

  function updateComments(id, difference) {
    setPosts((current) => current.map((item) => item.id === id
      ? { ...item, commentCount: Math.max(0, (item.commentCount ?? 0) + difference) }
      : item))
  }

  const empty = {
    all: query ? 'No posts match your search.' : 'No posts yet.',
    following: 'Follow people to see their posts here.',
    mine: 'You have not published any posts yet.',
    media: 'Your photo and video posts will appear here.',
    liked: 'Posts you like will appear here.',
    saved: 'Save a post to find it here later.',
    stories: 'No active statuses.',
    opportunities: 'No opportunities posted yet.',
    post: 'This post is no longer available.',
  }

  return (
    <div className={grid ? "feed-stack profile-post-grid" : "feed-stack"}>
      {view === 'feed' && (
        <>
          <CreatePost session={session} onPost={publish} posting={posting} disabled={posting}
            category={postType} onCategoryChange={setPostType} storyRequest={storyRequest} />
          {active && <StoriesRail session={session} refresh={refresh} posting={posting}
            onCreate={() => {
              setPostType('story')
              setStoryRequest((value) => value + 1)
            }}
            onViewAll={() => setCategory('stories')} />}
          <div className="feed-tabs" role="group" aria-label="Feed filter">
            {categories.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={category === id}
                disabled={Boolean(pending)} onClick={() => setCategory(id)}>{label}</button>
            ))}
          </div>
        </>
      )}

      {loading ? (
        <div className="dashboard-card feed-skeleton" role="status" aria-label="Loading posts">
          <span /><span /><span /><span />
        </div>
      ) : error ? (
        <div className="dashboard-card feed-empty" role="alert">
          <p>{error}</p>
          <button type="button" className="subtle-button" onClick={() => setRefresh((value) => value + 1)}>Try again</button>
        </div>
      ) : posts.length === 0 ? (
        <div className="dashboard-card feed-empty"><p>{empty[isSingle ? 'post' : feed]}</p></div>
      ) : posts.map((post) => (
        <PostCard key={post.id + (isSingle ? commentId || '' : '')} focusComment={isSingle ? commentId : ''} post={post} token={token} viewerId={session.user.id}
          disabled={Boolean(pending)}
          onLike={(item) => changePost(item, 'like')}
          onSave={(item) => changePost(item, 'save')}
          onDelete={(id) => changePost(id, 'delete')}
          onEdit={editPost} onShare={share} onCommentCount={updateComments}
        />
      ))}
      {!loading && !error && cursor && (
        <button type="button" className="subtle-button load-more" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : 'Load more posts'}
        </button>
      )}
      {toast && <p className="dashboard-toast" role={toast.error ? 'alert' : 'status'}>{toast.message}</p>}
    </div>
  )
}

