import { openPrivateAi } from '../aiLauncher.js'
import { useState } from 'react'
import MentionText from './MentionText.jsx'
import PostComments from './PostComments.jsx'
import PostImage, { AccountAvatar } from './PostImage.jsx'
import NavigationIcon from './NavigationIcon.jsx'

export default function PostCard({ post, focusComment, token, viewerId, disabled, onLike, onSave, onDelete, onEdit, onShare, onCommentCount }) {
  const [draft, setDraft] = useState(null)
  const [editing, setEditing] = useState(false)
  const [commentsOpen, setCommentsOpen] = useState(Boolean(focusComment))
  const [commentsLoaded, setCommentsLoaded] = useState(Boolean(focusComment))
  const {
    id, author, authorId, verified, caption, category, createdAt, visibility, expiresAt,
    hasPhoto, hasVideo, feeling, liked, likeCount, commentCount, saved,
  } = post

  function toggleComments() {
    setCommentsOpen(!commentsOpen)
    setCommentsLoaded(true)
  }

  async function saveEdit(event) {
    event.preventDefault()
    if (editing) return
    setEditing(true)
    if (await onEdit(id, draft)) setDraft(null)
    setEditing(false)
  }

  return (
    <article className="dashboard-card post-card">
      <header className="post-header">
        <AccountAvatar id={authorId} name={author} token={token} />
        <div className="post-author">
          <h3>{author} {verified && <span className="verified-check" title="Email verified" aria-label="Email verified">✓</span>}</h3>
          <div className="post-meta">
            {createdAt && <time dateTime={createdAt}>{new Date(createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>}
            <span>{visibility === 'private' ? 'Only me' : 'Gatherlane members'}</span>
          </div>
        </div>
        <details className="post-menu">
          <summary aria-label="Post options"><NavigationIcon name="more" /></summary>
          <div>
            {caption && <button type="button" onClick={(event) => {
              event.currentTarget.closest('details').open = false
              openPrivateAi(caption)
            }}>Ask AI about this post</button>}
            <button type="button" onClick={(event) => {
              event.currentTarget.closest('details').open = false
              onShare(post)
            }}>Copy post link</button>
            {category !== 'story' && <button type="button" disabled={disabled} onClick={(event) => {
              event.currentTarget.closest('details').open = false
              onSave(post)
            }}>{saved ? 'Unsave post' : 'Save post'}</button>}
            {authorId === viewerId && onEdit && <button type="button" disabled={disabled || editing} onClick={(event) => {
              event.currentTarget.closest('details').open = false
              setDraft({ caption: caption ?? '', visibility: visibility ?? 'community' })
            }}>Edit post</button>}
            {authorId === viewerId && <button type="button" disabled={disabled} onClick={(event) => {
              event.currentTarget.closest('details').open = false
              onDelete(id)
            }}>Delete post</button>}
          </div>
        </details>
      </header>

      {(category !== 'update' || feeling) && (
        <div className="post-tags">
          {category === 'story' && <span>Status</span>}
          {category === 'opportunity' && <span>Opportunity</span>}
          {feeling && <span>{feeling}</span>}
          {expiresAt && <time dateTime={expiresAt}>Expires {new Date(expiresAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}</time>}
        </div>
      )}
      {draft ? <form className="post-edit" onSubmit={saveEdit}>
        <label>Caption
          <textarea aria-label="Edit post caption" value={draft.caption} maxLength={10000} disabled={editing}
            onChange={(event) => setDraft({ ...draft, caption: event.target.value })} />
        </label>
        <label>Visibility
          <select aria-label="Edit post visibility" value={draft.visibility} disabled={editing}
            onChange={(event) => setDraft({ ...draft, visibility: event.target.value })}>
            <option value="community">Gatherlane members</option>
            <option value="private">Only me</option>
          </select>
        </label>
        <div className="profile-actions">
          <button type="submit" className="primary-button" disabled={editing}>{editing ? 'Saving…' : 'Save changes'}</button>
          <button type="button" className="subtle-button" disabled={editing} onClick={() => setDraft(null)}>Cancel</button>
        </div>
      </form> : caption && <p className="post-caption"><MentionText text={caption} /></p>}
      {(hasPhoto || hasVideo) && <PostImage postId={id} author={author} token={token} video={hasVideo} />}

      <div className="post-actions">
        <a className="post-open" href={'#post/' + id} aria-label="Open post">Open</a>
        <button type="button" className="post-like" aria-pressed={liked} disabled={disabled} onClick={() => onLike(post)} aria-label={liked ? 'Unlike post' : 'Like post'}>
          <NavigationIcon name="heart" /> <span>{likeCount ?? 0}</span>
        </button>
        <button type="button" onClick={toggleComments} aria-expanded={commentsOpen} aria-label="Comments">
          <NavigationIcon name="comment" /> <span>{commentCount ?? 0}</span>
        </button>
        <button type="button" onClick={() => onShare(post)} aria-label="Share post">
          <NavigationIcon name="share" /> <span>Share</span>
        </button>
        {category !== 'story' && (
          <button type="button" aria-label={saved ? 'Unsave post' : 'Save post'} aria-pressed={saved} disabled={disabled} onClick={() => onSave(post)}>
            <NavigationIcon name="saved" />
          </button>
        )}
      </div>

      {commentsLoaded && (
        <div hidden={!commentsOpen}>
          <PostComments focusComment={focusComment} key={token} postId={id} token={token} viewerId={viewerId}
            onCountChange={(change) => onCommentCount(id, change)} />
        </div>
      )}
    </article>
  )
}
