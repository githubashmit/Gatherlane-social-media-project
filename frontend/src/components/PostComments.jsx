import { useEffect, useRef, useState } from 'react'

import MentionText from './MentionText.jsx'

export default function PostComments({ postId, token, viewerId, onCountChange, focusComment }) {
  const [reply, setReply] = useState(null)
  const textField = useRef(null)
  const highlighted = useRef(null)
  const [comments, setComments] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [deletingId, setDeletingId] = useState(null)
  const [deleteError, setDeleteError] = useState('')

  const updatingComments = submitting || deletingId !== null
  const activeText = editing ? editing.text : text

  const url = '/api/posts/' + postId + '/comments'

  useEffect(() => {
    const controller = new AbortController()

    async function loadComments() {
      try {
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token },
        })
        const data = await response.json()

        if (!response.ok) {
          throw new Error(data.message || 'Could not load comments.')
        }

        if (!controller.signal.aborted) setComments(data)
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(error.message || 'Could not load comments.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadComments()
    return () => controller.abort()
  }, [url, token, reloadCount])

  useEffect(() => {
    if (focusComment && !loading) highlighted.current?.scrollIntoView({ block: 'center' })
  }, [focusComment, loading])

  function retryLoad() {
    setLoadError('')
    setLoading(true)
    setReloadCount((count) => count + 1)
  }

  function editComment(comment) {
    setSubmitError('')
    setEditing({ id: comment.id, text: comment.text })
  }

  function cancelEdit() {
    setSubmitError('')
    setEditing(null)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!token || updatingComments || !activeText.trim()) return

    setSubmitting(true)
    setSubmitError('')

    try {
      const response = await fetch(editing ? url + '/' + editing.id : url, {
        method: editing ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ text: activeText, replyTo: !editing ? reply?.id : undefined }),
      })
      const data = await response.json()

      if (!response.ok) {
        setSubmitError(data.message || 'Could not save the comment.')
        return
      }

      if (editing) {
        setComments((current) => current.map((comment) =>
          comment.id === data.id ? { ...comment, ...data } : comment
        ))
        setEditing(null)
      } else {
        setComments((current) => [...current, data])
        onCountChange?.(1)
        setText('')
        setReply(null)
      }
    } catch {
      setSubmitError('Could not save the comment. Try again.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(commentId) {
    if (!token || updatingComments) return
    if (!window.confirm('Delete this comment?')) return

    setDeletingId(commentId)
    setDeleteError('')

    try {
      const response = await fetch(url + '/' + commentId, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + token },
      })

      if (!response.ok) {
        const data = await response.json()
        setDeleteError(data.message || 'Could not delete the comment.')
        return
      }

      setComments((current) => current.filter((comment) => comment.id !== commentId))
      onCountChange?.(-1)
      if (editing?.id === commentId) cancelEdit()
    } catch {
      setDeleteError('Could not delete the comment. Try again.')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <section aria-label="Post comments" className="mt-4 space-y-3 border-t border-slate-200 pt-3">
      {loading && <p role="status">Loading comments…</p>}
      {loadError && (
        <div>
          <p role="alert">{loadError}</p>
          <button type="button" onClick={retryLoad} className="text-sm text-blue-700 underline">
            Try again
          </button>
        </div>
      )}
      {deleteError && <p role="alert">{deleteError}</p>}
      {!loading && !loadError && comments.length === 0 && <p>No comments yet.</p>}

      <ul className="space-y-2">
        {comments.map((comment) => (
          <li key={comment.id} ref={comment.id === focusComment ? highlighted : undefined}
            className={'wrap-anywhere rounded-lg bg-white p-3' + (comment.id === focusComment ? ' notification-comment' : '')}>
            {comment.replyTo && <p className="text-xs text-slate-600">
              Reply to {comments.find((item) => item.id === comment.replyTo)?.author ?? 'a deleted comment'}
            </p>}
            <p className="font-semibold">{comment.author}</p>
            <p className="whitespace-pre-wrap"><MentionText text={comment.text} /></p>
            {comment.editedAt && <p className="text-xs text-slate-600">Edited</p>}
            {viewerId && <button type="button" className="subtle-button mt-2" disabled={updatingComments}
              onClick={() => { cancelEdit(); setReply(comment); textField.current?.focus() }}>Reply</button>}
            {viewerId && comment.authorId === viewerId && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => editComment(comment)}
                  disabled={updatingComments || editing?.id === comment.id}
                  className="rounded border border-slate-300 px-2 py-1 text-sm disabled:opacity-50"
                >
                  Edit comment
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(comment.id)}
                  disabled={updatingComments}
                  className="rounded border border-red-300 px-2 py-1 text-sm text-red-700 disabled:opacity-50"
                >
                  {deletingId === comment.id ? 'Deleting…' : 'Delete comment'}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {token ? (
        <form onSubmit={handleSubmit} className="space-y-2">
          {reply && !editing && <div className="flex flex-wrap items-center gap-2 text-sm">
            Replying to {reply.author}
            <button type="button" className="subtle-button" onClick={() => setReply(null)}>Cancel reply</button>
          </div>}
          {editing && (
            <button type="button" onClick={cancelEdit} disabled={updatingComments} className="text-sm underline">
              Cancel edit
            </button>
          )}
          <label className="block text-sm font-medium">
            {editing ? 'Edit your comment' : 'Add a comment'}
            <textarea ref={textField}
              required
              maxLength={500}
              rows={2}
              value={activeText}
              onChange={(event) => {
                const value = event.target.value
                if (editing) setEditing({ ...editing, text: value })
                else setText(value)
              }}
              disabled={submitting}
              className="mt-1 block w-full rounded border border-slate-300 bg-white p-2"
            />
          </label>

          {submitError && <p role="alert">{submitError}</p>}

          <button
            type="submit"
            disabled={loading || Boolean(loadError) || updatingComments || !activeText.trim()}
            className="rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
          >
            {submitting ? 'Saving…' : editing ? 'Save edit' : 'Post comment'}
          </button>
        </form>
      ) : (
        <p className="text-sm text-slate-600">Log in to leave a comment.</p>
      )}
    </section>
  )
}
