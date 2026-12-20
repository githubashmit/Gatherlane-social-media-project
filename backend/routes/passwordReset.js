const { recordNotification } = require('../services/notificationEvents')
const express = require('express')
const bcrypt = require('bcryptjs')
const { emailEnabled, sendEmail } = require('../services/email')
const { randomBytes, createHash } = require('node:crypto')
const User = require('../models/User')
const Session = require('../models/Session')
const { normalizeEmail, isValidPassword } = require('../utils/accountIdentity')
const { disconnectAccountSockets } = require('../services/notificationSocket')

const router = express.Router()
const resetLifetime = 30 * 60 * 1000
const confirmation = 'If an account uses that email, a password reset link will be sent.'

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

function resetLink(token) {
  const url = new URL(process.env.CLIENT_URL || process.env.APP_URL || 'http://localhost:5173')
  if (!['http:', 'https:'].includes(url.protocol) ||
      (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')) {
    throw new Error('Invalid app URL.')
  }

  url.search = ''
  url.hash = 'reset-password=' + token
  return url.href
}

async function sendResetMail(user, link, tokenHash) {
  try {
    await sendEmail({
      to: user.email,
      subject: 'Reset your Gatherlane password',
      text: 'Open this link within 30 minutes to choose a new password:\n\n' + link,
    })
  } catch {
    console.error('Could not deliver a password reset email.')
    await User.updateOne(
      { _id: user._id, passwordResetHash: tokenHash },
      { $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 } }
    ).catch(() => {})
  }
}

router.post('/forgot-password', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const email = normalizeEmail(req.body?.email)

  if (!email) return res.status(400).json({ message: 'Enter a valid email address.' })

  if (!emailEnabled() ||
      (process.env.NODE_ENV === 'production' && !(process.env.CLIENT_URL || process.env.APP_URL))) {
    return res.status(503).json({ message: 'Password reset email is not configured yet.' })
  }

  try {
    const token = randomBytes(32).toString('hex')
    const tokenHash = hashToken(token)
    const link = resetLink(token)
    const now = new Date()

    const user = await User.findOneAndUpdate(
      {
        email,
        emailVerifiedAt: { $type: 'date' },
        $or: [
          { passwordResetRequestedAt: { $exists: false } },
          { passwordResetRequestedAt: { $lte: new Date(now.getTime() - 60_000) } },
        ],
      },
      {
        $set: {
          passwordResetHash: tokenHash,
          passwordResetExpiresAt: new Date(now.getTime() + resetLifetime),
          passwordResetRequestedAt: now,
        },
      }
    ).select('email')

    res.status(202).json({ message: confirmation })
    if (user) void sendResetMail(user, link, tokenHash)
  } catch {
    res.status(500).json({ message: 'Could not request a password reset. Try again.' })
  }
})

router.post('/reset-password', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const { token, password } = req.body ?? {}

  if (!isValidPassword(password)) {
    return res.status(400).json({ message: 'Use at least 8 characters and at most 72 bytes for your password.' })
  }

  const invalidLink = { message: 'This link is invalid or expired. Request a new password reset.' }
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    return res.status(400).json(invalidLink)
  }

  const tokenHash = hashToken(token)
  const validToken = () => ({
    passwordResetHash: tokenHash,
    passwordResetExpiresAt: { $gt: new Date() },
  })

  try {
    if (!(await User.exists(validToken()))) return res.status(400).json(invalidLink)

    const passwordHash = await bcrypt.hash(password, 12)
    const userId = await User.db.transaction(async (session) => {
      const user = await User.findOneAndUpdate(
        validToken(),
        {
          $set: { passwordHash },
          $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1, phoneRecovery: 1 },
        },
        { session }
      ).select('_id')

      if (!user) return null
      await recordNotification({ type: 'system', recipientId: user.id, actorId: user.id,
        eventKey: 'password-reset:' + tokenHash, detail: 'Your account password was changed.' }, session)
      await Session.deleteMany({ userId: user._id }, { session })
      return user.id
    })

    if (!userId) return res.status(400).json(invalidLink)

    disconnectAccountSockets(userId)
    res.clearCookie('gatherlane_session', {
      path: '/api/auth',
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure || process.env.NODE_ENV === 'production',
    })
    res.json({ message: 'Password updated. Log in with your new password.' })
  } catch {
    res.status(500).json({ message: 'Could not reset your password. Try again.' })
  }
})

module.exports = router
