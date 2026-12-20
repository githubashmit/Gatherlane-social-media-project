import { Fragment, useEffect, useRef, useState } from 'react'

async function api(token, path = '', options = {}) {
  const { body, ...rest } = options
  const response = await fetch('/api/ai' + path, {
    ...rest, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  })
  if (response.status === 204) return null
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.message || 'Could not reach Gatherlane AI.')
  return data
}

function Sparkle() {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
    <path d="M12 2.5c0 6.2 3.3 9.5 9.5 9.5-6.2 0-9.5 3.3-9.5 9.5 0-6.2-3.3-9.5-9.5-9.5 6.2 0 9.5-3.3 9.5-9.5Z" />
  </svg>
}

function Answer({ text, citations = [] }) {
  const chars = Array.from(text)
  let cursor = 0
  const parts = []
  for (const [index, citation] of [...citations].sort((a, b) => a.start - b.start).entries()) {
    if (citation.start < cursor || citation.end > chars.length) continue
    parts.push(<Fragment key={index}>{chars.slice(cursor, citation.start).join('')}
      <a href={citation.url} target="_blank" rel="noreferrer" title={citation.title}>
        {chars.slice(citation.start, citation.end).join('') || citation.title}
      </a></Fragment>)
    cursor = citation.end
  }
  return <>{parts}{chars.slice(cursor).join('')}</>
}

const examples = [
  ['Write a caption', 'Help me write a short caption for a Gatherlane post. Ask me what the post is about.'],
  ['Explain a topic', 'Explain how React state works with a simple example.'],
  ['Plan something', 'Help me plan a small get-together with friends.'],
]

export default function AiPanel({ session }) {
  const { token, user } = session
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState(null)
  const [connectionError, setConnectionError] = useState('')
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const [turn, setTurn] = useState(null)
  const [draft, setDraft] = useState('')
  const [sharedText, setSharedText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef(null)
  const launcher = useRef(null)
  const pane = useRef(null)
  const lastInvoker = useRef(null)
  const operation = useRef(null)

  useEffect(() => {
    function launch(event) {
      lastInvoker.current = document.activeElement
      if (event.detail?.text) setSharedText(String(event.detail.text).slice(0, 2000))
      setOpen(true)
    }
    window.addEventListener('gatherlane:open-ai', launch)
    return () => { operation.current?.abort(); window.removeEventListener('gatherlane:open-ai', launch) }
  }, [])

  function close() {
    operation.current?.abort()
    operation.current = null
    setBusy(false)
    setTurn(null)
    setDraft('')
    setSharedText('')
    setProblem('')
    setNotice('')
    setOpen(false)
    requestAnimationFrame(() => {
      const previous = lastInvoker.current
      if (previous?.isConnected) previous.focus()
      else launcher.current?.focus()
    })
  }

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    api(token, '', { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return
      setConnectionError('')
      setStatus(data)
    }).catch((error) => { if (!controller.signal.aborted) setConnectionError(error.message) })
    return () => controller.abort()
  }, [open, token, connectionAttempt])

  function checkConnection() {
    setStatus(null)
    setConnectionError('')
    setConnectionAttempt((attempt) => attempt + 1)
  }

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0
  }, [turn])

  async function send(event, retry) {
    event?.preventDefault()
    const prompt = retry?.prompt ?? draft.trim()
    if (!prompt || operation.current || !status?.available) return
    const payload = { prompt, sharedText: retry?.sharedText ?? sharedText }
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setProblem('')
    setNotice('')
    setTurn(payload)
    if (!retry) {
      setDraft('')
      setSharedText('')
    }
    try {
      const reply = await api(token, '/ask', { method: 'POST', body: payload, signal: controller.signal })
      if (!controller.signal.aborted) setTurn({ ...payload, ...reply })
    } catch (error) {
      if (!controller.signal.aborted) setProblem(error.message)
    } finally {
      if (operation.current === controller) {
        operation.current = null
        setBusy(false)
        input.current?.focus()
      }
    }
  }


  return <>
    {user.preferences?.aiLauncher !== false && <button ref={launcher} type="button" className="ai-launcher"
      onClick={(event) => {
        if (open) close()
        else { lastInvoker.current = event.currentTarget; setOpen(true) }
      }} aria-expanded={open} aria-controls="gatherlane-ai" aria-label="Ask Gatherlane AI">
      <Sparkle /><span>Ask AI</span>
    </button>}
    {open && <aside id="gatherlane-ai" className="dashboard-card ai-panel" aria-label="Gatherlane AI"
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
      <header className="ai-panel-header">
        <span className="ai-icon"><Sparkle /></span>
        <div><h2>Gatherlane AI</h2><p>Web answers by Tavily · No saved history</p></div>
        <button type="button" className="subtle-button ai-close" aria-label="Close AI" onClick={close}>×</button>
      </header>
      <div className="ai-history" ref={pane}>
        {!turn && <div className="ai-empty">
          <span className="ai-icon"><Sparkle /></span>
          <h3>What can I help with?</h3>
          <div className="ai-examples">{examples.map(([title, example]) => <button key={title} type="button" className="subtle-button"
            onClick={() => { setDraft(example); input.current?.focus() }}>{title}</button>)}</div>
        </div>}
        {turn && <article className="ai-turn">
          <p className="ai-prompt">{turn.prompt}</p>
          {turn.sharedText && <blockquote className="ai-shared">{turn.sharedText}</blockquote>}
          {turn.answer ? <div className="ai-answer"><p><Answer text={turn.answer} citations={turn.citations} /></p>
            <button className="ai-copy" type="button" onClick={async () => {
              try { await navigator.clipboard.writeText(turn.answer); setNotice('Answer copied.') }
              catch { setNotice('Could not copy the answer.') }
            }}>Copy answer</button>
          </div> : !busy ? <button type="button" className="subtle-button"
            disabled={busy || !status?.available} onClick={() => send(null, turn)}>Retry answer</button>
            : <p role="status" className="ai-generating">Generating an answer…</p>}
        </article>}
      </div>
      <form className="ai-composer" onSubmit={send}>
        {problem && <p role="alert" className="g-error">{problem}</p>}
        {notice && <p role="status">{notice}</p>}
        {(connectionError || (status && !status.available)) && <div className="ai-context" role="status">
          <p>{connectionError || status?.message || <>AI is disconnected. Add <code>TAVILY_API_KEY</code> to <code>backend/.env</code> and restart the backend.</>}</p>
          <button type="button" className="subtle-button" onClick={checkConnection} disabled={busy}>Check connection</button>
        </div>}
        {!status && !connectionError && <p className="ai-note" role="status">Checking AI connection…</p>}
        {sharedText && <div className="ai-context">
          <span>Text you’re sharing with AI</span><blockquote>{sharedText}</blockquote>
          <button type="button" className="subtle-button" disabled={busy} onClick={() => setSharedText('')}>Remove</button>
        </div>}
        <div className="ai-input">
          <textarea ref={input} rows={2} placeholder="Ask Gatherlane AI…" aria-label="Ask Gatherlane AI a question"
            maxLength={4000} value={draft} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.currentTarget.form.requestSubmit()
              }
            }} />
          <button type="submit" className="primary-button" disabled={!status?.available || connectionError !== '' || busy || !draft.trim()}>
            {busy ? 'Working…' : 'Send'}
          </button>
        </div>
        {status?.available && <p className="ai-note">Tavily searches up to the first 400 characters of your question and any text you choose to share.</p>}
      </form>
    </aside>}
  </>
}
