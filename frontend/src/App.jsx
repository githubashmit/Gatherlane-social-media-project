import { useCallback, useEffect, useRef, useState } from 'react'
import AuthForm from './components/AuthForm.jsx'
import FeedPage from './components/FeedPage.jsx'
import DiscoverySidebar from './components/DiscoverySidebar.jsx'
import { AccountAvatar } from './components/PostImage.jsx'
import MessagesPage from './components/MessagesPage.jsx'
import NavigationIcon from './components/NavigationIcon.jsx'
import AiPanel from './components/AiPanel.jsx'
import SettingsPage from './components/SettingsPage.jsx'
import Notifications from './components/Notifications.jsx'
import PeopleDirectory from './components/PeopleDirectory.jsx'
import ProfilePage from './components/ProfileForm.jsx'

const mobilePages = new Set(['feed', 'explore', 'messages', 'profile'])

const pages = [
  ['feed', 'Home'],
  ['explore', 'Explore'],
  ['following', 'Following'],
  ['saved', 'Saved'],
  ['messages', 'Messages'],
  ['notifications', 'Notifications'],
  ['profile', 'Profile'],
  ['settings', 'Settings'],
]

function currentPage() {
  const page = window.location.hash.slice(1)
  if (page.startsWith('settings/')) return 'settings'
  if (currentPostId()) return 'post'
  if (currentMessagePeer()) return 'messages'
  if (page === 'people' || currentPersonId() || currentMention()) return 'explore'
  return pages.some(([id]) => id === page) ? page : 'feed'
}

