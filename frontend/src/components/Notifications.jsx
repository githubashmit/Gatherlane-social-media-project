import { useCallback, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { createPortal } from 'react-dom'
import NavigationIcon from './NavigationIcon.jsx'
import ProtectedImage from './ProtectedImage.jsx'
import { AccountAvatar } from './PostImage.jsx'
import { FollowButton } from './PeopleDirectory.jsx'

const filters = [
  ['all', 'All'], ['unread', 'Unread'], ['followers', 'Followers'], ['likes', 'Likes'],
  ['comments', 'Comments'], ['mentions', 'Mentions'], ['messages', 'Messages'], ['system', 'System'],
]
const descriptions = {
  follow: 'followed you.', comment: 'commented on your post.', reply: 'replied to your comment.',
  like: 'liked your post.', mention: 'mentioned you.', message: 'sent you a message.',
}
const settingsLabels = {
  follow: 'New followers', like: 'Likes', comment: 'Comments and replies', mention: 'Mentions',
  message: 'Direct messages', toast: 'In-app popups',
}

async function api(token, path = '', options = {}) {
  const { body, ...request } = options
  const response = await fetch('/api/notifications' + path, {
    ...request, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.message || 'Could not connect to notifications. Try again.')
  return data
}

function activityText(item) {
  if (item.type === 'system') return item.detail || 'Account update'
  const name = item.actorName
  if ((item.type === 'follow' || item.type === 'message') && item.detail && !item.groupId) return name + ' ' + item.detail
  if (item.groupId && item.type === 'message') return item.count > 1 ? item.count + ' new messages in ' + item.detail + '.' : name + ' sent a message in ' + item.detail + '.'
  if (item.groupId && item.type === 'mention') return name + ' mentioned you in ' + item.detail + '.'
  if (item.type === 'message' && item.count > 1) return name + ' sent you ' + item.count + ' messages.'
  const others = item.type === 'like' && item.count > 1 ? ' and ' + (item.count - 1) + (item.count === 2 ? ' other person' : ' others') : ''
  return name + others + ' ' + descriptions[item.type]
}

function destination(item) {
  if (item.type === 'system') return ['#settings', 'Account settings']
  if (item.type === 'message' && item.detail && !item.groupId) return ['#settings/messages', 'Review message requests']
  if (item.groupId) return ['#messages/group/' + item.groupId + (item.groupMessageId ? '/at/' + item.groupMessageId : ''), 'Open group chat']
  if (item.type === 'follow' && item.actors[0]) return ['#person/' + item.actors[0].id, 'View profile']
  if (item.type === 'message' && item.senderId) return ['#messages/' + item.senderId, 'Open conversation']
  if (item.postId) return ['#post/' + item.postId + (item.commentId ? '/comment/' + item.commentId : ''), item.commentId ? 'View comment' : 'View post']
  return []
}

function NotificationCard({ item, token, busy, onAction, onFollowChange }) {
  const [href, label] = destination(item)
  const actor = item.actors[0]
  return (
    <li className={'notification-card' + (item.read ? '' : ' notification-unread')}>
      <div className="notification-avatars">
        {item.type === 'system' || !actor ? <span className="account-avatar"><NavigationIcon name={item.type === 'system' ? 'settings' : 'notifications'} /></span> :
          item.actors.map((person) => <a href={'#person/' + person.id} key={person.id}
            aria-label={'View profile of ' + person.name}
            title={person.name + (person.username ? ' (@' + person.username + ')' : '')}>
            <AccountAvatar id={person.id} token={token} name={person.name} />
          </a>)}
      </div>
      <div className="notification-copy">
        <p>{activityText(item)}</p>
        {actor?.username && item.type !== 'system' && <a className="notification-user" href={'#person/' + actor.id}>@{actor.username}</a>}
        {item.detail && !item.groupId && item.type !== 'system' && <blockquote>{item.detail}</blockquote>}
        <div className="notification-meta">
          <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
          {!item.read && <span>Unread</span>}
        </div>
        <div className="notification-actions">
          {href && <a className="subtle-button" href={href} onClick={() => {
            if (!item.read && item.type !== 'message') onAction(item.id, 'read')
          }}>{label}</a>}
          {item.type === 'follow' && actor && <FollowButton personId={actor.id} token={token}
            initiallyFollowing={actor.following} onFollowChange={onFollowChange} followLabel="Follow back" />}
        </div>
      </div>
      {item.hasPhoto && <ProtectedImage path={'/api/posts/' + item.postId + '/photo'} token={token}
        alt="Related post" lazy className="notification-thumbnail" />}
      <details className="post-menu notification-menu">
        <summary aria-label="Notification options"><NavigationIcon name="more" /></summary>
        <div>
          <button type="button" disabled={busy} onClick={(event) => {
            event.currentTarget.closest('details').open = false
            onAction(item.id, item.read ? 'unread' : 'read')
          }}>{item.read ? 'Mark as unread' : 'Mark as read'}</button>
          <button type="button" disabled={busy} onClick={(event) => {
            event.currentTarget.closest('details').open = false
            onAction(item.id, 'delete')
          }}>Delete notification</button>
        </div>
      </details>
    </li>
  )
}

function duringQuietHours(settings) {
  if (!settings.quietEnabled || settings.quietStart === settings.quietEnd) return false
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: settings.quietZone, hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  return settings.quietStart < settings.quietEnd
    ? time >= settings.quietStart && time < settings.quietEnd
    : time >= settings.quietStart || time < settings.quietEnd
}

export default function Notifications({ token, open, onToggle, panel, onMessagesChanged, onCountChange, onFollowChange }) {
  const [items, setItems] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [settings, setSettings] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [filter, setFilter] = useState('all')
  const [next, setNext] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const latestToast = useRef('')
  const pageRequest = useRef(null)

  const reload = useCallback(() => setRefresh((count) => count + 1), [])

  useEffect(() => { onCountChange(unreadCount) }, [unreadCount, onCountChange])

  useEffect(() => {
    const controller = new AbortController()
    pageRequest.current?.abort()
    async function load() {
      try {
        const data = await api(token, open ? '?filter=' + filter : '/unread-count', { signal: controller.signal })
        if (controller.signal.aborted) return
        setUnreadCount(data.unreadCount)
        if (open) {
          setItems(data.notifications)
          setSettings(data.settings)
          setNext(data.next)
          setError('')
        }
      } catch (error) {
        if (!controller.signal.aborted && open) setError(error.message)
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    }
    load()
    return () => { controller.abort(); pageRequest.current?.abort() }
  }, [token, open, filter, refresh])

  useEffect(() => {
    const socket = io({ auth: { token }, autoConnect: false })
    const controller = new AbortController()
    async function popup() {
      try {
        const data = await api(token, '?filter=unread', { signal: controller.signal })
        const item = data.notifications[0]
        if (!controller.signal.aborted && data.settings.toast && item && (item.type === 'system' || !duringQuietHours(data.settings)) && item.id !== latestToast.current) {
          latestToast.current = item.id
          setToast(item)
        }
      } catch { /* the regular inbox refresh can recover */ }
    }
    function sync() { reload(); onMessagesChanged() }
    function receive(activity) { reload(); if (activity) popup() }
    function acknowledgeDelivery(id, alert) {
      socket.emit('messages:delivered', id)
      if (alert !== false) popup()
    }

    function sendTyping(event) { socket.volatile.emit('messages:typing', event.detail) }
    function receiveTyping(detail) { window.dispatchEvent(new CustomEvent('gatherlane:typing-received', { detail })) }
    window.addEventListener('gatherlane:typing-send', sendTyping)
    socket.on('messages:typing', receiveTyping)
    socket.on('connect', sync)
    socket.on('messages:incoming', acknowledgeDelivery)
    socket.on('messages:changed', sync)
    socket.on('notifications:changed', receive)
    socket.connect()
    return () => {
      window.removeEventListener('gatherlane:typing-send', sendTyping)
      controller.abort()
      socket.disconnect()
    }
  }, [token, onMessagesChanged, reload])

  useEffect(() => {
    if (!toast) return
    const timeout = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(timeout)
  }, [toast])

  async function loadMore() {
    if (!next || loadingMore) return
    const controller = new AbortController()
    pageRequest.current = controller
    setLoadingMore(true)
    try {
      const data = await api(token, '?filter=' + filter + '&before=' + encodeURIComponent(next), { signal: controller.signal })
      if (controller.signal.aborted) return
      setItems((current) => [...current, ...data.notifications.filter((item) => !current.some((old) => old.key === item.key))])
      setNext(data.next)
    } catch (error) {
      if (!controller.signal.aborted) setError(error.message)
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false)
    }
  }

  async function act(id, action) {
    if (busy) return
    if (!id && action === 'delete' && !window.confirm('Clear all notifications? Your messages will stay in the inbox.')) return
    setBusy(true)
    setError('')
    const path = id ? '/' + id + (action === 'delete' ? '' : '/' + action) : action === 'delete' ? '' : '/read-all'
    try {
      const data = await api(token, path, { method: action === 'delete' ? 'DELETE' : 'PATCH' })
      setUnreadCount(data.unreadCount)
      reload()
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }

  async function saveSettings(body) {
    setBusy(true)
    setError('')
    try { setSettings(await api(token, '/settings', { method: 'PATCH', body })) }
    catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }

  return (
    <section className="top-notifications" aria-label="Notifications">
      <button type="button" onClick={() => {
        if (!open) { setLoading(true); reload() }
        onToggle()
      }} aria-label={unreadCount ? 'Notifications, ' + unreadCount + ' unread' : 'Notifications'}
        aria-expanded={open} aria-current={open ? 'page' : undefined} className="top-icon">
        <NavigationIcon name="notifications" />
        {unreadCount > 0 && <span className="g-nav-badge" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {toast && !open && <div className="dashboard-toast notification-toast" role="status">
        <span>{activityText(toast)}</span>
        <a href="#notifications" onClick={() => setToast(null)}>View</a>
        <button type="button" aria-label="Dismiss notification" onClick={() => setToast(null)}>×</button>
      </div>}
      {open && panel && createPortal(
        <section className="dashboard-card notification-center" aria-label="Notification center">
          <header className="notification-toolbar">
            <strong>{unreadCount ? unreadCount + ' unread' : 'All caught up'}</strong>
            <div className="notification-actions">
              <button type="button" className="subtle-button" disabled={busy || !unreadCount} onClick={() => act(null, 'read')}>Mark all as read</button>
              <button type="button" className="subtle-button" aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen(!settingsOpen)}>Notification settings</button>
            </div>
          </header>
          {error && <p role="alert" className="g-error">{error} <button type="button" onClick={reload}>Retry</button></p>}
          {settingsOpen && settings && <section className="notification-settings" aria-label="Notification preferences">
            <div className="notification-actions">
              <button type="button" className="subtle-button" disabled={busy || settings.paused}
                onClick={() => saveSettings({ paused: true })}>Pause all</button>
              <button type="button" className="subtle-button" disabled={busy}
                onClick={() => saveSettings({ paused: false, ...Object.fromEntries(Object.keys(settingsLabels).map((key) => [key, true])) })}>Enable all</button>
            </div>
            <p>{settings.paused ? 'Social notifications paused. Account and security alerts stay on.' : 'Account and security alerts stay on.'}</p>
            <div className="notification-preference-grid">
              <label><input type="checkbox" checked={Boolean(settings.quietEnabled)} disabled={busy}
                onChange={(event) => saveSettings({ quietEnabled: event.target.checked,
                  quietZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' })} /> Quiet hours</label>
              {settings.quietEnabled && <>
                <label>From <input type="time" value={settings.quietStart} disabled={busy}
                  onChange={(event) => { if (event.target.value) saveSettings({ quietStart: event.target.value }) }} /></label>
                <label>Until <input type="time" value={settings.quietEnd} disabled={busy}
                  onChange={(event) => { if (event.target.value) saveSettings({ quietEnd: event.target.value }) }} /></label>
              </>}
              {Object.entries(settingsLabels).map(([key, label]) => <label key={key}>
                <input type="checkbox" checked={settings[key]} disabled={busy || settings.paused}
                  onChange={(event) => saveSettings({ [key]: event.target.checked })} /> {label}
              </label>)}
            </div>
          </section>}
          <div className="feed-tabs notification-filters" role="group" aria-label="Notification filters">
            {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id}
              onClick={() => { if (id !== filter) { setLoading(true); setFilter(id) } }}>{label}</button>)}
          </div>
          {loading && <div className="feed-skeleton" role="status" aria-label="Loading notifications"><span /><span /><span /></div>}
          {!loading && !items.length && <p className="notification-empty">{filter === 'unread' ? 'No unread notifications.' : 'No notifications in this category yet.'}</p>}
          {!loading && <ul className="notification-list">{items.map((item) =>
            <NotificationCard key={item.key} item={item} token={token} busy={busy} onAction={act}
              onFollowChange={() => { reload(); onFollowChange() }} />)}</ul>}
          <footer className="notification-toolbar">
            {next && <button type="button" className="subtle-button" disabled={loading || loadingMore} onClick={loadMore}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>}
            <button type="button" className="subtle-button" disabled={busy || loading} onClick={() => act(null, 'delete')}>Clear all notifications</button>
          </footer>
        </section>, panel)}
    </section>
  )
}
