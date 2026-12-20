import { openPrivateAi } from '../aiLauncher.js'
import { Fragment, useEffect, useRef, useState } from 'react'
import VoiceNoteButton from './VoiceNoteButton.jsx'
import GroupPanel from './GroupPanel.jsx'
import MentionText from './MentionText.jsx'
import ProtectedImage from './ProtectedImage.jsx'
import { AccountAvatar } from './PostImage.jsx'
import NavigationIcon from './NavigationIcon.jsx'

const reactions = ['❤️', '👍', '😂', '😮', '😢', '🎉']
const emojiOptions = ['😀', '😂', '❤️', '👍', '🎉', '🙌', '😊', '👋', '🔥', '✨', '😢', '😮']
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const uploadTypes = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'audio/webm', 'audio/ogg', 'application/pdf']

async function request(path, token, options = {}) {
  const { body, headers, ...rest } = options
  const json = body && !(body instanceof FormData)
  const response = await fetch(path, {
    ...rest,
    headers: { Authorization: 'Bearer ' + token, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(body) : body,
  })
  if (response.status === 204) return null
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    const error = new Error(data?.message || 'Could not connect to messaging. Try again.')
    error.status = response.status
    throw error
  }
  return data
}

function preview(message) {
  if (message.unavailable) return 'Message deleted'
  if (message.text) return message.text
  if (message.mediaType?.startsWith('audio/')) return 'Voice note'
  if (message.mediaType === 'application/pdf') return 'PDF'
  return message.mediaType?.startsWith('video/') ? 'Video' : 'Photo'
}

