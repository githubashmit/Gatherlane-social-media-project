const { randomBytes, randomInt, createHash, createHmac } = require('node:crypto')
const PendingSignup = require('../models/PendingSignup')
const { sendSignupEmail } = require('./signupMail')

const resendMs = 60_000
const otpMs = 5 * resendMs
const maxAttempts = 5
const cookie = 'gatherlane_registration'
const activity = new Map()
const digest = (value) => createHash('sha256').update(value).digest('hex')
const otpHash = (hash, code) => createHmac('sha256', process.env.JWT_SECRET).update('signup:' + hash + ':' + code).digest('hex')

function cookieOptions(req) {
  return { httpOnly: true, sameSite: 'lax', secure: req.secure || process.env.NODE_ENV === 'production',
    path: '/api/auth' }
}

function setRegistration(req, res, token, expiresAt) {
  res.cookie(cookie, token, { ...cookieOptions(req), expires: expiresAt })
}

function clearRegistration(req, res) {
  res.clearCookie(cookie, cookieOptions(req))
}

function registrationFilter(req) {
  const token = (req.get('Cookie') || '').match(/(?:^|;\s*)gatherlane_registration=([a-f0-9]{64})(?:;|$)/)?.[1]
  return token ? { challengeHash: digest(token), expiresAt: { $gt: new Date() } } : null
}

function newRegistration() {
  const token = randomBytes(32).toString('hex')
  return { token, challengeHash: digest(token), expiresAt: new Date(Date.now() + otpMs) }
}

async function cleanExpiredRegistrations() {
  const cutoff = { $ifNull: ['$otpExpiresAt', { $add: [{ $ifNull: ['$createdAt', '$expiresAt'] }, otpMs] }] }
  await PendingSignup.collection.updateMany({ $expr: { $gt: ['$expiresAt', cutoff] } },
    [{ $set: { expiresAt: cutoff } }])
  await PendingSignup.deleteMany({ expiresAt: { $lte: new Date() } })
}

function registrationStatus(item, message) {
  const [local, domain] = item.email.split('@')
  const retryAfter = Math.max(0, Math.ceil(((item.sentAt?.getTime() ?? 0) + resendMs - Date.now()) / 1000))
  return { pending: true, destination: local[0] + '•••@' + domain, retryAfter, expiresAt: item.expiresAt,
    otpExpiresAt: item.otpExpiresAt ?? null, hasCode: Boolean(item.codeHash), message }
}

function allowSend(ip) {
  const now = Date.now()
  for (const [key, window] of activity) if (window.until <= now) activity.delete(key)
  if (activity.size >= 10000 && !activity.has(ip)) return false
  const window = activity.get(ip) ?? { count: 0, until: now + 600000 }
  if (window.count >= 12) return false
  activity.set(ip, { ...window, count: window.count + 1 })
  return true
}

async function issueCode(filter, item, targetEmail = item.email) {
  const now = new Date()
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  const codeHash = otpHash(item.challengeHash, code)
  const written = await PendingSignup.findOneAndUpdate({
    ...filter, $or: [{ sentAt: null }, { sentAt: { $lte: new Date(now.getTime() - resendMs) } }],
  }, {
    $set: { email: targetEmail, sentAt: now, otpExpiresAt: item.expiresAt, codeHash, attempts: 0 },
  }, { returnDocument: 'after' })
  if (!written) return null

  try {
    await sendSignupEmail(targetEmail, code)
    return { item: written, delivered: true }
  } catch {
    await PendingSignup.updateOne({ ...filter, codeHash }, { $unset: { codeHash: 1, otpExpiresAt: 1 } })
    return { item: written, delivered: false }
  }
}

module.exports = { setRegistration, clearRegistration, registrationFilter, newRegistration, registrationStatus,
  allowSend, issueCode, otpHash, maxAttempts, resendMs, cleanExpiredRegistrations }
