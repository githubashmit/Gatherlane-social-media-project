const { recordNotification } = require('../services/notificationEvents')
const { notifyInboxChanged } = require('../services/notificationSocket')
const express = require('express')
const { emailEnabled, sendEmail } = require('../services/email')
const { createHmac, randomInt } = require('node:crypto')
const User = require('../models/User')
const requireLogin = require('../middleware/requireLogin')

const router = express.Router()
const cooldown = 60_000
const lifetime = 10 * 60_000

router.use(requireLogin, (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

function digestEmailCode(userId, code) {
  return createHmac('sha256', process.env.JWT_SECRET)
    .update('email-verification:' + userId + ':' + code)
    .digest('hex')
}

router.post('/email/send', async (req, res) => {
  if (!emailEnabled()) {
    return res.status(503).json({ message: 'Email verification delivery is not configured yet.' })
  }

  const code = String(randomInt(1_000_000)).padStart(6, '0')
  const hash = digestEmailCode(req.userId, code)
  const now = new Date()

  try {
    const user = await User.findOneAndUpdate(
      {
        _id: req.userId,
        emailVerifiedAt: null,
        $or: [
          { emailCodeRequestedAt: { $exists: false } },
          { emailCodeRequestedAt: { $lte: new Date(now.getTime() - cooldown) } },
        ],
      },
      { $set: {
        emailCodeHash: hash,
        emailCodeExpiresAt: new Date(now.getTime() + lifetime),
        emailCodeRequestedAt: now,
        emailCodeAttempts: 0,
      } }
    ).select('email')

    if (!user) {
      return res.status(429).json({ message: 'Email is already verified, or a code was sent recently. Wait a minute before trying again.' })
    }

    await sendEmail({
      to: user.email,
      subject: 'Verify your Gatherlane email',
      text: 'Your Gatherlane verification code is ' + code + '. It expires in 10 minutes.',
    })

    res.json({ message: 'Check your email for the six-digit code.' })
  } catch {
    await User.updateOne(
      { _id: req.userId, emailCodeHash: hash },
      { $unset: { emailCodeHash: 1, emailCodeExpiresAt: 1 } }
    ).catch(() => {})
    res.status(502).json({ message: 'Could not send the email code. Try again in a minute.' })
  }
})

router.post('/email/check', async (req, res) => {
  const code = req.body?.code

  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ message: 'Enter the six-digit email code.' })
  }

  const challenge = {
    _id: req.userId,
    emailVerifiedAt: null,
    emailCodeExpiresAt: { $gt: new Date() },
    emailCodeAttempts: { $lt: 5 },
  }

  try {
    const result = await User.updateOne(
      { ...challenge, emailCodeHash: digestEmailCode(req.userId, code) },
      {
        $set: { emailVerifiedAt: new Date() },
        $unset: { emailCodeHash: 1, emailCodeExpiresAt: 1, emailCodeAttempts: 1 },
      }
    )

    if (!result.modifiedCount) {
      await User.updateOne(challenge, { $inc: { emailCodeAttempts: 1 } })
      return res.status(400).json({ message: 'That code is incorrect or expired. Request a new code if needed.' })
    }

    if (await recordNotification({ type: 'system', recipientId: req.userId, actorId: req.userId,
      eventKey: 'email-verified', detail: 'Your email address was verified.' }).catch(() => false)) notifyInboxChanged(req.userId, true)
    res.json({ verified: true })
  } catch {
    res.status(500).json({ message: 'Could not verify your email.' })
  }
})

module.exports = router