function ChatAvatar({ person, token, presence = true }) {
  return (
    <div className="chat-avatar">
      {person.group ? <span className="account-avatar">
        {person.name[0]?.toUpperCase()}
        {person.hasAvatar && <ProtectedImage path={'/api/groups/' + person.id.replace(/^group\//, '') + '/avatar?v=' + encodeURIComponent(person.avatarVersion || '')}
          token={token} alt="" optional className="account-avatar-image" />}
      </span> : <AccountAvatar id={person.id} name={person.name} token={token} />}
      {presence && person.online && <span className="chat-online-dot" role="img" aria-label="Online" />}
    </div>
  )
}

function ChatBubble({ message, mine, token, endpoint, onReply, onReact, onDelete, onAction, pending, groupRole, focused }) {
  const video = message.mediaType.startsWith('video/')
  const audio = message.mediaType.startsWith('audio/')
  const document = message.mediaType === 'application/pdf'
  return (
    <li id={'chat-message-' + message.id}
      className={'chat-message' + (mine ? ' chat-message-mine' : '') + (focused ? ' chat-message-focus' : '')}>
      {message.senderName && !mine && <small className="chat-sender">{message.senderName}{message.assistant ? ' · AI' : ''}</small>}
      <div className="chat-bubble">
        {message.reply && <blockquote>{preview(message.reply)}</blockquote>}
        {message.mediaType && <ProtectedImage path={endpoint + '/' + message.id + '/media'} token={token}
          alt={document ? (message.mediaName || 'Gatherlane-document.pdf') : audio ? 'Voice note' : video ? 'Video attachment' : 'Photo attachment'}
          className="chat-media" video={video} audio={audio} download={document} lazy />}
        {message.assistant ? <p>{message.text}</p> : message.text && <p><MentionText text={message.text} references={message.mentionNames} /></p>}
        <div className="chat-message-meta">
          <time dateTime={message.createdAt}>{timeFormat.format(new Date(message.createdAt))}</time>
          {message.editedAt && <span>Edited</span>}
          {message.forwarded && <span>Forwarded</span>}
          {message.pinned && <span>Pinned</span>}
          {mine && <span>{groupRole ? message.readBy ? 'Read by ' + message.readBy : 'Sent' :
            message.readAt ? 'Read' : message.deliveredAt ? 'Delivered' : 'Sent'}</span>}
        </div>
      </div>
      <div className="chat-message-actions">
        {message.reactions.map(({ emoji, count }) => (
          <button key={emoji} type="button" aria-pressed={emoji === message.reaction}
            aria-label={emoji + ' ' + count + ' reactions'} disabled={pending}
            onClick={() => onReact(message, emoji)}>{emoji} {count}</button>
        ))}
        <details className="chat-popover">
          <summary aria-label="Message options"><NavigationIcon name="more" /></summary>
          <div className="chat-action-menu">
            <button type="button" onClick={(event) => {
              event.currentTarget.closest('details').open = false
              onReply(message)
            }}>Reply</button>
            {message.text && <button type="button" onClick={(event) => {
              event.currentTarget.closest('details').open = false
              openPrivateAi(message.text)
            }}>Ask AI privately</button>}
            <>{mine && <button type="button" onClick={() => onAction('edit')}>Edit message</button>}
              <button type="button" onClick={() => onAction('save', !message.saved)}>{message.saved ? 'Unsave' : 'Save message'}</button>
              {groupRole && groupRole !== 'member' && <button type="button" onClick={() => onAction('pin', !message.pinned)}>{message.pinned ? 'Unpin' : 'Pin message'}</button>}
              <button type="button" onClick={() => onAction('forward')}>Forward</button>
              <button type="button" onClick={() => onAction('hide')}>Delete for me</button>
            </>
            {mine && <button type="button" disabled={pending} onClick={(event) => {
              event.currentTarget.closest('details').open = false
              onDelete(message)
            }}>Delete message</button>}
            <div className="chat-emoji-grid" aria-label="React to message">
              {reactions.map((emoji) => <button key={emoji} type="button" aria-pressed={message.reaction === emoji}
                disabled={pending} onClick={(event) => {
                  event.currentTarget.closest('details').open = false
                  onReact(message, emoji)
                }}>{emoji}</button>)}
            </div>
          </div>
        </details>
      </div>
    </li>
  )
}

function ForwardDialog({ token, message, sourceGroup, onClose, onForward }) {
  const dialog = useRef(null)
  const [targets, setTargets] = useState(null)
  const [target, setTarget] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    dialog.current?.showModal()
    const controller = new AbortController()
    const options = { signal: controller.signal }
    Promise.all([request('/api/messages', token, options), request('/api/groups', token, options)])
      .then(([people, groups]) => { if (!controller.signal.aborted) setTargets([...people, ...groups]) })
      .catch((error) => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [token])

  async function forwardMessage() {
    if (!target || busy) return
    const path = target.startsWith('group/') ? '/api/groups/' + target.slice(6) : '/api/messages/' + target
    setBusy(true)
    setError('')
    try {
      await request(path, token, { method: 'POST', body: { forwardFrom: { id: message.id, groupId: sourceGroup || undefined } } })
      onForward()
      dialog.current?.close()
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} className="dashboard-card profile-dialog" aria-label="Forward message" onClose={onClose}>
    <div className="profile-actions"><h2>Forward message</h2>
      <button type="button" className="subtle-button" onClick={() => dialog.current.close()}>Close</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!targets && !error && <p role="status">Loading conversations…</p>}
    {targets?.length === 0 && <p>Start a conversation before forwarding messages.</p>}
    {targets?.length > 0 && <div className="chat-group-fields">
      <label>Send to <select value={target} onChange={(event) => setTarget(event.target.value)}>
        <option value="">Choose a conversation</option>
        {targets.map((item) => <option key={item.id} value={item.id}>{item.name}{item.group ? ' (group)' : ''}</option>)}
      </select></label>
      <button type="button" className="primary-button" disabled={!target || busy} onClick={forwardMessage}>Forward</button>
    </div>}
  </dialog>
}

function ChatThread({ session, peerId, version, onBack, onChange, onDiscovery, discoveryOpen }) {
  const { token, user } = session
  const [conversation, focus] = peerId.split('/at/')
  const group = conversation.startsWith('group/')
  const endpoint = group ? '/api/groups/' + conversation.slice(6) : '/api/messages/' + conversation
  const [details, setDetails] = useState(false)
  const [forward, setForward] = useState(null)
  const [typing, setTyping] = useState('')
  const lastTyping = useRef(0)
  const [search, setSearch] = useState('')
  const [view, setView] = useState('')
  const [editing, setEditing] = useState(null)
  const [aiRetry, setAiRetry] = useState(null)
  const [shareReplyWithAi, setShareReplyWithAi] = useState(false)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [caret, setCaret] = useState(0)
  const sendId = useRef('')
  const focusOnce = useRef(false)
  const query = new URLSearchParams({
    ...(search.trim() ? { q: search.trim() } : {}), ...(view ? { view } : {}),
    ...(focus ? { focus } : {}),
  }).toString()
  const [thread, setThread] = useState(null)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [sending, setSending] = useState(false)
  const [pending, setPending] = useState('')
  const [draft, setDraft] = useState('')
  const [attachment, setAttachment] = useState(null)
  const [reply, setReply] = useState(null)
  const [olderLoading, setOlderLoading] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [visible, setVisible] = useState(() => !document.hidden)
  const history = useRef(null)
  const composer = useRef(null)
  const upload = useRef(null)
  const beforeRead = useRef('')
  const loadedLimit = useRef(40)
  const scroll = useRef(null)

  useEffect(() => {
    let timeout
    function notice(event) {
      if (event.detail.conversation !== conversation) return
      setTyping(event.detail.userId)
      clearTimeout(timeout)
      timeout = setTimeout(() => setTyping(''), 2300)
    }
    window.addEventListener('gatherlane:typing-received', notice)
    return () => { clearTimeout(timeout); window.removeEventListener('gatherlane:typing-received', notice) }
  }, [conversation])

  function sendTyping() {
    if (Date.now() - lastTyping.current < 1200) return
    lastTyping.current = Date.now()
    window.dispatchEvent(new CustomEvent('gatherlane:typing-send', { detail: { id: group ? conversation.slice(6) : conversation, group } }))
  }

  useEffect(() => {
    function checkVisibility() { setVisible(!document.hidden) }
    document.addEventListener('visibilitychange', checkVisibility)
    return () => document.removeEventListener('visibilitychange', checkVisibility)
  }, [])

  useEffect(() => {
    return () => { if (attachment) URL.revokeObjectURL(attachment.url) }
  }, [attachment])

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const result = await request(endpoint + '?limit=' + loadedLimit.current + '&' + query, token, { signal: controller.signal })
        if (controller.signal.aborted) return
        const pane = history.current
        if (!pane || pane.scrollHeight - pane.scrollTop - pane.clientHeight < 100) scroll.current = 'bottom'
        setThread((current) => {
          if (group || search || view || !current?.messages.length || !result.before) return result
          const earlier = current.messages.filter((message) => message.id < result.messages[0].id)
          return { ...result, messages: [...earlier, ...result.messages], before: earlier.length ? current.before : result.before }
        })
        setError('')
      } catch (error) {
        if (controller.signal.aborted) return
        if (group && error.status === 404) {
          setThread(null)
          setDetails(false)
        }
        setError(error.message)
      }
    }
    load()
    return () => controller.abort()
  }, [endpoint, token, version, refresh, query, group, search, view])

  useEffect(() => {
    const pane = history.current
    if (!pane) return
    const target = focus && !focusOnce.current && document.getElementById('chat-message-' + focus)
    if (target) {
      focusOnce.current = true
      target.scrollIntoView({ block: 'center' })
    } else if (scroll.current === 'bottom') pane.scrollTop = pane.scrollHeight
    else if (scroll.current) pane.scrollTop = scroll.current.top + pane.scrollHeight - scroll.current.height
    scroll.current = null
  }, [thread, focus])

  const unread = thread?.messages.findLast((message) => message.senderId !== user.id && (!message.readAt || message.notificationUnread))?.id

  useEffect(() => {
    if (query && (search || view)) return
    if (!visible || !unread || beforeRead.current === unread) return
    beforeRead.current = unread
    let active = true
    request(endpoint + '/read', token, { method: 'PATCH', body: { through: unread } })
      .then(() => { if (active) onChange() })
      .catch((error) => {
        if (active) {
          beforeRead.current = ''
          setActionError(error.message)
        }
      })
    return () => { active = false }
  }, [endpoint, token, visible, unread, onChange, query, search, view])

  async function older() {
    if (!thread?.before || olderLoading) return
    setOlderLoading(true)
    setActionError('')
    try {
      const result = await request(endpoint + '?before=' + encodeURIComponent(thread.before) + '&' + query, token)
      loadedLimit.current = Math.min(200, loadedLimit.current + 40)
      if (history.current) scroll.current = { top: history.current.scrollTop, height: history.current.scrollHeight }
      setThread((current) => {
        const ids = new Set(current.messages.map((message) => message.id))
        return { ...current, before: result.before, messages: [
          ...result.messages.filter((message) => !ids.has(message.id)), ...current.messages,
        ] }
      })
    } catch (error) {
      setActionError(error.message)
    } finally {
      setOlderLoading(false)
    }
  }

  function chooseAttachment(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (file) prepareAttachment(file)
  }

  function prepareAttachment(file) {
    setActionError('')
    const limit = file.type.startsWith('image/') ? 2 : 6
    if (!uploadTypes.includes(file.type) || !file.size || file.size > limit * 1024 * 1024) {
      setActionError('Choose a supported photo up to 2 MB, or a video, voice note, or PDF up to 6 MB.')
      return
    }
    setAttachment({ file, url: URL.createObjectURL(file) })
  }

  async function send(event) {
    event.preventDefault()
    if (sending || (!draft.trim() && !attachment)) return
    setSending(true)
    setActionError('')
    try {
      if (editing) {
        await request(endpoint + '/' + editing, token, { method: 'PATCH', body: { action: 'edit', text: draft } })
        setEditing(null)
      } else {
        if (group && !sendId.current) sendId.current = crypto.randomUUID()
        const mentionAi = group && person?.aiEnabled && aiTag.test(draft)
        const shareReply = Boolean(mentionAi && reply?.text && shareReplyWithAi)
        let body = { text: draft, replyTo: reply?.id, ...(group ? { clientId: sendId.current } : {}) }
        if (attachment) {
          body = new FormData()
          body.append('text', draft)
          if (reply) body.append('replyTo', reply.id)
          body.append('photo', attachment.file)
          if (group) body.append('clientId', sendId.current)
        }
        const posted = await request(endpoint, token, { method: 'POST', body })
        sendId.current = ''
        if (mentionAi) {
          setDraft('')
          setAttachment(null)
          setReply(null)
          setShareReplyWithAi(false)
          onChange()
          try { await askGroup(posted.id, shareReply) }
          catch (error) {
            setAiRetry({ id: posted.id, shareReply })
            setActionError(error.message)
          }
        }
      }
      scroll.current = 'bottom'
      setDraft('')
      setAttachment(null)
      setReply(null)
      onChange()
    } catch (error) {
      setActionError(error.message)
    } finally {
      setSending(false)
      requestAnimationFrame(() => composer.current?.focus())
    }
  }

  async function askGroup(id, shareReply) {
    await request('/api/ai/groups/' + conversation.slice(6) + '/messages/' + id, token,
      { method: 'POST', body: { shareReply } })
    setAiRetry(null)
  }

  async function retryAi() {
    if (!aiRetry || sending) return
    setSending(true)
    setActionError('')
    try { await askGroup(aiRetry.id, aiRetry.shareReply); onChange() }
    catch (error) { setActionError(error.message) }
    finally { setSending(false) }
  }

  async function change(message, action, emoji) {
    if (pending) return
    if (action === 'delete' && !window.confirm('Delete this message for everyone?')) return
    setPending(message.id)
    setActionError('')
    try {
      const path = endpoint + '/' + message.id
      if (action === 'delete') {
        await request(path, token, { method: 'DELETE' })
        setThread((current) => ({ ...current, messages: current.messages.filter((item) => item.id !== message.id) }))
        if (reply?.id === message.id) setReply(null)
      } else if (action === 'react') {
        await request(path + '/reaction', token, { method: 'PUT', body: { emoji: message.reaction === emoji ? '' : emoji } })
      } else {
        await request(path, token, { method: 'PATCH', body: { action, value: emoji } })
      }
      onChange()
    } catch (error) {
      setActionError(error.message)
    } finally {
      setPending('')
    }
  }

  const person = thread?.person
  const aiTag = /(?:^|\s)@GatherlaneAI(?=\s|$)/i
  const mentionsAi = Boolean(group && person?.aiEnabled && aiTag.test(draft) && !editing)
  const tag = group && draft.slice(0, caret).match(/(?:^|\s)@([a-z0-9_.]*)$/i)
  const suggestions = tag && person ? [
    ...(person.aiEnabled ? [{ id: 'gatherlane-ai', username: 'GatherlaneAI' }] : []),
    ...person.members.filter((entry) => entry.id !== user.id && entry.username),
  ].filter((entry) => entry.username.toLowerCase().startsWith(tag[1].toLowerCase())).slice(0, 6) : []
  function pickMention(entry) {
    const start = caret - tag[1].length - 1
    const mention = '@' + entry.username + ' '
    setDraft(draft.slice(0, start) + mention + draft.slice(caret))
    setCaret(start + mention.length)
    requestAnimationFrame(() => { composer.current?.focus(); composer.current?.setSelectionRange(start + mention.length, start + mention.length) })
  }

  return (
    <section className="dashboard-card chat-thread" aria-label={group ? "Group messages" : "Direct messages"}>
      <header className="chat-thread-header">
        <button type="button" className="subtle-button chat-back" onClick={onBack}>‹ Inbox</button>
        {person && <><ChatAvatar person={person} token={token} />
          <div className="chat-thread-person">
            <h2>{person.name}</h2>
            <p>{person.username && '@' + person.username + ' · '}{group ? person.members.length + ' members' : person.online ? 'Online' : 'Offline'}</p>
          </div></>}
        {group && person && <button type="button" className="subtle-button" onClick={() => setDetails(true)}>Group details</button>}
        <button type="button" className="subtle-button chat-discovery-toggle"
          aria-expanded={discoveryOpen} onClick={onDiscovery}>Discover</button>
      </header>
      {error && <div className="chat-error" role="alert">{error} <button type="button"
        className="subtle-button" onClick={() => setRefresh((value) => value + 1)}>Retry</button></div>}
      {!thread && !error && <div className="feed-skeleton" role="status" aria-label="Loading chat"><span /><span /><span /></div>}
      {details && person && <GroupPanel token={token} viewerId={user.id} person={person} request={request} endpoint={endpoint}
        onClose={() => setDetails(false)} onSave={onChange} onLeave={onBack} onView={setView} />}
      {forward && <ForwardDialog token={token} message={forward} sourceGroup={group ? conversation.slice(6) : ''}
        onClose={() => setForward(null)} onForward={onChange} />}
      {thread && <>
        <div className="chat-group-search">
          <input type="search" aria-label="Search messages" placeholder="Search messages"
            maxLength={100} value={search} onChange={(event) => setSearch(event.target.value)} />
          {!group && <select aria-label="Message view" value={view} onChange={(event) => setView(event.target.value)}>
            <option value="">All messages</option><option value="saved">Saved</option><option value="media">Media</option>
          </select>}
          {group && view && <button type="button" className="subtle-button" onClick={() => setView('')}>Clear {view} filter</button>}
        </div>
        <div className="chat-history" ref={history}>
          {thread.before && <button type="button" className="subtle-button chat-load"
            onClick={older} disabled={olderLoading}>{olderLoading ? 'Loading…' : 'Load earlier messages'}</button>}
          {!thread.messages.length && <div className="chat-empty"><p>No messages yet</p><small>Send a message to start the conversation.</small></div>}
          <ol className="chat-message-list" aria-label="Message history">
            {thread.messages.map((message, index) => {
              const day = dayFormat.format(new Date(message.createdAt))
              const previous = thread.messages[index - 1]
              return <Fragment key={message.id}>
                {(!previous || day !== dayFormat.format(new Date(previous.createdAt))) && <li className="chat-date">{day}</li>}
                <ChatBubble message={message} mine={!message.assistant && message.senderId === user.id} token={token} endpoint={endpoint}
                  pending={pending === message.id} focused={focus === message.id} groupRole={group ? person.role : ''}
                  onAction={(action, value) => {
                    if (action === 'edit') {
                      setEditing(message.id); setDraft(message.text); setReply(null); setAttachment(null)
                      composer.current?.focus()
                    } else if (action === 'forward') setForward(message)
                    else change(message, action, value)
                  }}
                  onReply={(item) => { setReply(item); setShareReplyWithAi(false); composer.current?.focus() }}
                  onReact={(item, emoji) => change(item, 'react', emoji)}
                  onDelete={(item) => change(item, 'delete')} />
              </Fragment>
            })}
          </ol>
        </div>
        {person.canSend === false ? <div className="chat-composer">
          <p>{person.requestPending ? 'Message request pending.' : 'This account limits who can message them.'}</p>
          {person.canRequest && !person.requestPending && <button type="button" className="subtle-button"
            onClick={async () => {
              try { await request(endpoint + '/request', token, { method: 'POST' }); onChange() }
              catch (error) { setActionError(error.message) }
            }}>Request to message</button>}
          {actionError && <p role="alert" className="chat-error">{actionError}</p>}
        </div> : <form className="chat-composer" onSubmit={send}>
          {typing && <p className="chat-typing" role="status">
            {group ? person.members.find((entry) => entry.id === typing)?.name || 'Someone' : person.name} is typing…
          </p>}
          {editing && <div className="chat-draft-preview"><span>Editing message</span>
            <button type="button" onClick={() => { setEditing(null); setDraft('') }}>Cancel edit</button></div>}
          {suggestions?.length > 0 && <div className="chat-mention-options" role="group" aria-label="Mention a group member">
            {suggestions.map((entry, index) => <button type="button" className="subtle-button"
              aria-pressed={index === mentionIndex} key={entry.id} onClick={() => pickMention(entry)}>@{entry.username}</button>)}
          </div>}
          {reply && <div className="chat-draft-preview"><span>Replying to {preview(reply)}</span>
            <button type="button" onClick={() => setReply(null)} disabled={sending}>Cancel reply</button></div>}
          {attachment && <div className="chat-draft-preview">
            {attachment.file.type.startsWith('image/') ? <img src={attachment.url} alt="Attachment preview" /> :
              attachment.file.type.startsWith('video/') ? <video src={attachment.url} aria-label="Attachment preview" controls /> :
              attachment.file.type.startsWith('audio/') ? <audio src={attachment.url} aria-label="Voice note preview" controls /> : null}
            <span>{attachment.file.name}</span>
            <button type="button" onClick={() => setAttachment(null)} disabled={sending}>Remove</button>
          </div>}
          {actionError && <div className="chat-error" role="alert">{actionError} <button type="button"
            onClick={() => setActionError('')}>Dismiss</button></div>}
          {aiRetry && <button type="button" className="subtle-button" disabled={sending} onClick={retryAi}>Retry AI reply</button>}
          {mentionsAi && <div className="ai-note">
            Tavily searches the first 400 characters of the question and any quoted text you choose to share. Everyone in this group will see the answer.
            {reply?.text && <label><input type="checkbox" checked={shareReplyWithAi}
              onChange={(event) => setShareReplyWithAi(event.target.checked)} /> Include the quoted message’s text</label>}
          </div>}
          <div className="chat-input-row">
            <input hidden ref={upload} type="file" accept={uploadTypes.join(',')} onChange={chooseAttachment} />
            <button type="button" className="chat-tool" aria-label="Attach media or PDF"
              disabled={sending || Boolean(editing)} onClick={() => upload.current?.click()}><NavigationIcon name="image" /></button>
            <details className="chat-popover chat-emoji-picker">
              <summary className="chat-tool" aria-label="Choose emoji"><NavigationIcon name="feeling" /></summary>
              <div className="chat-emoji-grid">
                {emojiOptions.map((emoji) => <button type="button" key={emoji} disabled={sending} onClick={(event) => {
                  const input = composer.current
                  const start = input.selectionStart
                  const end = input.selectionEnd
                  const next = draft.slice(0, start) + emoji + draft.slice(end)
                  if (next.length <= 2000) setDraft(next)
                  event.currentTarget.closest('details').open = false
                  input.focus()
                  requestAnimationFrame(() => input.setSelectionRange(start + emoji.length, start + emoji.length))
                }}>{emoji}</button>)}
              </div>
            </details>
            <VoiceNoteButton disabled={sending || Boolean(editing)} onFile={prepareAttachment} onError={setActionError} />
            <textarea ref={composer} aria-label="Message" placeholder="Write a message…" rows={1} maxLength={2000}
              value={draft} disabled={sending} onChange={(event) => {
                setDraft(event.target.value); setCaret(event.target.selectionStart); setMentionIndex(0); sendId.current = ''
                if (event.target.value.trim() && !editing) sendTyping()
              }} onClick={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyUp={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyDown={(event) => {
                if (suggestions?.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key) && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (event.key === 'Enter' || event.key === 'Tab') pickMention(suggestions[mentionIndex] ?? suggestions[0])
                  else setMentionIndex((index) => (index + suggestions.length + (event.key === 'ArrowDown' ? 1 : -1)) % suggestions.length)
                  return
                }
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.currentTarget.form.requestSubmit()
                }
              }} />
            <button type="submit" className="primary-button" disabled={sending || (!draft.trim() && !attachment)}>
              {sending ? 'Sending…' : editing ? 'Save edit' : 'Send'}
            </button>
          </div>
        </form>}
      </>}
    </section>
  )
}

