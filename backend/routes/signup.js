const express = require('express')
const bcrypt = require('bcryptjs')
const PendingSignup = require('../models/PendingSignup')
const User = require('../models/User')
const { emailEnabled } = require('../services/email')
const { recordNotification } = require('../services/notificationEvents')
const { normalizeEmail, normalizeUsername, isValidPassword } = require('../utils/accountIdentity')
const {
  setRegistration, clearRegistration, registrationFilter, newRegistration, registrationStatus,
  allowSend, issueCode, otpHash, maxAttempts,
} = require('../services/registration')

const router = express.Router()
const invalid = { message: 'That code is incorrect, expired, or has reached its attempt limit.' }
const missing = { message: 'This signup has expired. Start a new registration.' }

function clash(error) {
  return error.keyPattern?.username ? 'That username is taken.' : 'That email address is already in use.'
}

async function getPending(req) {
  const filter = registrationFilter(req)
  return filter ? PendingSignup.findOne(filter) : null
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

router.post('/register', async (req, res) => {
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
  if (!emailEnabled()) return res.status(503).json({ message: 'Signup email delivery is not configured yet. Contact the site owner.' })
  if (!allowSend(req.ip)) return res.status(429).json({ message: 'Too many requests. Try again in ten minutes.', retryAfter: 600 })

  try {
    const existing = await User.findOne({ $or: [{ email: cleanEmail }, { username: cleanUsername }] }).select('username')
    if (existing) return res.status(409).json({ message: clash({ keyPattern: { username: existing.username === cleanUsername } }) })
    const passwordHash = await bcrypt.hash(password, 12)
    const registration = newRegistration()
    const now = new Date()
    const previous = await PendingSignup.findOne({ email: cleanEmail, expiresAt: { $gt: now } })
    if (previous) return res.status(409).json({ message: 'Registration is in progress. Log in with your signup email and password to resume.' })
    const item = await PendingSignup.findOneAndUpdate(
      { email: cleanEmail, expiresAt: { $lte: now } },
      { $set: { email: cleanEmail, username: cleanUsername, name: cleanName, passwordHash,
        challengeHash: registration.challengeHash, expiresAt: registration.expiresAt, attempts: 0 },
        $unset: { existingUserId: 1, sentAt: 1, codeHash: 1, otpExpiresAt: 1 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false },
    )
    setRegistration(req, res, registration.token, registration.expiresAt)
    await respondWithCode(req, res, item, cleanEmail, true)
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Registration is already in progress for this email.' })
    throw error
  }
})

router.get('/verification-status', async (req, res) => {
  const item = await getPending(req)
  if (!item) {
    clearRegistration(req, res)
    return res.json({ pending: false })
  }
  res.json(registrationStatus(item))
})

async function respondWithCode(req, res, item, email, alreadyRated = false) {
  if (!emailEnabled()) return res.status(503).json({ pending: true, message: 'Email delivery is not configured yet.' })
  if (!alreadyRated && !allowSend(req.ip)) {
    return res.status(429).json({ pending: true, retryAfter: 600, message: 'Too many requests. Try again in ten minutes.' })
  }
  const result = await issueCode({ _id: item.id, challengeHash: item.challengeHash, expiresAt: { $gt: new Date() } }, item, email)
  if (!result) {
    const latest = await getPending(req)
    return latest ? res.status(429).json(registrationStatus(latest, 'Wait before requesting another code.')) :
      res.status(400).json(missing)
  }
  if (!result.delivered) return res.status(502).json({ ...registrationStatus(result.item, 'Could not send the email. Try again after the countdown.'), hasCode: false })
  res.status(202).json(registrationStatus(result.item, 'Enter the six-digit code sent to your email.'))
}

router.post(['/send-email-otp', '/resend-email-otp'], async (req, res) => {
  const item = await getPending(req)
  if (!item) return res.status(400).json(missing)
  await respondWithCode(req, res, item, item.email)
})

router.patch('/register/email', async (req, res) => {
  const item = await getPending(req)
  if (!item) return res.status(400).json(missing)
  if (item.existingUserId) return res.status(409).json({ message: 'Verify the email already on this account.' })
  const email = normalizeEmail(req.body?.email)
  if (!email || email === item.email) return res.status(400).json({ message: 'Enter a different valid email address.' })
  if (await User.exists({ email })) return res.status(409).json({ message: 'That email address is already in use.' })
  try {
    await respondWithCode(req, res, item, email)
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Registration is already in progress for that email.' })
    throw error
  }
})

router.post(['/register/verify', '/verify-email-otp'], async (req, res) => {
  const { code } = req.body ?? {}
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return res.status(400).json({ message: 'Enter the six-digit email code.' })
  const filter = registrationFilter(req)
  if (!filter) return res.status(400).json(missing)
  const active = { ...filter, otpExpiresAt: { $gt: new Date() }, attempts: { $lt: maxAttempts } }
  const correct = otpHash(filter.challengeHash, code)
  try {
    const user = await User.db.transaction(async (session) => {
      const pending = await PendingSignup.findOneAndDelete({ ...active, codeHash: correct }, { session })
      if (!pending) return null
      let created
      if (pending.existingUserId) {
        created = await User.findOneAndUpdate({ _id: pending.existingUserId, email: pending.email,
          passwordHash: pending.passwordHash, emailVerifiedAt: null },
        { $set: { emailVerifiedAt: new Date() }, $unset: { emailCodeHash: 1, emailCodeExpiresAt: 1, emailCodeAttempts: 1 } },
        { session, returnDocument: 'after' })
        if (!created) return null
      } else {
        [created] = await User.create([{
          name: pending.name, username: pending.username, email: pending.email,
          passwordHash: pending.passwordHash, emailVerifiedAt: new Date(),
        }], { session })
      }
      await recordNotification({ type: 'system', recipientId: created.id, actorId: created.id,
        eventKey: 'email-verified', detail: 'Your email address was verified.' }, session)
      return created
    })
    if (!user) {
      await PendingSignup.updateOne({ ...active, codeHash: { $exists: true, $ne: correct } }, { $inc: { attempts: 1 } })
      return res.status(400).json(invalid)
    }
    clearRegistration(req, res)
    res.status(201).json({ email: user.email, username: user.username, message: 'Your email has been successfully verified. Welcome to Gatherlane!' })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: clash(error) })
    throw error
  }
})

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  res.status(500).json({ message: 'Could not complete email verification. Try again.' })
})

module.exports = router
