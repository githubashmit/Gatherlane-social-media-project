import { openPrivateAi } from '../aiLauncher.js'
import { useEffect, useState } from 'react'
import { PeoplePicker } from './GroupPanel.jsx'

const sections = ['Account', 'Privacy', 'Security', 'Messages', 'Notifications', 'Appearance', 'Accessibility', 'AI Assistant', 'Data & activity']
const searchTerms = {
  Account: 'profile email phone verification deactivate delete',
  Privacy: 'block mute audience private online search follow requests mentions',
  Security: 'password authenticator two factor recovery devices sessions login',
  Messages: 'chat group read receipts message requests',
  Notifications: 'alerts quiet hours do not disturb',
  Appearance: 'theme dark light system',
  Accessibility: 'text font size reduce motion',
  'AI Assistant': 'ask ai chat openai launcher',
  'Data & activity': 'download export posts likes saved',
}
const policies = [['everyone', 'Gatherlane members'], ['following', 'People you follow'], ['nobody', 'Nobody']]
const sensitiveLabels = {
  password: 'Change password', sessions: 'Sign out other sessions', start: 'Set up authenticator',
  confirm: 'Verify authenticator', disable: 'Turn off two-factor authentication',
  email: 'Send code to new email', emailConfirm: 'Verify new email',
  export: 'Download my data', deactivate: 'Deactivate account', delete: 'Delete account permanently',
}
const help = {
  deactivate: 'Your profile and posts are hidden, and all sessions end. Sign in again to reactivate.',
  delete: 'This permanently removes your profile, posts, status updates, likes, comments, messages, and AI chats. Groups with other members stay open and ownership transfers where needed.',
  export: 'The JSON export includes your profile, preferences, posts, liked post IDs, and the text of messages you sent.',
  sessions: 'All sessions except the one you are using will be signed out.',
}

