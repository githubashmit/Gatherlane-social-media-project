const express = require('express')
const mongoose = require('mongoose')
const bcrypt = require('bcryptjs')
const { randomBytes, randomInt, createHmac } = require('node:crypto')
const { emailEnabled, sendEmail } = require('../services/email')
const User = require('../models/User')
const Session = require('../models/Session')
const PendingSignup = require('../models/PendingSignup')
const Post = require('../models/Post')
const Message = require('../models/Message')
const Notification = require('../models/Notification')
const { Group, GroupMessage } = require('../models/Group')
const requireLogin = require('../middleware/requireLogin')
const { isValidPassword, normalizeEmail } = require('../utils/accountIdentity')
const { settingsDefaults, choices, hasId, accessFor } = require('../services/accountPrivacy')
const { secret, seal, counterFor, recoveryHash } = require('../services/twoFactor')
const { recordNotification } = require('../services/notificationEvents')
const { disconnectSessionSockets, disconnectAccountSockets, notifyInboxChanged, notifyGroupChanged } = require('../services/notificationSocket')
const { removeImage } = require('./profilePhoto')

const router = express.Router()
const active = (req) => ({ userId: req.userId, expiresAt: { $gt: new Date() } })

router.use(requireLogin, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

async function verifyPassword(req, res, fields = '') {
  const user = await User.findById(req.userId).select('passwordHash ' + fields)
  const password = req.body?.password
  if (!user || typeof password !== 'string' || Buffer.byteLength(password) > 72 ||
      !(await bcrypt.compare(password, user.passwordHash))) {
    res.status(403).json({ message: 'Enter your current password to continue.' })
    return null
  }
  return user
}

router.get('/', async (req, res) => {
  const user = await User.findById(req.userId).select('preferences +blocked +followRequests +messageRequests +mutedAccounts +twoFactor').lean()
  const access = await accessFor(req.userId)
  const [blocked, requests, messageRequests, mutedAccounts] = await Promise.all([
    User.find({ _id: { $in: user.blocked ?? [] } }).select('name username'),
    User.find({ _id: { $in: user.followRequests ?? [], $nin: access.hidden } }).select('name username'),
    User.find({ _id: { $in: user.messageRequests ?? [], $nin: access.hidden } }).select('name username'),
    User.find({ _id: { $in: user.mutedAccounts ?? [], $nin: access.hidden } }).select('name username'),
  ])
  const people = (list) => list.map(({ id, name, username }) => ({ id, name, username }))
  res.json({ preferences: { ...settingsDefaults, ...user.preferences }, blocked: people(blocked),
    emailDeliveryConfigured: emailEnabled(),
    requests: people(requests), messageRequests: people(messageRequests), mutedAccounts: people(mutedAccounts), twoFactor: Boolean(user.twoFactor?.encrypted) })
})

router.patch('/', async (req, res) => {
  const entries = Object.entries(req.body ?? {})
  if (!entries.length || entries.some(([key, value]) =>
    Object.hasOwn(choices, key) ? !choices[key].includes(value) :
      !Object.hasOwn(settingsDefaults, key) || typeof value !== 'boolean')) {
    return res.status(400).json({ message: 'Choose a valid setting.' })
  }
  const update = Object.fromEntries(entries.map(([key, value]) => ['preferences.' + key, value]))
  const user = await User.findByIdAndUpdate(req.userId, { $set: update }, { returnDocument: 'after' }).select('preferences').lean()
  res.json({ preferences: { ...settingsDefaults, ...user.preferences } })
})

router.put('/blocked/:id', (req, res) => setBlocked(req, res, true))
router.delete('/blocked/:id', (req, res) => setBlocked(req, res, false))

async function setBlocked(req, res, block) {
  const id = req.params.id.toLowerCase()
  if (!mongoose.isObjectIdOrHexString(id) || id === req.userId) return res.status(400).json({ message: 'Choose another account.' })
  if (block && !(await User.exists({ _id: id }))) return res.status(404).json({ message: 'Account not found.' })
  await User.db.transaction(async (session) => {
    await User.updateOne({ _id: req.userId }, block
      ? { $addToSet: { blocked: id }, $pull: { following: id, followRequests: id, messageRequests: id, messageApprovals: id } }
      : { $pull: { blocked: id } }, { session })
    if (block) {
      await User.updateOne({ _id: id }, { $pull: { following: req.userId, followRequests: req.userId, messageRequests: req.userId, messageApprovals: req.userId } }, { session })
      await Notification.updateMany({ $or: [
        { recipientId: req.userId, actorId: id }, { recipientId: id, actorId: req.userId },
      ] }, { $set: { dismissedAt: new Date() } }, { session })
    }
  })
  notifyGroupChanged([req.userId, id])
  res.status(204).end()
}

router.patch('/follow-requests/:id', async (req, res) => {
  const { id } = req.params
  const { approve } = req.body ?? {}
  if (!mongoose.isObjectIdOrHexString(id) || typeof approve !== 'boolean') return res.status(400).json({ message: 'Choose a valid request action.' })
  const result = await User.db.transaction(async (session) => {
    const target = await User.findOneAndUpdate({ _id: req.userId, followRequests: id, blocked: { $ne: id } },
      { $pull: { followRequests: id } }, { session })
    if (!target) return false
    if (approve) {
      const actor = await User.updateOne({ _id: id, blocked: { $ne: req.userId }, deactivatedAt: null },
        { $addToSet: { following: req.userId } }, { session })
      if (actor.matchedCount) await recordNotification({ recipientId: id, actorId: req.userId,
        type: 'follow', eventKey: 'follow-accepted:' + req.userId, detail: 'accepted your follow request.' }, session)
    }
    return true
  })
  if (!result) return res.status(404).json({ message: 'Follow request unavailable.' })
  if (approve) notifyInboxChanged(id, true)
  res.status(204).end()
})

router.put('/muted/:id', (req, res) => setMuted(req, res, true))
router.delete('/muted/:id', (req, res) => setMuted(req, res, false))

async function setMuted(req, res, muted) {
  const { id } = req.params
  if (!mongoose.isObjectIdOrHexString(id) || id.toLowerCase() === req.userId) return res.status(400).json({ message: 'Choose another account.' })
  if (muted && !(await User.exists({ _id: id }))) return res.status(404).json({ message: 'Account not found.' })
  await User.updateOne({ _id: req.userId }, muted ? { $addToSet: { mutedAccounts: id } } : { $pull: { mutedAccounts: id } })
  res.status(204).end()
}

router.patch('/message-requests/:id', async (req, res) => {
  const { id } = req.params
  const { approve } = req.body ?? {}
  if (!mongoose.isObjectIdOrHexString(id) || typeof approve !== 'boolean') return res.status(400).json({ message: 'Choose a valid request action.' })
  const action = { $pull: { messageRequests: id } }
  if (approve) action.$addToSet = { messageApprovals: id }
  const result = await User.updateOne({ _id: req.userId, blocked: { $ne: id }, messageRequests: id }, action)
  if (!result.modifiedCount) return res.status(404).json({ message: 'Message request unavailable.' })
  notifyGroupChanged([req.userId, id])
  res.status(204).end()
})

router.get('/sessions', async (req, res) => {
  const sessions = await Session.find(active(req)).sort({ lastSeenAt: -1, _id: -1 })
    .select('device createdAt lastSeenAt expiresAt')
  res.json(sessions.map((item) => ({ id: item.id, device: item.device, current: item.id === req.sessionId,
    createdAt: item.createdAt, lastSeenAt: item.lastSeenAt, expiresAt: item.expiresAt })))
})

router.delete('/sessions/others', async (req, res) => {
  if (!(await verifyPassword(req, res))) return
  const filter = { userId: req.userId, _id: { $ne: req.sessionId } }
  const sessions = await Session.find(filter).select('_id')
  await Session.deleteMany({ userId: req.userId, _id: { $in: sessions.map((item) => item._id) } })
  sessions.forEach((item) => disconnectSessionSockets(item.id))
  res.status(204).end()
})

router.delete('/sessions/:id', async (req, res) => {
  const { id } = req.params
  if (!mongoose.isObjectIdOrHexString(id) || id === req.sessionId) return res.status(400).json({ message: 'Use Log out for your current session.' })
  const session = await Session.findOneAndDelete({ _id: id, userId: req.userId })
  if (!session) return res.status(404).json({ message: 'Session not found.' })
  disconnectSessionSockets(session.id)
  res.status(204).end()
})

function emailDigest(id, email, code) {
  return createHmac('sha256', process.env.JWT_SECRET).update('email-change:' + id + ':' + email + ':' + code).digest('hex')
}

router.post('/email/send', async (req, res) => {
  if (!emailEnabled()) return res.status(503).json({ message: 'Email delivery is not configured.' })
  const user = await verifyPassword(req, res, 'email')
  if (!user) return
  const email = normalizeEmail(req.body.email)
  if (!email || email === user.email) return res.status(400).json({ message: 'Enter a different valid email address.' })
  if (await User.exists({ email })) return res.status(409).json({ message: 'That email is already in use.' })
  const code = String(randomInt(0, 1000000)).padStart(6, '0')
  const codeHash = emailDigest(user.id, email, code)
  const now = new Date()
  const result = await User.updateOne({ _id: user.id, passwordHash: user.passwordHash,
    $or: [{ 'pendingEmailChange.sentAt': null }, { 'pendingEmailChange.sentAt': { $lte: new Date(Date.now() - 60000) } }],
  }, { $set: { pendingEmailChange: { email, codeHash, attempts: 0, sentAt: now, expiresAt: new Date(Date.now() + 600000) } } })
  if (!result.modifiedCount) return res.status(429).json({ message: 'Wait a minute before requesting another code.' })
  try {
    await sendEmail({ to: email, subject: 'Gatherlane email change',
      text: 'Your Gatherlane email change code is ' + code + '. It expires in 10 minutes.',
    })
  } catch {
    await User.updateOne({ _id: user.id, 'pendingEmailChange.codeHash': codeHash }, { $unset: { pendingEmailChange: 1 } })
    return res.status(502).json({ message: 'Could not deliver the verification code.' })
  }
  res.json({ email })
})

router.post('/email/confirm', async (req, res) => {
  const user = await verifyPassword(req, res, '+pendingEmailChange')
  if (!user) return
  const { code } = req.body ?? {}
  const pending = user.pendingEmailChange
  if (!pending || typeof code !== 'string' || !/^\d{6}$/.test(code)) return res.status(400).json({ message: 'Request a code and enter all six digits.' })
  const filter = { _id: user.id, passwordHash: user.passwordHash, 'pendingEmailChange.email': pending.email,
    'pendingEmailChange.expiresAt': { $gt: new Date() }, 'pendingEmailChange.attempts': { $lt: 5 } }
  try {
    const updated = await User.db.transaction(async (session) => {
      const result = await User.updateOne({ ...filter, 'pendingEmailChange.codeHash': emailDigest(user.id, pending.email, code) },
        { $set: { email: pending.email, emailVerifiedAt: new Date() },
          $unset: { pendingEmailChange: 1, passwordResetHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 } }, { session })
      if (!result.modifiedCount) return false
      await recordNotification({ type: 'system', recipientId: user.id, actorId: user.id,
        eventKey: 'email-change:' + new mongoose.Types.ObjectId(), detail: 'Your account email address was changed and verified.' }, session)
      return true
    })
    if (!updated) {
      await User.updateOne(filter, { $inc: { 'pendingEmailChange.attempts': 1 } })
      return res.status(400).json({ message: 'The code is incorrect, expired, or has reached its attempt limit.' })
    }
    notifyInboxChanged(user.id, true)
    res.json({ email: pending.email })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'That email is already in use.' })
    throw error
  }
})