export default function MessagesPage({ session, peerId, onSelect, version, onChange, onDiscovery, discoveryOpen }) {
  const [query, setQuery] = useState('')
  const [newGroup, setNewGroup] = useState(false)
  const [filter, setFilter] = useState('All')
  const [creating, setCreating] = useState(false)
  const [conversationList, setConversationList] = useState(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const { token, user } = session

  useEffect(() => {
    const interval = setInterval(() => { if (!document.hidden) onChange() }, 30000)
    return () => clearInterval(interval)
  }, [onChange])

  useEffect(() => {
    const controller = new AbortController()
    const value = query.trim()
    const endpoint = creating ? '/api/people?name=' + encodeURIComponent(value) : '/api/messages?q=' + encodeURIComponent(value)
    const timer = setTimeout(async () => {
      if (creating && !value) return
      try {
        const signal = controller.signal
        const [direct, groups] = await Promise.all([
          request(endpoint, token, { signal }),
          creating ? [] : request('/api/groups', token, { signal }),
        ])
        const data = [...direct, ...groups.filter((item) => item.name.toLowerCase().includes(value.toLowerCase()))]
          .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        if (!controller.signal.aborted) {
          setConversationList(data.filter((person) => person.id !== user.id))
          setError('')
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message)
      }
    }, value ? 220 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [token, user.id, creating, query, version, refresh])

  function changeSearch(next, newMessage = creating) {
    setQuery(next)
    setCreating(newMessage)
    setConversationList(null)
    setError('')
  }

  function select(id) {
    if (creating) changeSearch('', false)
    onSelect(id)
  }

  const visibleConversations = conversationList?.filter((item) => creating || (filter === 'Archived' ? item.archived :
    !item.archived && (filter === 'All' || (filter === 'Groups' && item.group) ||
      (filter === 'Direct' && !item.group) || (filter === 'Unread' && item.unread > 0))))
  return (
    <div className={'messages-workspace' + (peerId ? ' chat-selected' : '')}>
      <section className="dashboard-card chat-inbox" aria-label="Conversations">
        {newGroup && <GroupPanel token={token} viewerId={user.id} request={request} onClose={() => setNewGroup(false)}
          onSave={(data) => { setFilter('All'); setQuery(''); onChange(); onSelect(data.id) }} />}
        <header className="chat-inbox-header">
          <button type="button" className="subtle-button mb-2" onClick={() => openPrivateAi()}>Ask AI</button>
          <div className="chat-inbox-title"><h1>{creating ? 'New message' : 'Messages'}</h1>
            <button type="button" className="subtle-button" onClick={() => changeSearch('', !creating)}>
              {creating ? 'Cancel' : 'New message'}
            </button>
          </div>
          {!creating && <div className="notification-actions">
            <button type="button" className="subtle-button" onClick={() => setNewGroup(true)}>New group</button>
          </div>}
          <label className="chat-search"><NavigationIcon name="people" />
            <input type="search" aria-label={creating ? 'Search people' : 'Search conversations'}
              placeholder={creating ? 'Name or @username' : 'Search conversations'} value={query} maxLength={80}
              onChange={(event) => changeSearch(event.target.value)} />
          </label>
          {!creating && <div className="feed-tabs chat-inbox-filters" aria-label="Inbox filters">
            {['All', 'Unread', 'Direct', 'Groups', 'Archived'].map((label) => <button key={label} type="button"
              aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
          </div>}
          <button type="button" className="subtle-button chat-discovery-toggle inbox-discover" 
            aria-expanded={discoveryOpen} onClick={onDiscovery}>Discover</button>
        </header>
        {error && <div className="chat-error" role="alert">{error} <button type="button" className="subtle-button"
          onClick={() => setRefresh((value) => value + 1)}>Retry</button></div>}
        {!error && creating && !query.trim() && <p className="chat-inbox-note">Search for someone to message.</p>}
        {!error && (!creating || query.trim()) && conversationList === null && (
          <div className="feed-skeleton" role="status" aria-label="Loading conversations"><span /><span /><span /></div>
        )}
        {!error && visibleConversations?.length === 0 && <p className="chat-inbox-note">
          {query.trim() ? 'No matches found.' : 'No conversations yet. Start a new message.'}
        </p>}
        <ul className="chat-conversations">
          {visibleConversations?.map((person) => <li key={person.id}>
            <button type="button" className="chat-conversation" aria-pressed={peerId?.split('/at/')[0] === person.id}
              onClick={() => select(person.id)}>
              <ChatAvatar person={person} token={token} presence={!creating} />
              <span className="chat-conversation-copy">
                <strong>{person.name}</strong>
                {person.username && <small>@{person.username}</small>}
                {!creating && <span>{person.mine ? 'You: ' : ''}{preview(person)}</span>}
              </span>
              {!creating && <span className="chat-conversation-meta">
                {person.createdAt && <time dateTime={person.createdAt}>{timeFormat.format(new Date(person.createdAt))}</time>}
                {person.mentions > 0 && <span aria-label={person.mentions + ' mentions'}>@</span>}
                {person.unread > 0 && <span className="chat-unread" aria-label={person.unread + ' unread messages'}>{person.unread}</span>}
              </span>}
            </button>
          </li>)}
        </ul>
      </section>

      {peerId ? <ChatThread key={peerId} session={session} peerId={peerId} version={version}
        onChange={onChange} onBack={() => onSelect(null)} onDiscovery={onDiscovery} discoveryOpen={discoveryOpen} /> :
        <section className="dashboard-card chat-thread chat-no-selection" aria-label="Direct messages">
          <div className="chat-empty"><NavigationIcon name="messages" /><h2>Open a conversation</h2>
            <p>Pick someone from your inbox or start a new message.</p></div>
        </section>}
    </div>
  )
}
