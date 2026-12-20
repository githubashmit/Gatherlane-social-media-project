import { useEffect, useId, useRef, useState } from 'react'
import { UsernameField } from './AccountVerification.jsx'

function PasswordField({ label, value, onChange, autoComplete, minLength }) {
  const inputId = useId()
  const [visible, setVisible] = useState(false)

  return (
    <div>
      <label htmlFor={inputId} className="block">{label}</label>
      <div className="relative mt-1">
        <input
          id={inputId}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          minLength={minLength}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="block w-full rounded-xl border border-slate-300 py-2 pl-3 pr-12"
        />
        <button
          type="button"
          aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
          aria-controls={inputId}
          onClick={() => setVisible((current) => !current)}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-xl text-slate-600 hover:bg-slate-100"
        >
          <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" />
            <circle cx="12" cy="12" r="2.5" />
            {!visible && <path d="M4 3l16 18" />}
          </svg>
        </button>
      </div>
    </div>
  )
}

function CodeInput({ digits, onChange, disabled }) {
  const inputs = useRef([])
  function fill(index, value) {
    const pasted = value.replace(/\D/g, '').slice(0, 6)
    const start = pasted.length === 6 ? 0 : index
    const next = [...digits]
    if (!pasted) next[index] = ''
    else Array.from(pasted).slice(0, 6 - start).forEach((digit, offset) => { next[start + offset] = digit })
    onChange(next)
    if (pasted) inputs.current[Math.min(start + pasted.length, 5)]?.focus()
  }

  return <div className="auth-otp" role="group" aria-label="Six-digit verification code"
    onPaste={(event) => { event.preventDefault(); fill(0, event.clipboardData.getData('text')) }}>
    {digits.map((digit, index) => <input key={index} ref={(element) => { inputs.current[index] = element }}
      aria-label={'Digit ' + (index + 1)} autoFocus={index === 0} inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'}
      value={digit} disabled={disabled} onFocus={(event) => event.target.select()}
      onChange={(event) => fill(index, event.target.value)}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowLeft' || (event.key === 'Backspace' && !digit) ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!step || !inputs.current[index + step]) return
        event.preventDefault()
        if (event.key === 'Backspace') fill(index + step, '')
        inputs.current[index + step].focus()
      }} />)}
  </div>
}

const emptyCode = () => Array(6).fill('')
const titles = {
  login: 'Log in to Gatherlane', signup: 'Create your Gatherlane account',
  verify: 'Verify your email', forgot: 'Forgotten password?', reset: 'Choose a new password',
}
const actions = {
  login: 'Log in', signup: 'Send verification code', verify: 'Verify email',
  forgot: 'Send reset link', reset: 'Set new password',
}