router.patch('/password', async (req, res) => {
  const { newPassword } = req.body ?? {}
  if (!isValidPassword(newPassword)) return res.status(400).json({ message: 'Use at least 8 characters and at most 72 bytes.' })
  const user = await verifyPassword(req, res)
  if (!user) return
  const passwordHash = await bcrypt.hash(newPassword, 12)
  const revoked = await User.db.transaction(async (session) => {
    const result = await User.updateOne({ _id: user.id, passwordHash: user.passwordHash },
      { $set: { passwordHash }, $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 } }, { session })
    if (!result.modifiedCount) return null
    const filter = { userId: req.userId, _id: { $ne: req.sessionId } }
    const sessions = await Session.find(filter).select('_id').session(session)
    await Session.deleteMany(filter, { session })
    await recordNotification({ type: 'system', recipientId: user.id, actorId: user.id,
      eventKey: 'password-change:' + new mongoose.Types.ObjectId(), detail: 'Your account password was changed.' }, session)
    return sessions
  })
  if (!revoked) return res.status(409).json({ message: 'Your password changed. Try again.' })
  revoked.forEach((item) => disconnectSessionSockets(item.id))
  notifyInboxChanged(user.id, true)
  res.status(204).end()
})

router.post('/two-factor/start', async (req, res) => {
  const user = await verifyPassword(req, res, '+twoFactor email username')
  if (!user) return
  if (user.twoFactor?.encrypted) return res.status(409).json({ message: 'Two-factor authentication is already enabled.' })
  const key = secret()
  await User.updateOne({ _id: user.id, 'twoFactor.encrypted': null },
    { $set: { pendingTwoFactor: { encrypted: seal(key), expiresAt: new Date(Date.now() + 600000), attempts: 0 } } })
  res.json({ key, issuer: 'Gatherlane', account: user.email || user.username })
})

