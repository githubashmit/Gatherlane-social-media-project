import { useEffect, useRef, useState } from 'react'
import { AccountAvatar } from './PostImage.jsx'

export function PeoplePicker({ token, exclude, onPick }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const run = setTimeout(async () => {
      if (!query.trim()) return
      try {
        const response = await fetch('/api/people?name=' + encodeURIComponent(query.trim()), {
          signal: controller.signal, headers: { Authorization: 'Bearer ' + token },
        })
        if (!response.ok) throw new Error('Could not search people.')
        const people = await response.json()
        if (!controller.signal.aborted) setResults(people)
      } catch (error) {
        if (!controller.signal.aborted) setError(error.message)
      }
    }, 180)
    return () => { clearTimeout(run); controller.abort() }
  }, [query, token])
  return <div className="chat-people-picker">
    <input type="search" aria-label="Find people to add" placeholder="Find people by name or username"
      maxLength={80} value={query} onChange={(event) => { setQuery(event.target.value); setResults([]); setError('') }} />
    {error && <p role="alert">{error}</p>}
    {query.trim() && results.filter((person) => !exclude.includes(person.id)).map((person) => (
      <button type="button" key={person.id} className="subtle-button"
        onClick={() => { onPick(person); setQuery(''); setResults([]) }}>
        {person.name}{person.username ? ' @' + person.username : ''}
      </button>
    ))}
  </div>
}

export default function GroupPanel({ token, viewerId, person, onClose, onSave, request, endpoint, onLeave, onView }) {
  const [name, setName] = useState(person?.name ?? '')
  const [chosen, setChosen] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef(null)
  const isDetails = Boolean(person)
  const admin = person && person.role !== 'member'

  useEffect(() => {
    if (isDetails && window.matchMedia('(min-width: 1061px)').matches) dialog.current?.show()
    else dialog.current?.showModal()
  }, [isDetails])

  async function update(path, method, body, close = false) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const data = await request(path, token, { method, body })
      onSave(data)
      if (close) dialog.current?.close()
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  function manage(action, value = {}) {
    update(endpoint + '/manage', 'PATCH', { action, ...value })
  }

  return <dialog ref={dialog} className={'dashboard-card profile-dialog chat-group-dialog' + (isDetails ? ' chat-group-details' : '')} aria-label={person ? 'Group details' : 'New group'} onClose={onClose}>
    <div className="profile-actions">
      <h2>{person ? 'Group details' : 'New group'}</h2>
      <button type="button" className="subtle-button" onClick={() => dialog.current.close()}>Close</button>
    </div>
    {error && <p role="alert" className="chat-error">{error}</p>}
    {(!person || admin) && <div className="chat-group-fields">
      <label>Group name <input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
      {person && <button type="button" className="subtle-button" disabled={busy || !name.trim() || name === person.name}
        onClick={() => manage('rename', { name })}>Rename</button>}
      {person && <label>Group photo <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
        onChange={(event) => {
          const file = event.target.files[0]
          if (!file) return
          const body = new FormData()
          body.append('photo', file)
          event.target.value = ''
          update(endpoint + '/avatar', 'PUT', body)
        }} /></label>}
      <PeoplePicker token={token} exclude={[viewerId, ...chosen.map((entry) => entry.id), ...(person?.members.map((entry) => entry.id) ?? [])]}
        onPick={(entry) => person ? manage('add', { target: entry.id }) : setChosen((current) => [...current, entry])} />
    </div>}
    {!person ? <>
      <ul className="chat-group-members">{chosen.map((entry) => <li key={entry.id}>
        {entry.name} <button type="button" className="subtle-button" onClick={() => setChosen((all) => all.filter((item) => item.id !== entry.id))}>Remove</button>
      </li>)}</ul>
      <button type="button" className="primary-button" disabled={busy || !name.trim() || !chosen.length}
        onClick={() => update('/api/groups', 'POST', { name, members: chosen.map((entry) => entry.id) }, true)}>Create group</button>
    </> : <>
      <div className="notification-actions">
        {['media', 'saved', 'pinned'].map((view) => <button key={view} className="subtle-button" type="button"
          onClick={() => { onView(view); dialog.current.close() }}>
          {({ media: 'Shared media', saved: 'Saved messages', pinned: 'Pinned messages' })[view]}
        </button>)}
      </div>
      <div className="chat-group-fields">
        <label>Mute group alerts
          <select value={person.muted} disabled={busy} onChange={(event) => update(endpoint + '/settings', 'PATCH', { muted: event.target.value })}>
            <option value="off">Off</option><option value="mentions">Allow mentions only</option><option value="all">Mute all</option>
          </select>
        </label>
        <div className="notification-actions">
          <button type="button" className="subtle-button" disabled={busy} onClick={() => update(endpoint + '/settings', 'PATCH', { pinned: !person.pinned })}>
            {person.pinned ? 'Unpin group' : 'Pin group'}
          </button>
          <button type="button" className="subtle-button" disabled={busy} onClick={() => update(endpoint + '/settings', 'PATCH', { archived: !person.archived })}>
            {person.archived ? 'Unarchive' : 'Archive'}
          </button>
        </div>
      </div>
      {admin && <label className="notification-actions">
        <input type="checkbox" checked={Boolean(person.aiEnabled)} disabled={busy}
          onChange={(event) => manage('ai', { enabled: event.target.checked })} /> Allow @GatherlaneAI
      </label>}
      <h3>Members ({person.members.length})</h3>
      <ul className="chat-group-members">{person.members.map((entry) => <li key={entry.id}>
        <AccountAvatar id={entry.id} name={entry.name} token={token} />
        <a href={'#person/' + entry.id}>{entry.name} · {entry.role}</a>
        {admin && entry.role !== 'owner' && entry.id !== viewerId && (person.role === 'owner' || entry.role === 'member') && (
          <details className="post-menu"><summary aria-label={'Manage ' + entry.name}><span aria-hidden="true">•••</span></summary>
            <div>
              {person.role === 'owner' && <>
                <button type="button" disabled={busy} onClick={() => manage('role', { target: entry.id })}>
                  {entry.role === 'admin' ? 'Remove admin role' : 'Make admin'}
                </button>
                <button type="button" disabled={busy} onClick={() => {
                  if (window.confirm('Transfer group ownership to ' + entry.name + '?')) manage('transfer', { target: entry.id })
                }}>Transfer ownership</button>
              </>}
              <button type="button" disabled={busy} onClick={() => manage('remove', { target: entry.id })}>Remove member</button>
            </div>
          </details>
        )}
      </li>)}</ul>
      {person.role !== 'owner' && <button type="button" className="subtle-button" disabled={busy}
        onClick={async () => {
          if (!window.confirm('Leave this group?')) return
          setBusy(true)
          try { await request(endpoint + '/manage', token, { method: 'PATCH', body: { action: 'leave' } }); onLeave() }
          catch (error) { setError(error.message); setBusy(false) }
        }}>Leave group</button>}
    </>}
  </dialog>
}
