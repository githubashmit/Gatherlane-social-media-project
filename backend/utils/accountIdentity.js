const { randomInt } = require('node:crypto')

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

function normalizeUsername(value) {
  if (typeof value !== 'string') return null
  const username = value.trim().toLowerCase().replace(/^@/, '')
  return /^[a-z0-9_][a-z0-9_.]{2,29}$/.test(username) ? username : null
}

function normalizeMobile(value) {
  if (typeof value !== 'string') return null
  const mobile = value.trim().replace(/[\s().-]/g, '')
  return /^\+[1-9]\d{7,14}$/.test(mobile) ? mobile : null
}

function getLoginLookup(value) {
  if (typeof value !== 'string' || value.length > 254) return null
  const identifier = value.trim()

  if (identifier.startsWith('+')) {
    const mobile = normalizeMobile(identifier)
    return mobile ? { verifiedMobile: mobile, mobileVerifiedAt: { $type: 'date' } } : null
  }

  if (identifier.includes('@') && !identifier.startsWith('@')) {
    const email = normalizeEmail(identifier)
    return email ? { email } : null
  }

  const username = normalizeUsername(identifier)
  return username ? { username } : null
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 8 && Buffer.byteLength(password) <= 72
}

async function suggestUsernames(User, name) {
  const base = name.toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9_.\s-]/g, '').trim().replace(/[\s.-]+/g, '.')
    .replace(/^\.+|\.+$/g, '').slice(0, 20)
  const stem = base.length >= 3 ? base : (base || 'member') + '_lane'
  const options = new Set([stem, stem.replace(/\./g, '_'), stem + '.lane'])

  while (options.size < 12) {
    options.add(stem + randomInt(100, 10000))
  }

  const usernames = [...options]
  const taken = await User.distinct('username', { username: { $in: usernames } })
  return usernames.filter((username) => !taken.includes(username)).slice(0, 5)
}

module.exports = {
  normalizeEmail, normalizeUsername, normalizeMobile, getLoginLookup, isValidPassword, suggestUsernames,
}