function currentMessagePeer() {
  return window.location.hash.match(/^#messages\/((?:group\/)?[a-f0-9]{24}(?:\/at\/[a-f0-9]{24})?)$/i)?.[1]?.toLowerCase() ?? null
}

function currentMention() {
  const username = window.location.hash.match(/^#explore\/user\/([a-z0-9_][a-z0-9_.]{2,29})$/i)?.[1]
  return username ? '@' + username.toLowerCase() : ''
}

function currentPersonId() {
  return window.location.hash.match(/^#person\/([a-f0-9]{24})$/i)?.[1] ?? ''
}

function currentPostId() {
  return window.location.hash.match(/^#post\/([a-f0-9]{24})(?:\/comment\/[a-f0-9]{24})?$/i)?.[1] ?? ''
}

function currentCommentId() {
  return window.location.hash.match(/\/comment\/([a-f0-9]{24})$/i)?.[1] ?? ''
}

function initialTheme() {
  try {
    return localStorage.getItem('gatherlane-theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function currentResetToken() {
  const match = window.location.hash.match(/^#reset-password=([a-f0-9]{64})$/)
  return match ? match[1] : ''
}

function clearPageHash() {
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
}

function App() {
  const [session, setSession] = useState(null)
  const [restoring, setRestoring] = useState(true)
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [email, setEmail] = useState('')
  const [authError, setAuthError] = useState('')
  const [showWelcome, setShowWelcome] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const [page, setPage] = useState(currentPage)
  const [selectedPerson, setSelectedPerson] = useState(currentPersonId)
  const [commentId, setCommentId] = useState(currentCommentId)
  const [selectedPost, setSelectedPost] = useState(currentPostId)
  const [theme, setTheme] = useState(initialTheme)
  const [searchInput, setSearchInput] = useState(currentMention)
  const [query, setQuery] = useState(currentMention)
  const [explorePerson, setExplorePerson] = useState(null)
  const returnRoute = useRef('')
  const [resetToken, setResetToken] = useState(currentResetToken)
  const [followVersion, setFollowVersion] = useState(0)
  const [chatDiscovery, setChatDiscovery] = useState(false)
  const [messageVersion, setMessageVersion] = useState(0)
  const [peerId, setPeerId] = useState(currentMessagePeer)
  const [notificationCount, setNotificationCount] = useState(0)
  const [notificationPanel, setNotificationPanel] = useState(null)
  const onMessagesChanged = useCallback(() => setMessageVersion((version) => version + 1), [])
  const signedIn = Boolean(session)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const preference = session?.user.preferences?.theme ?? theme
    function applyTheme() {
      document.documentElement.dataset.theme = preference === 'system' ? media.matches ? 'dark' : 'light' : preference
    }
    applyTheme()
    media.addEventListener('change', applyTheme)
    document.documentElement.dataset.textSize = session?.user.preferences?.textSize ?? 'normal'
    document.documentElement.dataset.reduceMotion = String(Boolean(session?.user.preferences?.reduceMotion))
    try { localStorage.setItem('gatherlane-theme', theme) } catch { /* preference storage may be disabled */ }
    return () => media.removeEventListener('change', applyTheme)
  }, [theme, session?.user.preferences])

  async function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    if (!session?.user.preferences?.theme) return
    try {
      const response = await fetch('/api/settings', { method: 'PATCH',
        headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: next }),
      })
      if (response.ok) {
        const { preferences } = await response.json()
        setSession((current) => current?.token === session.token ? { ...current, user: { ...current.user, preferences } } : current)
      }
    } catch { /* retain the saved theme if the backend is unavailable */ }
  }

  function search(nextQuery) {
    const value = nextQuery.trim().slice(0, 120)
    setSearchInput(value)
    setQuery(value)
    setExplorePerson(null)
    window.location.hash = 'explore'
  }

  function openConversation(id) {
    window.location.hash = id ? 'messages/' + id : 'messages'
  }

  function openPerson(person) {
    setExplorePerson(person)
    setQuery('')
    setSearchInput('')
    window.location.hash = 'explore'
  }

  useEffect(() => {
    function syncPage() {
      const reset = currentResetToken()

      if (!restoring && !signedIn && !reset && window.location.hash) {
        returnRoute.current = [currentPostId(), currentPersonId(), currentMessagePeer()].some(Boolean)
          ? window.location.hash.slice(1) : ''
        clearPageHash()
      }

      const mention = currentMention()
      if (mention && signedIn) {
        setQuery(mention)
        setSearchInput(mention)
        setExplorePerson(null)
      }
      setSelectedPerson(currentPersonId())
      setPeerId(currentMessagePeer())
      setSelectedPost(currentPostId())
      setCommentId(currentCommentId())
      setPage(currentPage())
      setResetToken(reset)
    }

    syncPage()
    window.addEventListener('hashchange', syncPage)
    return () => window.removeEventListener('hashchange', syncPage)
  }, [restoring, signedIn])

  useEffect(() => {
    if (currentResetToken()) {
      setRestoring(false)
      return
    }

    const controller = new AbortController()

    async function restoreSession() {
      try {
        const response = await fetch('/api/auth/session', { signal: controller.signal })
        if (response.status === 401 || controller.signal.aborted) return
        if (!response.ok) throw new Error('Could not restore your session.')

        const data = await response.json()
        if (!controller.signal.aborted) setSession({ token: data.token, user: data.user })
      } catch {
        if (!controller.signal.aborted) setAuthError('Could not connect to Gatherlane. Try again or log in.')
      } finally {
        if (!controller.signal.aborted) setRestoring(false)
      }
    }

    restoreSession()
    return () => controller.abort()
  }, [restoreAttempt])

  const expireSession = useCallback(() => {
    setSession(null)
    setPeerId(null)
    setAuthError('Your login expired. Please log in again.')
  }, [])

  useEffect(() => {
    if (!signedIn || loggingOut) return

    const controller = new AbortController()
    const timer = setInterval(async () => {
      try {
        const response = await fetch('/api/auth/session', { signal: controller.signal })
        if (controller.signal.aborted) return
        if (response.status === 401) return expireSession()
        if (!response.ok) return

        const data = await response.json()
        if (controller.signal.aborted) return
        setSession((current) => current?.user.id === data.user.id
          ? { token: data.token, user: { ...current.user, ...data.user } }
          : current)
      } catch {
        // A network interruption can recover on the next refresh.
      }
    }, 30 * 60 * 1000)

    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [signedIn, loggingOut, expireSession])

  async function handleLogout() {
    setLoggingOut(true)
    setLogoutError('')

    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) throw new Error('Could not log out.')
      setSession(null)
      setPeerId(null)
      setQuery('')
      setSearchInput('')
      setExplorePerson(null)
      returnRoute.current = ''
      clearPageHash()
      setPage('feed')
    } catch {
      setLogoutError('Could not log out. Check your connection and try again.')
    } finally {
      setLoggingOut(false)
    }
  }

  function handleProfileSaved(profile, token) {
    setSession((current) => current?.token === token
      ? { ...current, user: { ...current.user, ...profile } }
      : current)
  }

  function handleLogin({ newAccount = false, ...nextSession }) {
    setAuthError('')
    setShowWelcome(newAccount)
    setSession(nextSession)
    const route = returnRoute.current
    returnRoute.current = ''
    window.history.replaceState(null, '', route ? '#' + route : '#feed')
    setSelectedPost(currentPostId())
    setCommentId(currentCommentId())
    setSelectedPerson(currentPersonId())
    setPeerId(currentMessagePeer())
    setPage(currentPage())
  }

  function finishPasswordReset() {
    setSession(null)
    setResetToken('')
    setPeerId(null)
    clearPageHash()
    setPage('feed')
  }

  return (
    <div className="g-app">
      <header className="g-topbar">
        <div className="g-topbar-inner">
          <a className="g-brand" href={signedIn && !resetToken ? "#feed" : "/"}>
            <span className="g-brand-mark" aria-hidden="true">G</span>
            Gatherlane
          </a>
          {session && !resetToken && (
            <>
              <form className="dashboard-search" role="search" onSubmit={(event) => {
                event.preventDefault()
                search(searchInput)
              }}>
                <button type="submit" aria-label="Search"><NavigationIcon name="people" /></button>
                <input type="search" aria-label="Search posts and users" placeholder="Search posts and users"
                  maxLength={120} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
              </form>
              <div className="g-account dashboard-account">
                <button type="button" className="top-icon" onClick={toggleTheme}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
                  <NavigationIcon name={theme === 'dark' ? 'sun' : 'moon'} />
                </button>
                <Notifications
                  key={session.user.id}
                  token={session.token}
                  open={page === 'notifications'}
                  onToggle={() => { window.location.hash = page === 'notifications' ? 'feed' : 'notifications' }}
                  panel={notificationPanel}
                  onMessagesChanged={onMessagesChanged}
                  onCountChange={setNotificationCount}
                  onFollowChange={() => setFollowVersion((value) => value + 1)}
                />
                <details className="account-menu">
                  <summary aria-label="Account menu">
                    <AccountAvatar id={session.user.id} token={session.token} name={session.user.name} />
                  </summary>
                  <div>
                    <strong>{session.user.name}</strong>
                    <a href="#profile" onClick={(event) => { event.currentTarget.closest('details').open = false }}>My profile</a>
                    <a href="#settings" onClick={(event) => { event.currentTarget.closest('details').open = false }}>Settings</a>
                    <button type="button" onClick={handleLogout} disabled={loggingOut}>
                      {loggingOut ? 'Logging out…' : 'Log out'}
                    </button>
                  </div>
                </details>
              </div>
            </>
          )}
        </div>
      </header>

      {restoring ? (
        <main className="g-loading" role="status">Loading your session…</main>
      ) : session && !resetToken ? (
        <div className={page === 'messages' ? 'g-shell g-shell-messages' : 'g-shell'}>
          <aside className="g-sidebar">
            <nav className="g-nav" aria-label="Main navigation">
              {pages.map(([id, label]) => (
                <a key={id} href={'#' + id} aria-current={page === id ? 'page' : undefined} className={'g-nav-control' + (mobilePages.has(id) ? '' : ' desktop-nav-control')}>
                  <NavigationIcon name={id} />
                  <span>{label}</span>
                  {id === 'notifications' && notificationCount > 0 && <small className="sidebar-notification-count"
                    aria-label={notificationCount + ' unread'}>{notificationCount > 99 ? '99+' : notificationCount}</small>}
                </a>
              ))}
              <details className="mobile-nav-menu">
                <summary className="g-nav-control">
                  <NavigationIcon name="more" /> More
                </summary>
                <div>
                  {pages.filter(([id]) => !mobilePages.has(id)).map(([id, label]) => (
                    <a key={id} href={'#' + id} className="g-nav-control" aria-current={page === id ? 'page' : undefined}
                      onClick={(event) => { event.currentTarget.closest('details').open = false }}>
                      <NavigationIcon name={id} /> {label}
                      {id === 'notifications' && notificationCount > 0 && <small className="sidebar-notification-count"
                        aria-label={notificationCount + ' unread'}>{notificationCount > 99 ? '99+' : notificationCount}</small>}
                    </a>
                  ))}
                </div>
              </details>
            </nav>
          </aside>

          <main className={page === 'messages' ? 'g-content g-messages-content' : 'g-content'}>
            {logoutError && <p role="alert" className="g-error">{logoutError}</p>}
            {page === 'feed' && showWelcome && <section className="dashboard-card feed-empty space-y-2 mb-4" aria-label="Welcome to Gatherlane">
              <h2 className="font-semibold">Welcome to Gatherlane, {session.user.name}.</h2>
              <p>Add a photo and bio to help people recognize you.</p>
              <div className="notification-actions">
                <a href="#profile" className="primary-button" onClick={() => setShowWelcome(false)}>Set up profile</a>
                <button type="button" className="subtle-button" onClick={() => setShowWelcome(false)}>Skip for now</button>
              </div>
            </section>}
            {page !== 'feed' && page !== 'messages' && (
              <div className="g-feed-header">
                <h1>{{ explore: 'Explore', following: 'Following', saved: 'Saved posts',
                  profile: 'Profile', settings: 'Settings', notifications: 'Notifications', post: 'Post' }[page]}</h1>
              </div>
            )}

            <div hidden={page !== 'feed'}>
              <FeedPage key={session.user.id} session={session} followVersion={followVersion}
                onSessionExpired={expireSession} active={page === 'feed'} />
            </div>

            {page === 'explore' && (
              <div className="feed-stack">
                <PeopleDirectory
                  key={query + ':' + (selectedPerson || explorePerson?.id || '')}
                  token={session.token}
                  initialQuery={query.replace(/^#/, '')}
                  initialPerson={selectedPerson ? { id: selectedPerson } : explorePerson}
                  onFollowChange={() => setFollowVersion((value) => value + 1)}
                  onMessage={openConversation}
                />
                <FeedPage key={'explore:' + query} session={session} view="explore" query={query}
                  followVersion={followVersion} onSessionExpired={expireSession} />
              </div>
            )}
            {(page === 'following' || page === 'saved' || page === 'post') && (
              <FeedPage key={page + selectedPost} session={session} view={page} postId={selectedPost} commentId={commentId}
                followVersion={followVersion} onSessionExpired={expireSession} />
            )}
            {page === 'profile' && <ProfilePage session={session} onSaved={handleProfileSaved} onSessionExpired={expireSession}
              onFollowChange={() => setFollowVersion((value) => value + 1)} />}
            {page === 'settings' && <SettingsPage key={window.location.hash} session={session} theme={theme} onLogout={handleLogout} loggingOut={loggingOut}
              onEmailChanged={(email) => setSession((current) => ({ ...current, user: { ...current.user, email } }))}
              onPreferences={(preferences) => setSession((current) => ({ ...current, user: { ...current.user, preferences } }))} />}
            {page === 'messages' && <MessagesPage session={session} peerId={peerId}
              onSelect={openConversation} version={messageVersion} onChange={onMessagesChanged}
              discoveryOpen={chatDiscovery} onDiscovery={() => setChatDiscovery((open) => !open)} />}
            {page === 'notifications' && <div ref={setNotificationPanel} />}
          </main>

          {page === 'settings' ? <aside className="dashboard-discovery" aria-label="Settings shortcuts">
            <section className="dashboard-card discovery-card">
              <h2>Settings shortcuts</h2>
              <ul className="settings-shortcuts">
                <li><a href="#profile">Edit your profile</a></li>
                <li><a href="#notifications">Manage notifications</a></li>
                <li><a href="#settings/security">Review active sessions</a></li>
                <li><a href="#settings/data">Download your data</a></li>
              </ul>
            </section>
          </aside> : (
            <DiscoverySidebar token={session.token} followVersion={followVersion}
              onTopic={search} onPerson={openPerson} onPost={(id) => { window.location.hash = 'post/' + id }}
              className={page === 'messages' && chatDiscovery ? 'chat-discovery-open' : ''}
              onFollowChange={() => setFollowVersion((value) => value + 1)} />
          )}
        </div>
      ) : (
        <main className="g-welcome">
          <section className="g-welcome-panel">
            <span className="g-brand-mark g-brand-mark-large" aria-hidden="true">G</span>
            <h1>Good to see you.</h1>
            <p>Share an update, find people, and catch up with the accounts you follow.</p>
          </section>
          <section className="g-auth-panel" aria-label="Gatherlane account">
            <AuthForm
              email={email}
              setEmail={setEmail}
              authError={authError}
              setAuthError={setAuthError}
              onLogin={handleLogin}
              resetToken={resetToken}
              onReset={finishPasswordReset}
            />
            {authError.startsWith('Could not connect') && (
              <button type="button" className="g-quiet" onClick={() => {
                setRestoring(true)
                setAuthError('')
                setRestoreAttempt((attempt) => attempt + 1)
              }}>
                Retry session
              </button>
            )}
          </section>
        </main>
      )}
      {session && !restoring && !resetToken && <AiPanel key={session.user.id} session={session} />}
    </div>
  )
}

export default App
