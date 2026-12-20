import { useEffect, useState } from 'react'

export function UsernameField({ value, name, onChange, disabled, optional = false }) {
  const [suggestions, setSuggestions] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function suggest() {
    if (!name.trim() || loading || disabled) return
    setLoading(true)
    setError('')
    setSuggestions([])

    try {
      const query = new URLSearchParams({ name })
      const response = await fetch('/api/auth/username-suggestions?' + query)
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Could not suggest usernames.')
      setSuggestions(data.usernames)
      if (data.usernames.length === 0) setError('No suggestions available. Try a different display name.')
    } catch (error) {
      setError(error.message || 'Could not suggest usernames.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-2">
      <label className="block">
        Username{optional ? ' (optional)' : ''}
        <input
          autoComplete="username"
          autoCapitalize="none"
          maxLength={30}
          required={!optional}
          value={value ?? ''}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="mt-1 block w-full rounded border border-slate-300 p-2"
        />
      </label>

      <button
        type="button"
        disabled={disabled || loading || !name.trim()}
        onClick={suggest}
        className="text-sm text-blue-700 underline disabled:opacity-50"
      >
        {loading ? 'Finding usernames…' : 'Suggest usernames'}
      </button>

      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Suggested usernames">
          {suggestions.map((item) => (
            <button
              type="button"
              key={item}
              disabled={disabled}
              onClick={() => onChange(item)}
              className="rounded-full border border-slate-300 px-2.5 py-1 text-sm aria-pressed:bg-violet-100"
              aria-pressed={value === item}
            >
              @{item}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-sm">{error}</p>}
    </div>
  )
}

function VerificationRow({ channel, label, destination, verified, token, onVerified }) {
  const [code, setCode] = useState('')
  const [requested, setRequested] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000))

  useEffect(() => {
    if (!resendAt) return
    const interval = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= resendAt) clearInterval(interval)
    }, 1000)
    return () => clearInterval(interval)
  }, [resendAt])

  async function request(action) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')

    try {
      const response = await fetch('/api/users/me/verification/' + channel + '/' + action, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(action === 'check' ? { code } : {}),
      })
      const data = await response.json()

      if (!response.ok) {
        setError(data.message || 'Could not verify your contact information.')
        return
      }

      if (data.verified) onVerified(channel, destination)
      else {
        const time = Date.now()
        setNow(time)
        setResendAt(time + 60000)
        setRequested(true)
        setCode('')
        setNotice(data.message)
      }
    } catch {
      setError('Could not connect to Gatherlane. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-2" aria-label={label + ' verification'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{label}</h3>
          <p className="wrap-anywhere text-sm text-slate-600">{destination || (channel === 'email' ? 'No email saved. Add one in Settings.' : 'No number saved')}</p>
        </div>
        <span className={verified
          ? 'rounded-full bg-teal-100 px-3 py-1 text-sm font-medium text-teal-900'
          : 'rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-900'}>
          {verified ? 'Verified' : 'Not verified'}
        </span>
      </div>
      {!verified && destination && (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault()
          request(requested ? 'check' : 'send')
        }}>
          {requested && (
            <label className="block text-sm">
              {label} verification code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                required
                minLength={channel === 'email' ? 6 : 4}
                maxLength={channel === 'email' ? 6 : 10}
                pattern="[0-9]+"
                onChange={(event) => setCode(event.target.value)}
                className="mt-1 block w-full rounded border border-slate-300 p-2"
              />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="g-quiet disabled:opacity-50">
              {busy ? 'Please wait…' : requested ? 'Verify code' : channel === 'email' ? 'Send email code' : 'Send SMS code'}
            </button>
            {requested && (
              <button type="button" onClick={() => request('send')} disabled={busy || remaining > 0} className="g-quiet disabled:opacity-50">
                {remaining ? 'Resend in ' + remaining + 's' : 'Resend code'}
              </button>
            )}
          </div>
        </form>
      )}
      {!verified && notice && <p role="status" className="text-sm">{notice}</p>}
      {!verified && error && <p role="alert" className="text-sm">{error}</p>}
    </section>
  )
}

export default function AccountVerification({ profile, onVerified, token }) {
  return (
    <section className="g-card space-y-4 p-4" aria-label="Account verification">
      <h2 className="text-lg font-bold">Account verification</h2>
      <VerificationRow
        key={profile.email}
        channel="email"
        label="Email"
        destination={profile.email}
        verified={profile.emailVerified}
        onVerified={onVerified}
        token={token}
      />
    </section>
  )
}
