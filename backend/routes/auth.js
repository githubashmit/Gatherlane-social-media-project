const express = require('express')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const { createHash, randomBytes } = require('node:crypto')
const { verifySecondFactor } = require('../services/twoFactor')
const PendingSignup = require('../models/PendingSignup')
const { normalizeEmail, normalizeUsername } = require('../utils/accountIdentity')
const { newRegistration, setRegistration, registrationFilter, registrationStatus } = require('../services/registration')
const Session = require('../models/Session')
const User = require('../models/User')
const { getLoginLookup, suggestUsernames } = require('../utils/accountIdentity')
const { disconnectSessionSockets } = require('../services/notificationSocket')

const router = express.Router()
const cookieName = 'gatherlane_session'
const sessionDuration = 7 * 24 * 60 * 60 * 1000

function sessionCookie(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || process.env.NODE_ENV === 'production',
    path: '/api/auth',
  }
}

function hashSession(token) {
  return createHash('sha256').update(token).digest('hex')
}

function getSessionHash(req) {
  const cookies = req.get('Cookie') || ''
  const match = cookies.match(/(?:^|;\s*)gatherlane_session=([a-f0-9]{64})(?:;|$)/)
  return match ? hashSession(match[1]) : null
}

function sendSession(res, user, session) {
  const token = jwt.sign({ sid: session.id }, process.env.JWT_SECRET, {
    subject: user.id,
    expiresIn: '1h',
  })

  res.set('Cache-Control', 'no-store').json({
    message: 'Login successful.',
    token,
    user: { id: user.id, name: user.name, email: user.email, preferences: user.preferences },
  })
}

router.get('/username-availability', async (req, res) => {
  const username = normalizeUsername(req.query.username)
  if (!username) return res.status(400).json({ message: 'Choose a valid username.' })
  res.set('Cache-Control', 'no-store').json({ available: !(await User.exists({ username })) })
})

router.get('/username-suggestions', async (req, res) => {
  const name = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 80) : ''

  if (!name) return res.status(400).json({ message: 'Enter a display name for suggestions.' })

  try {
    res.set('Cache-Control', 'no-store').json({ usernames: await suggestUsernames(User, name) })
  } catch {
    res.status(500).json({ message: 'Could not suggest usernames.' })
  }
})

async function resumeRegistration(req, res, lookup, password, user) {
  const now = new Date()
  const credentials = lookup.email ? { email: lookup.email } : lookup.username ? { username: lookup.username } : null
  if (!credentials) return false
  let item = user
    ? await PendingSignup.findOne({ email: user.email, existingUserId: user.id, expiresAt: { $gt: now } })
    : await PendingSignup.findOne({ ...credentials, expiresAt: { $gt: now } })
  if (!user && (!item || !(await bcrypt.compare(password, item.passwordHash)))) return false

  const currentCookie = registrationFilter(req)
  if (!item || currentCookie?.challengeHash !== item.challengeHash) {
    const registration = newRegistration()
    if (item) {
      item = await PendingSignup.findOneAndUpdate(
        { _id: item.id, challengeHash: item.challengeHash, expiresAt: { $gt: now } },
        { $set: { challengeHash: registration.challengeHash }, $unset: { codeHash: 1, otpExpiresAt: 1 } },
        { returnDocument: 'after' },
      )
    } else if (user) {
      const email = normalizeEmail(user.email)
      if (!email) return false
      item = await PendingSignup.findOneAndUpdate({ email }, {
        $set: { email, name: user.name, username: normalizeUsername(user.username) || 'member_' + user.id.slice(-10),
          existingUserId: user.id, passwordHash: user.passwordHash, challengeHash: registration.challengeHash,
          expiresAt: registration.expiresAt, attempts: 0 },
        $unset: { codeHash: 1, otpExpiresAt: 1 },
      }, { upsert: true, returnDocument: 'after' })
    }
    if (!item) return false
    setRegistration(req, res, registration.token, item.expiresAt)
  }
  res.status(403).json({ ...registrationStatus(item, 'Verify your email to finish signing up.'), code: 'EMAIL_VERIFICATION_REQUIRED' })
  return true
}

