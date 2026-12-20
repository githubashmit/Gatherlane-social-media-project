const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const User = require('../models/User')
const Session = require('../models/Session')

async function verifyAccessToken(token) {
  const auth = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })

  if (typeof auth.sub !== 'string' || !mongoose.isObjectIdOrHexString(auth.sub)) {
    throw new Error('Invalid token subject.')
  }

  if (typeof auth.sid !== 'string' || !mongoose.isObjectIdOrHexString(auth.sid)) {
    throw new Error('Invalid session ID.')
  }

  const session = await Session.findOne({
    _id: auth.sid,
    userId: auth.sub,
    expiresAt: { $gt: new Date() },
  }).select('expiresAt')

  if (!session || !(await User.exists({ _id: auth.sub, deactivatedAt: null, $or: [
    { emailVerifiedAt: { $type: 'date' } }, { email: null, mobileVerifiedAt: { $type: 'date' } },
  ] }))) throw new Error('Session expired.')
  return { ...auth, expiresAt: Math.min(auth.exp * 1000, session.expiresAt.getTime()) }
}

async function requireLogin(req, res, next) {
  const authorization = req.get('Authorization') || ''
  const match = authorization.match(/^Bearer (\S+)$/i)

  if (!match) {
    return res.status(401).json({ message: 'Please log in first.' })
  }

  let auth

  try {
    auth = await verifyAccessToken(match[1])
  } catch {
    return res.status(401).json({
      message: 'Your login has expired or is invalid. Log in again.',
    })
  }

  req.userId = auth.sub
  req.sessionId = auth.sid
  next()
}

module.exports = requireLogin
module.exports.verifyAccessToken = verifyAccessToken
