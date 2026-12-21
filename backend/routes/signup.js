const express = require('express')
const bcrypt = require('bcryptjs')
const User = require('../models/User')
const { normalizeEmail, normalizeUsername, isValidPassword } = require('../utils/accountIdentity')

const router = express.Router()
const attempts = new Map()

function allowSignup(ip) {
  const now = Date.now()
  for (const [key, window] of attempts) if (window.until <= now) attempts.delete(key)
  if (attempts.size >= 10000 && !attempts.has(ip)) return false
  const window = attempts.get(ip) ?? { count: 0, until: now + 600000 }
  if (window.count >= 12) return false
  window.count += 1
  attempts.set(ip, window)
  return true
}

router.post('/register', async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  const { name, email, username, password, confirmPassword } = req.body ?? {}
  const cleanName = typeof name === 'string' ? name.trim() : ''
  const cleanEmail = normalizeEmail(email)
  const cleanUsername = normalizeUsername(username)
  if (!cleanName || cleanName.length > 80 || !cleanEmail || !cleanUsername) {
    return res.status(400).json({ message: 'Enter a full name, valid email and username of 3–30 characters.' })
  }
  if (!isValidPassword(password) || !/[a-z]/.test(password) || !/[A-Z]/.test(password) ||
      !/[0-9]/.test(password) || password !== confirmPassword) {
    return res.status(400).json({ message: 'Use at least 8 characters with uppercase, lowercase and a number. Both passwords must match.' })
  }
  if (!allowSignup(req.ip)) return res.status(429).json({ message: 'Too many requests. Try again in ten minutes.' })

  try {
    const passwordHash = await bcrypt.hash(password, 12)
    const user = await User.create({ name: cleanName, email: cleanEmail, username: cleanUsername, passwordHash })
    res.status(201).json({ email: user.email, username: user.username, message: 'Account created. You can log in now.' })
  } catch (error) {
    if (error.code === 11000) {
      const message = error.keyPattern?.username ? 'That username is taken.' : 'That email address is already in use.'
      return res.status(409).json({ message })
    }
    res.status(500).json({ message: 'Could not create your account. Try again.' })
  }
})

module.exports = router