router.post('/login', async (req, res) => {
  const { identifier, email, password, code } = req.body ?? {}
  const lookup = getLoginLookup(identifier ?? email)

  if (
    !lookup ||
    typeof password !== 'string' ||
    !password ||
    Buffer.byteLength(password) > 72
  ) {
    return res.status(400).json({ message: 'Enter a valid email, username, or mobile number and your password.' })
  }

  try {
    const user = await User.findOne(lookup).select('+twoFactor')

    if (!user) {
      if (await resumeRegistration(req, res, lookup, password)) return
      return res.status(401).json({ message: 'Login details are incorrect.' })
    }
    if (!(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ message: 'Login details are incorrect.' })
    if (user.email ? !user.emailVerifiedAt : !user.mobileVerifiedAt) {
      if (await resumeRegistration(req, res, lookup, password, user)) return
      return res.status(403).json({ message: 'You need a verified email address to log in.' })
    }

    if (!(await verifySecondFactor(User, user, typeof code === 'string' ? code.trim() : code))) {
      return res.status(401).json({ code: 'TWO_FACTOR_REQUIRED', message: 'Enter your authenticator or recovery code.' })
    }
    const sessionToken = randomBytes(32).toString('hex')
    const session = await User.db.transaction(async (transaction) => {
      const result = await User.updateOne(
        { _id: user._id, passwordHash: user.passwordHash, 'twoFactor.encrypted': user.twoFactor?.encrypted ?? null },
        { $currentDate: { lastLoginAt: true }, $unset: { deactivatedAt: 1 } },
        { session: transaction, timestamps: false }
      )

      if (!result.matchedCount) return null

      const [created] = await Session.create([{
        tokenHash: hashSession(sessionToken),
        userId: user._id, createdAt: new Date(), lastSeenAt: new Date(),
        device: (req.get('User-Agent') ?? '').slice(0, 240),
        expiresAt: new Date(Date.now() + sessionDuration),
      }], { session: transaction })
      return created
    })

    if (!session) return res.status(401).json({ message: 'Login details are incorrect.' })

    res.cookie(cookieName, sessionToken, { ...sessionCookie(req), maxAge: sessionDuration })
    sendSession(res, user, session)
  } catch {
    res.status(500).json({ message: 'Could not log in.' })
  }
})

router.get('/session', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const tokenHash = getSessionHash(req)

  if (!tokenHash) return res.status(401).json({ message: 'Please log in.' })

  try {
    const session = await Session.findOne({ tokenHash, expiresAt: { $gt: new Date() } })
    const user = session && await User.findOne({ _id: session.userId, deactivatedAt: null }).select('name email emailVerifiedAt mobileVerifiedAt preferences')

    if (!user || (user.email ? !user.emailVerifiedAt : !user.mobileVerifiedAt)) {
      res.clearCookie(cookieName, sessionCookie(req))
      return res.status(401).json({ message: 'Your session expired. Please log in.' })
    }

    if (!session.lastSeenAt || Date.now() - session.lastSeenAt.getTime() > 300000) {
      await Session.updateOne({ _id: session._id }, { $set: { lastSeenAt: new Date() } })
    }
    sendSession(res, user, session)
  } catch {
    res.status(500).json({ message: 'Could not restore your session.' })
  }
})

router.post('/logout', async (req, res) => {
  try {
    const tokenHash = getSessionHash(req)
    const session = tokenHash && await Session.findOneAndDelete({ tokenHash })
    if (session) disconnectSessionSockets(session.id)
    res.clearCookie(cookieName, sessionCookie(req))
    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not log out. Try again.' })
  }
})

module.exports = router
