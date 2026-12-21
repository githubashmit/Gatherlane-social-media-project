import { useState } from 'react'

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