async function settingsRequest(token, path, options = {}) {
  const { body, ...rest } = options
  const response = await fetch('/api/settings' + path, {
    ...rest, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (response.status === 204) return null
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.message || 'Could not load account settings.')
  return data
}

function Setting({ title, description, children }) {
  return <div className="settings-row"><div><strong>{title}</strong>{description && <p>{description}</p>}</div>{children}</div>
}

export default function SettingsPage({ session, theme, onPreferences, onEmailChanged, onLogout, loggingOut }) {
  const { token } = session
  const [section, setSection] = useState(() => ({ messages: 'Messages', security: 'Security', data: 'Data & activity' })[window.location.hash.split('/')[1]] ?? 'Account')
  const [query, setQuery] = useState('')
  const [data, setData] = useState(null)
  const [sessions, setSessions] = useState([])
  const [version, setVersion] = useState(0)
  const [action, setAction] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [pendingEmail, setPendingEmail] = useState('')
  const [key, setKey] = useState('')
  const [codes, setCodes] = useState([])

  useEffect(() => {
    const controller = new AbortController()
    const reload = [
      settingsRequest(token, '', { signal: controller.signal }),
      settingsRequest(token, '/sessions', { signal: controller.signal }),
    ]
    Promise.all(reload).then(([info, devices]) => {
      if (!controller.signal.aborted) { setData(info); setSessions(devices) }
    }).catch((error) => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [token, version])

  function choose(next) {
    setSection(next)
    setAction('')
    setError('')
    setNotice('')
    setKey('')
    setCodes([])
  }

  async function update(path, method, body, message = 'Settings saved.') {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await settingsRequest(token, path, { method, body })
      if (result?.preferences) {
        setData((current) => ({ ...current, preferences: result.preferences }))
        onPreferences(result.preferences)
      } else setVersion((value) => value + 1)
      setNotice(message)
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }

  async function sensitive(event) {
    event.preventDefault()
    if (busy) return
    const input = Object.fromEntries(new FormData(event.currentTarget))
    const endpoints = {
      password: ['/password', 'PATCH'], sessions: ['/sessions/others', 'DELETE'],
      start: ['/two-factor/start', 'POST'], confirm: ['/two-factor/confirm', 'POST'], disable: ['/two-factor', 'DELETE'],
      email: ['/email/send', 'POST'], emailConfirm: ['/email/confirm', 'POST'],
      export: ['/export', 'POST'], deactivate: ['/deactivate', 'POST'], delete: ['/delete-account', 'POST'],
    }
    const [path, method] = endpoints[action]
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await settingsRequest(token, path, { method, body: input })
      if (action === 'email') {
        setPendingEmail(result.email)
        setAction('emailConfirm')
        return
      }
      if (action === 'emailConfirm') {
        onEmailChanged(result.email)
        setPendingEmail('')
      }
      if (action === 'start') {
        setKey(result.key)
        setAction('confirm')
        return
      }
      if (action === 'confirm') {
        setKey('')
        setCodes(result.recoveryCodes)
      }
      if (action === 'export') {
        const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'gatherlane-account-data.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      if (action === 'delete' || action === 'deactivate') { await onLogout(); return }
      setAction('')
      setVersion((value) => value + 1)
      setNotice(action === 'export' ? 'Your data download is ready.' : 'Account settings updated.')
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }

  function toggle(field, label, description) {
    return <Setting title={label} description={description}>
      <input type="checkbox" role="switch" aria-label={label} checked={Boolean(data.preferences[field])} disabled={busy}
        onChange={(event) => update('', 'PATCH', { [field]: event.target.checked })} />
    </Setting>
  }

  function select(field, label, options, current = data.preferences[field]) {
    return <Setting title={label}><select aria-label={label} value={current} disabled={busy}
      onChange={(event) => update('', 'PATCH', { [field]: event.target.value })}>
      {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></Setting>
  }

  return <div className="settings-workspace">
    <nav className="dashboard-card settings-navigation" aria-label="Settings categories">
      <input type="search" aria-label="Search settings" placeholder="Search settings" value={query} onChange={(event) => setQuery(event.target.value)} />
      {sections.filter((name) => (name.toLowerCase() + ' ' + searchTerms[name]).includes(query.trim().toLowerCase())).map((name) =>
        <button key={name} type="button" aria-current={section === name ? 'page' : undefined} onClick={() => choose(name)}>{name}</button>)}
    </nav>
    <section className="dashboard-card settings-content" aria-label={section + ' settings'}>
      <h2>{section}</h2>
      {error && <p className="g-error" role="alert">{error} {!data && <button type="button" onClick={() => {
        setError(''); setVersion((value) => value + 1)
      }}>Try again</button>}</p>}
      {notice && <p role="status" className="profile-notice">{notice}</p>}
      {!data && !error && <div className="feed-skeleton" role="status" aria-label="Loading settings"><span /><span /><span /></div>}
      {data && <>
        {section === 'Account' && <>
          <Setting title="Profile and verified contacts" description="Manage your name, username, profile images, and contact verification."><a href="#profile" className="subtle-button">Edit profile</a></Setting>
          <Setting title="Email address" description={data.emailDeliveryConfigured ? (session.user.email || 'No email added yet.') : 'Email delivery must be configured before you can change your email.'}>
            <button type="button" className="subtle-button" disabled={!data.emailDeliveryConfigured} onClick={() => setAction('email')}>Change email</button>
          </Setting>
          <Setting title="Log out"><button type="button" className="subtle-button" disabled={loggingOut} onClick={onLogout}>Log out</button></Setting>
          <Setting title="Deactivate your account"><button type="button" className="subtle-button" onClick={() => setAction('deactivate')}>Deactivate</button></Setting>
          <Setting title="Permanently delete your account"><button type="button" className="subtle-button" onClick={() => setAction('delete')}>Review deletion</button></Setting>
        </>}
        {section === 'Privacy' && <>
          {toggle('privateAccount', 'Private account', 'Only approved followers can see your posts and full profile.')}
          {toggle('directory', 'Appear in people search and suggestions')}
          {toggle('online', 'Show online status')}
          {select('audience', 'Default post and status audience', [['community', 'Gatherlane members'], ['private', 'Only me']])}
          {select('mentions', 'Who can notify you with a mention', policies)}
          <h3>Follow requests</h3>
          {data.requests.length === 0 && <p>No pending requests.</p>}
          {data.requests.map((person) => <Setting key={person.id} title={person.name} description={person.username && '@' + person.username}>
            <div className="notification-actions">
              <button type="button" disabled={busy} className="subtle-button" onClick={() => update('/follow-requests/' + person.id, 'PATCH', { approve: true })}>Approve</button>
              <button type="button" disabled={busy} className="subtle-button" onClick={() => update('/follow-requests/' + person.id, 'PATCH', { approve: false })}>Decline</button>
            </div>
          </Setting>)}
          <h3>Muted accounts</h3>
          <p>Mute accounts to hide their posts from your feed and discovery.</p>
          <PeoplePicker token={token} exclude={[session.user.id, ...data.mutedAccounts.map((person) => person.id)]}
            onPick={(person) => update('/muted/' + person.id, 'PUT')} />
          {data.mutedAccounts.map((person) => <Setting key={person.id} title={person.name}>
            <button type="button" disabled={busy} className="subtle-button" onClick={() => update('/muted/' + person.id, 'DELETE')}>Unmute</button>
          </Setting>)}
          <h3>Blocked accounts</h3>
          <PeoplePicker token={token} exclude={[session.user.id, ...data.blocked.map((person) => person.id)]}
            onPick={(person) => { if (window.confirm('Block ' + person.name + '?')) update('/blocked/' + person.id, 'PUT') }} />
          {data.blocked.map((person) => <Setting key={person.id} title={person.name}>
            <button type="button" disabled={busy} className="subtle-button" onClick={() => update('/blocked/' + person.id, 'DELETE')}>Unblock</button>
          </Setting>)}
        </>}
        {section === 'Security' && <>
          <Setting title="Password"><button type="button" className="subtle-button" onClick={() => setAction('password')}>Change password</button></Setting>
          <Setting title="Two-factor authentication" description={data.twoFactor ? 'Authenticator enabled' : 'Add a verification code at sign-in.'}>
            <button type="button" className="subtle-button" onClick={() => setAction(data.twoFactor ? 'disable' : 'start')}>{data.twoFactor ? 'Turn off' : 'Set up'}</button>
          </Setting>
          <h3>Active sessions</h3>
          {sessions.map((item) => <Setting key={item.id} title={item.current ? 'Current session' : 'Other session'}
            description={[item.device || 'Unknown browser', item.lastSeenAt && 'Last active ' + new Date(item.lastSeenAt).toLocaleString()].filter(Boolean).join(' · ')}>
            {!item.current && <button type="button" disabled={busy} className="subtle-button"
              onClick={() => update('/sessions/' + item.id, 'DELETE', undefined, 'Session signed out.')}>Sign out</button>}
          </Setting>)}
          <button type="button" className="subtle-button" disabled={sessions.length < 2} onClick={() => setAction('sessions')}>Sign out all other sessions</button>
        </>}
        {section === 'Messages' && <>
          {select('messages', 'Who can send you direct messages', [...policies, ['requests', 'Approved requests']])}
          <h3>Message requests</h3>
          {data.messageRequests.length === 0 && <p>No pending requests.</p>}
          {data.messageRequests.map((person) => <Setting key={person.id} title={person.name} description={person.username && '@' + person.username}>
            <div className="notification-actions">
              <button type="button" disabled={busy} className="subtle-button" onClick={() => update('/message-requests/' + person.id, 'PATCH', { approve: true })}>Approve</button>
              <button type="button" disabled={busy} className="subtle-button" onClick={() => update('/message-requests/' + person.id, 'PATCH', { approve: false })}>Decline</button>
            </div>
          </Setting>)}
          {select('groups', 'Who can add you to groups', policies)}
          {toggle('receipts', 'Share read receipts')}
          <Setting title="Manage individual chats" description="Open a group’s details to pin, archive, or mute it."><a href="#messages" className="subtle-button">Open Messages</a></Setting>
        </>}
        {section === 'Notifications' && <Setting title="Notification preferences" description="Manage alerts for messages, social activity, and in-app popups.">
          <a href="#notifications" className="subtle-button">Open Notification Center</a>
        </Setting>}
        {section === 'Appearance' && select('theme', 'Color theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']], data.preferences.theme ?? theme)}
        {section === 'Accessibility' && <>
          {select('textSize', 'Text size', [['normal', 'Default'], ['large', 'Large']])}
          {toggle('reduceMotion', 'Reduce motion')}
        </>}
        {section === 'AI Assistant' && <>
          {toggle('aiLauncher', 'Show Ask AI across Gatherlane')}
          <Setting title="Private AI conversations" description="Choose what you share with the assistant.">
            <button type="button" className="subtle-button" onClick={() => openPrivateAi()}>Open Gatherlane AI</button>
          </Setting>
        </>}
        {section === 'Data & activity' && <>
          <Setting title="Download your data" description={help.export}><button type="button" className="subtle-button" onClick={() => setAction('export')}>Download</button></Setting>
          <Setting title="Review your posts, likes, and saves"><a href="#profile" className="subtle-button">Open profile activity</a></Setting>
        </>}
        {key && <p className="settings-secret">Add this setup key to your authenticator app using time-based codes for Gatherlane. <code>{key}</code></p>}
        {codes.length > 0 && <div className="settings-secret"><p>Save these single-use recovery codes somewhere private. They are shown once.</p>
          <ul>{codes.map((code) => <li key={code}><code>{code}</code></li>)}</ul></div>}
        {action && <form key={action} onSubmit={sensitive} className="settings-sensitive">
          <h3>{sensitiveLabels[action]}</h3>
          {help[action] && <p>{help[action]}</p>}
          <label>Current password<input name="password" type="password" autoComplete="current-password" required /></label>
          {action === 'email' && <label>New email address<input name="email" type="email" autoComplete="email" required /></label>}
          {action === 'emailConfirm' && <label>Code sent to {pendingEmail}<input name="code" inputMode="numeric"
            autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>}
          {action === 'password' && <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={8} required /></label>}
          {['confirm', 'disable'].includes(action) && <label>Authenticator{action === 'disable' ? ' or recovery' : ''} code
            <input name="code" autoComplete="one-time-code" maxLength={16} required /></label>}
          {action === 'delete' && <label>Type DELETE to confirm<input name="confirmation" pattern="DELETE" autoComplete="off" required /></label>}
          <div className="notification-actions"><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Please wait…' : 'Continue'}</button>
            <button type="button" className="subtle-button" disabled={busy} onClick={() => { setAction(''); setKey('') }}>Cancel</button></div>
        </form>}
      </>}
    </section>
  </div>
}