router.post('/two-factor/confirm', async (req, res) => {
  const user = await verifyPassword(req, res, '+pendingTwoFactor')
  if (!user) return
  const pending = user.pendingTwoFactor
  const filter = { _id: user.id, 'pendingTwoFactor.encrypted': pending?.encrypted,
    'pendingTwoFactor.expiresAt': { $gt: new Date() }, 'pendingTwoFactor.attempts': { $lt: 5 }, 'twoFactor.encrypted': null }
  const step = pending?.encrypted ? counterFor(pending.encrypted, req.body.code) : null
  if (step === null) {
    await User.updateOne(filter, { $inc: { 'pendingTwoFactor.attempts': 1 } })
    return res.status(400).json({ message: 'Enter a valid authenticator code before setup expires.' })
  }
  const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(8).toString('hex'))
  const update = await User.updateOne(filter, { $set: { twoFactor: {
    encrypted: pending.encrypted, lastStep: step, recovery: recoveryCodes.map((code) => recoveryHash(user.id, code)),
  } }, $unset: { pendingTwoFactor: 1 } })
  if (!update.modifiedCount) return res.status(409).json({ message: 'Restart the authenticator setup.' })
  res.json({ recoveryCodes })
})

router.delete('/two-factor', async (req, res) => {
  const user = await verifyPassword(req, res, '+twoFactor')
  if (!user) return
  const { verifySecondFactor } = require('../services/twoFactor')
  if (!user.twoFactor?.encrypted || !(await verifySecondFactor(User, user, req.body.code))) {
    return res.status(403).json({ message: 'Enter a valid authenticator or recovery code.' })
  }
  await User.updateOne({ _id: user.id, 'twoFactor.encrypted': user.twoFactor.encrypted },
    { $unset: { twoFactor: 1, pendingTwoFactor: 1 } })
  res.status(204).end()
})