export default function AuthForm({ email, setEmail, authError, setAuthError, onLogin, resetToken, onReset }) {
  const [mode, setMode] = useState('login')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [availability, setAvailability] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [secondFactor, setSecondFactor] = useState(false)
  const [loginCode, setLoginCode] = useState('')
  const [recoveryEmail, setRecoveryEmail] = useState('')
  const [digits, setDigits] = useState(emptyCode)
  const [registration, setRegistration] = useState(null)
  const [changeEmail, setChangeEmail] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(Date.now)
  const screen = resetToken ? 'reset' : mode
  const retryIn = Math.max(0, Math.ceil(((registration?.resendAt ?? 0) - now) / 1000))
  const codeTime = registration?.hasCode ? Math.max(0, Math.ceil((Date.parse(registration.otpExpiresAt) - now) / 1000) || 0) : 0
  const registrationDeadline = Date.parse(registration?.expiresAt)
  const userNavigated = useRef(false)

  function show(nextMode) {
    userNavigated.current = true
    setMode(nextMode)
    setPassword('')
    setConfirmation('')
    setSecondFactor(false)
    setLoginCode('')
    setChangeEmail(false)
    setAuthError('')
    setNotice('')
  }

  function applyRegistration(data) {
    const time = Date.now()
    setNow(time)
    setRegistration((previous) => ({
      ...previous, ...data, resendAt: time + (data.retryAfter ?? 0) * 1000,
    }))
    setMode('verify')
  }

  useEffect(() => {
    if (resetToken) return
    const controller = new AbortController()
    fetch('/api/auth/verification-status', { signal: controller.signal }).then((response) => response.json())
      .then((data) => {
        if (!controller.signal.aborted && !userNavigated.current && data.pending) applyRegistration(data)
      }).catch(() => {})
    return () => controller.abort()
  }, [resetToken])

  useEffect(() => {
    if (screen !== 'verify') return
    const timer = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= registrationDeadline && !busy) {
        setRegistration(null)
        setDigits(emptyCode())
        setPassword('')
        setConfirmation('')
        setChangeEmail(false)
        setNotice('')
        setMode('signup')
        setAuthError('Your verification window expired. Submit the form again to get a new code.')
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [screen, registrationDeadline, busy])

  useEffect(() => {
    if (screen !== 'signup' || !/^[a-z0-9_][a-z0-9_.]{2,29}$/i.test(username.trim())) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/auth/username-availability?username=' + encodeURIComponent(username), { signal: controller.signal })
        const data = await response.json()
        if (!controller.signal.aborted && response.ok) setAvailability(data.available ? 'available' : 'taken')
      } catch { /* signup validates the username again */ }
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [screen, username])

  async function action(path, body, method = 'POST') {
    const response = await fetch('/api/auth/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    return { ok: response.ok, data: await response.json() }
  }

  async function resend() {
    if (busy || retryIn) return
    setBusy(true)
    setAuthError('')
    setNotice('')
    setDigits(emptyCode())
    try {
      const { ok, data } = await action('resend-email-otp', {})
      if (data.pending) applyRegistration(data)
      if (ok) setNotice(data.message)
      else setAuthError(data.message)
    } catch { setAuthError('Could not connect to Gatherlane. Try again.') }
    finally { setBusy(false) }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    userNavigated.current = true
    setAuthError('')
    setNotice('')
    if ((screen === 'signup' || screen === 'reset') && password !== confirmation) {
      setAuthError('Enter the same password in both fields.')
      return
    }
    const paths = { login: 'login', signup: 'register', verify: 'verify-email-otp', forgot: 'forgot-password', reset: 'reset-password' }
    const values = {
      login: { identifier: email, password, code: loginCode },
      signup: { name, email, username, password, confirmPassword: confirmation },
      verify: { code: digits.join('') },
      forgot: { email: recoveryEmail },
      reset: { token: resetToken, password },
    }

    setBusy(true)
    try {
      const { ok, data } = changeEmail && screen === 'verify'
        ? await action('register/email', { email: newEmail }, 'PATCH')
        : await action(paths[screen], values[screen])
      if (data.pending) {
        applyRegistration(data)
        setDigits(emptyCode())
        if (ok || data.code === 'EMAIL_VERIFICATION_REQUIRED') setChangeEmail(false)
        if (data.destination && data.destination !== registration?.destination) setChangeEmail(false)
        if (ok || data.code === 'EMAIL_VERIFICATION_REQUIRED') setNotice(data.message)
        else setAuthError(data.message)
        return
      }
      if (!ok) {
        if (data.code === 'TWO_FACTOR_REQUIRED') setSecondFactor(true)
        setAuthError(data.message || 'Could not submit the form.')
        return
      }
      if (screen === 'login') {
        onLogin({ token: data.token, user: data.user })
      } else if (screen === 'verify') {
        setEmail(data.email)
        setRegistration(null)
        setDigits(emptyCode())
        show('login')
        setNotice(data.message)
      } else if (screen === 'reset') {
        show('login')
        onReset()
        setNotice(data.message)
      } else setNotice(data.message)
    } catch { setAuthError('Could not connect to Gatherlane. Try again.') }
    finally { setBusy(false) }
  }

  return <form onSubmit={submit} className="space-y-4">
    <h2 className="text-xl font-bold">{titles[screen]}</h2>

    {screen === 'signup' && <label className="block">Full name
      <input required autoComplete="name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)}
        className="mt-1 block w-full rounded border border-slate-300 p-2" />
    </label>}
    {(screen === 'login' || screen === 'signup') && <label className="block">
      {screen === 'signup' ? 'Email address' : 'Email address or username'}
      <input required type={screen === 'signup' ? 'email' : 'text'} autoComplete={screen === 'signup' ? 'email' : 'username'}
        autoCapitalize="none" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)}
        className="mt-1 block w-full rounded border border-slate-300 p-2" />
    </label>}
    {screen === 'signup' && <>
      <UsernameField value={username} name={name} disabled={busy} onChange={(value) => { setUsername(value); setAvailability('') }} />
      {availability && <p role="status" className="text-sm">{availability === 'available' ? 'Username is available.' : 'Username is already in use.'}</p>}
      <p className="text-sm">Use at least 8 characters with an uppercase letter, a lowercase letter, and a number.</p>
    </>}
    {screen === 'verify' && <>
      <p className="auth-verification-step">Step 2 of 2 · Email verification</p>
      <p>Finish signup by verifying <strong>{registration?.destination}</strong>.</p>
      {changeEmail ? <label className="block">New email address
        <input type="email" required autoComplete="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)}
          className="mt-1 block w-full rounded border border-slate-300 p-2" />
      </label> : <>
        <CodeInput digits={digits} onChange={setDigits} disabled={busy} />
        {codeTime > 0 ? <p className="text-sm">Code expires in {Math.floor(codeTime / 60)}:{String(codeTime % 60).padStart(2, '0')}.</p> :
          <p className="text-sm">Request a new code to continue.</p>}
      </>}
    </>}
    {screen === 'forgot' && <label className="block">Account email address
      <input type="email" autoComplete="email" required value={recoveryEmail} onChange={(event) => setRecoveryEmail(event.target.value)}
        className="mt-1 block w-full rounded border border-slate-300 p-2" />
    </label>}
    {screen !== 'forgot' && screen !== 'verify' && <PasswordField key={screen}
      label={screen === 'reset' ? 'New password' : 'Password'}
      autoComplete={screen === 'login' ? 'current-password' : 'new-password'}
      minLength={screen === 'login' ? undefined : 8} value={password} onChange={setPassword} />}
    {['signup', 'reset'].includes(screen) && <PasswordField label="Confirm password" autoComplete="new-password"
      minLength={8} value={confirmation} onChange={setConfirmation} />}
    {screen === 'login' && secondFactor && <label className="block">Authenticator or recovery code
      <input className="mt-1 block w-full rounded border p-2" value={loginCode}
        onChange={(event) => setLoginCode(event.target.value)} maxLength={16} required autoComplete="one-time-code" />
    </label>}

    {notice && <p role="status">{notice}</p>}
    {authError && <p role="alert">{authError}</p>}

    <button type="submit" disabled={busy || (screen === 'signup' && availability === 'taken') ||
      (screen === 'verify' && (changeEmail ? retryIn > 0 : digits.join('').length !== 6 || !codeTime))}
      className="w-full rounded-full bg-slate-900 px-4 py-2.5 font-semibold text-white disabled:opacity-50">
      {busy ? 'Please wait…' : changeEmail && screen === 'verify' ? 'Send code to new address' : actions[screen]}
    </button>
    <div className="flex flex-wrap justify-between gap-3 text-sm">
      {screen === 'verify' && <>
        {!changeEmail && <button type="button" disabled={busy || retryIn > 0} className="text-blue-700 underline"
          onClick={resend}>{retryIn ? 'Resend in ' + retryIn + 's' : 'Resend code'}</button>}
        <button type="button" disabled={busy} className="text-blue-700 underline" onClick={() => {
          setChangeEmail(!changeEmail); setAuthError(''); setNotice('')
        }}>{changeEmail ? 'Back to code' : 'Change email'}</button>
      </>}
      {screen === 'login' ? <>
        <button type="button" disabled={busy} className="text-blue-700 underline" onClick={() => {
          setRecoveryEmail(email.includes('@') && !email.startsWith('@') ? email : '')
          show('forgot')
        }}>Forgotten password?</button>
        <button type="button" disabled={busy} className="text-blue-700 underline" onClick={() => show('signup')}>Create an account</button>
      </> : <button type="button" disabled={busy} className="text-blue-700 underline"
        onClick={() => { if (screen === 'reset') onReset(); show('login') }}>Back to log in</button>}
    </div>
  </form>
}