router.post('/export', async (req, res) => {
  const user = await verifyPassword(req, res, 'name username email bio headline location preferences')
  if (!user) return
  const [posts, likes, sent, groupSent] = await Promise.all([
    Post.find({ authorId: user.id }).select('caption category visibility createdAt').lean(),
    Post.find({ likedBy: user.id }).select('_id').lean(),
    Message.find({ senderId: user.id }).select('text createdAt').lean(),
    GroupMessage.find({ senderId: user.id }).select('text createdAt').lean(),
  ])
  res.attachment('gatherlane-account-data.json').json({
    exportedAt: new Date(), profile: { name: user.name, username: user.username, email: user.email,
      bio: user.bio, headline: user.headline, location: user.location }, preferences: user.preferences,
    posts, likedPostIds: likes.map((post) => post._id), sentMessages: sent, sentGroupMessages: groupSent,
  })
})

router.post('/deactivate', async (req, res) => {
  const user = await verifyPassword(req, res)
  if (!user) return
  await User.db.transaction(async (session) => {
    await User.updateOne({ _id: user.id }, { $set: { deactivatedAt: new Date() } }, { session })
    await Session.deleteMany({ userId: user.id }, { session })
  })
  disconnectAccountSockets(user.id)
  res.status(204).end()
})

router.post('/delete-account', async (req, res) => {
  if (req.body?.confirmation !== 'DELETE') return res.status(400).json({ message: 'Type DELETE to confirm.' })
  const user = await verifyPassword(req, res, 'email profilePhotoUrl coverPhotoUrl')
  if (!user) return
  const affected = await User.db.transaction(async (session) => {
    const removed = await User.deleteOne({ _id: user.id, passwordHash: user.passwordHash }, { session })
    if (!removed.deletedCount) return null
    const groups = await Group.find({ 'members.userId': user.id }).session(session)
    const members = new Set()
    const removedGroups = []
    for (const group of groups) {
      const owner = group.members.some((entry) => entry.userId.equals(user.id) && entry.role === 'owner')
      const remaining = group.members.filter((entry) => !entry.userId.equals(user.id))
      if (!remaining.length) {
        removedGroups.push(group._id)
        await GroupMessage.deleteMany({ groupId: group.id }, { session })
        await Group.deleteOne({ _id: group.id }, { session })
      } else {
        if (owner) (remaining.find((entry) => entry.role === 'admin') ?? remaining[0]).role = 'owner'
        group.members = remaining
        await group.save({ session })
        remaining.forEach((entry) => members.add(String(entry.userId)))
      }
    }
    const postIds = await Post.find({ authorId: user.id }).distinct('_id').session(session)
    await Post.deleteMany({ authorId: user.id }, { session })
    const oid = user._id
    const commentIds = await Post.aggregate([
      { $match: { 'comments.authorId': oid } },
      { $unwind: '$comments' },
      { $match: { 'comments.authorId': oid } },
      { $project: { _id: '$comments._id' } },
    ]).session(session)
    const deletedComments = commentIds.map(({ _id }) => _id)
    if (deletedComments.length) {
      await Post.updateMany({ 'comments.replyTo': { $in: deletedComments } },
        { $unset: { 'comments.$[reply].replyTo': 1 } },
        { arrayFilters: [{ 'reply.replyTo': { $in: deletedComments } }], session, timestamps: false })
    }
    await Post.updateMany({ $or: [{ likedBy: oid }, { 'comments.authorId': oid }] },
      { $pull: { likedBy: oid, comments: { authorId: oid } } }, { session, timestamps: false })
    await User.updateMany({ $or: [{ following: oid }, { blocked: oid }, { followRequests: oid }, { messageRequests: oid }, { messageApprovals: oid }, { mutedAccounts: oid }, { savedPosts: { $in: postIds } }] },
      { $pull: { following: oid, blocked: oid, followRequests: oid, messageRequests: oid, messageApprovals: oid, mutedAccounts: oid, savedPosts: { $in: postIds } } }, { session })
    const groupMessageIds = await GroupMessage.distinct('_id', { senderId: oid }).session(session)
    const notificationFilter = { $or: [{ actorId: oid }, { recipientId: oid }, { postId: { $in: postIds } },
      { commentId: { $in: deletedComments } }, { groupId: { $in: removedGroups } }, { groupMessageId: { $in: groupMessageIds } }] }
    const notificationRecipients = await Notification.distinct('recipientId', notificationFilter).session(session)
    await Notification.deleteMany(notificationFilter, { session })
    const sentTo = await Message.distinct('recipientId', { senderId: oid }).session(session)
    const receivedFrom = await Message.distinct('senderId', { recipientId: oid }).session(session)
    await Message.deleteMany({ $or: [{ senderId: oid }, { recipientId: oid }] }, { session })
    await GroupMessage.deleteMany({ senderId: oid }, { session })
    const keyedFields = ['reactions.' + user.id, 'mentionNames.' + user.id]
    await GroupMessage.collection.updateMany({ $or: [
      { mentions: oid }, { savedBy: oid }, { hiddenFor: oid },
      ...keyedFields.map((field) => ({ [field]: { $exists: true } })),
    ] }, { $pull: { mentions: oid, savedBy: oid, hiddenFor: oid },
      $unset: Object.fromEntries(keyedFields.map((field) => [field, 1])) }, { session })
    await GroupMessage.updateMany({ replyTo: { $in: groupMessageIds } }, { $unset: { replyTo: 1 } }, { session })
    const signupFilters = [{ existingUserId: oid }]
    if (user.email) signupFilters.push({ email: user.email })
    await PendingSignup.deleteMany({ $or: signupFilters }, { session })
    await User.db.collection('aiconversations').deleteMany({ ownerId: oid }, { session })
    await User.db.collection('aiturns').deleteMany({ ownerId: oid }, { session })
    await Session.deleteMany({ userId: oid }, { session })
    return { members: [...members], inboxes: [...new Set([...sentTo, ...receivedFrom, ...notificationRecipients].map(String))] }
  })
  if (!affected) return res.status(409).json({ message: 'Your account changed. Try again.' })
  disconnectAccountSockets(user.id)
  notifyGroupChanged(affected.members)
  for (const id of affected.inboxes) if (id !== user.id) notifyInboxChanged(id, true)
  await Promise.all([removeImage(user.profilePhotoUrl), removeImage(user.coverPhotoUrl)])
  res.status(204).end()
})

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  res.status(500).json({ message: 'Could not complete this account action.' })
})

module.exports = router
