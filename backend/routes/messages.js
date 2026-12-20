const express = require('express')
const mongoose = require('mongoose')
const Message = require('../models/Message')
const User = require('../models/User')
const { privacy, hasId, permits } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')
const { notificationEnabled, recordNotification } = require('../services/notificationEvents')
const forwardedMessage = require('../services/forwardedMessage')
const { readChatMedia: readMedia } = require('../middleware/readPostPhoto')
const { notifyMessagesChanged, isAccountOnline, notifyInboxChanged } = require('../services/notificationSocket')

const router = express.Router()
const allowedReactions = new Set(['❤️', '👍', '😂', '😮', '😢', '🎉'])
router.use(requireLogin, privacy, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

function personInfo(person) {
  return { id: person.id, name: person.name, username: person.username ?? '', online: person.preferences?.online !== false && isAccountOnline(person.id) }
}

function toMessage(message, viewer, original, showReceipt = true) {
  const counts = new Map()
  for (const emoji of message.reactions?.values() ?? []) counts.set(emoji, (counts.get(emoji) ?? 0) + 1)
  return {
    id: message.id, senderId: String(message.senderId), text: message.text ?? '', createdAt: message.createdAt,
    editedAt: message.editedAt, forwarded: Boolean(message.forwarded),
    saved: message.savedBy?.some((id) => id.equals(viewer)) ?? false,
    deliveredAt: message.deliveredAt ?? null,
    readAt: message.senderId.equals(viewer) && !showReceipt ? null : message.readAt ?? null,
    notificationUnread: message.notificationRead === false && !message.notificationDismissed, mediaType: message.mediaType ?? '', mediaName: message.mediaName ?? '',
    reaction: message.reactions?.get(viewer) ?? '',
    reactions: [...counts].map(([emoji, count]) => ({ emoji, count })),
    reply: message.replyTo ? {
      id: String(message.replyTo), text: original?.text?.slice(0, 160) || '',
      mediaType: original?.mediaType ?? '', unavailable: !original,
    } : null,
  }
}

router.get('/', async (req, res) => {
  const viewer = new mongoose.Types.ObjectId(req.userId)
  const query = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '').slice(0, 80) : ''
  const pattern = query.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&')
  try {
    const conversations = await Message.aggregate([
      { $match: { hiddenFor: { $ne: viewer }, $or: [{ senderId: viewer }, { recipientId: viewer }] } },
      { $project: { senderId: 1, recipientId: 1, text: 1, mediaType: 1, createdAt: 1, readAt: 1 } },
      { $sort: { _id: -1 } },
      { $group: {
        _id: { $cond: [{ $eq: ['$senderId', viewer] }, '$recipientId', '$senderId'] },
        text: { $first: '$text' }, mediaType: { $first: '$mediaType' }, createdAt: { $first: '$createdAt' },
        senderId: { $first: '$senderId' },
        unread: { $sum: { $cond: [{ $and: [
          { $eq: ['$recipientId', viewer] }, { $eq: [{ $ifNull: ['$readAt', null] }, null] },
        ] }, 1, 0] } },
      } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $lookup: { from: User.collection.name, localField: '_id', foreignField: '_id', as: 'person',
        pipeline: [{ $project: { name: 1, username: 1, preferences: 1 } }] } },
      { $unwind: '$person' },
      { $match: { _id: { $nin: req.access.hidden } } },
      ...(pattern ? [{ $match: { $or: [
        { 'person.name': { $regex: pattern, $options: 'i' } },
        { 'person.username': { $regex: pattern, $options: 'i' } },
      ] } }] : []),
      { $limit: 50 },
    ])
    res.json(conversations.map((item) => ({
      ...personInfo({ id: String(item._id), name: item.person.name, username: item.person.username, preferences: item.person.preferences }),
      text: item.text ?? '', mediaType: item.mediaType ?? '', createdAt: item.createdAt,
      unread: item.unread, mine: item.senderId.equals(viewer),
    })))
  } catch {
    res.status(500).json({ message: 'Could not load messages.' })
  }
})

router.param('id', (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id) || id.toLowerCase() === req.userId.toLowerCase()) {
    return res.status(400).json({ message: 'Choose another account to message.' })
  }
  if (hasId(req.access.hidden, id)) return res.status(404).json({ message: 'Conversation not found.' })
  req.thread = [req.userId.toLowerCase(), id.toLowerCase()].sort().join(':')
  next()
})

router.param('messageId', (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: 'Invalid message ID.' })
  next()
})

router.get('/:id', async (req, res) => {
  const { before } = req.query
  if (before && !mongoose.isObjectIdOrHexString(before)) return res.status(400).json({ message: 'Invalid history cursor.' })
  try {
    const person = await User.findById(req.params.id).select('name username preferences +following +messageRequests +messageApprovals')
    if (!person) return res.status(404).json({ message: 'Account not found.' })
    const filter = { thread: req.thread, hiddenFor: { $ne: req.userId } }
    const { q, view } = req.query
    if (typeof q === 'string' && q.trim()) filter.text = new RegExp(q.trim().slice(0, 100).replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'), 'i')
    if (view === 'saved') filter.savedBy = req.userId
    if (view === 'media') filter.mediaType = { $exists: true }
    if (before) filter._id = { $lt: before }
    const limit = before ? 40 : Math.min(200, Math.max(40, Number.parseInt(req.query.limit, 10) || 40))
    const rows = await Message.find(filter).sort({ _id: -1 }).limit(limit + 1)
    const messages = rows.slice(0, limit).reverse()
    const replyIds = messages.flatMap((message) => message.replyTo ? [message.replyTo] : [])
    const originals = replyIds.length
      ? await Message.find({ thread: req.thread, hiddenFor: { $ne: req.userId }, _id: { $in: replyIds } }).select('text mediaType')
      : []
    const replies = new Map(originals.map((message) => [message.id, message]))
    res.json({
      person: { ...personInfo(person), canSend: permits(person, 'messages', req.userId),
        canRequest: person.preferences?.messages === 'requests', requestPending: hasId(person.messageRequests ?? [], req.userId) },
      messages: messages.map((message) => toMessage(message, req.userId, replies.get(String(message.replyTo)), person.preferences?.receipts !== false)),
      before: rows.length > limit ? messages[0].id : '',
    })
  } catch {
    res.status(500).json({ message: 'Could not load this conversation.' })
  }
})

router.post('/:id/request', async (req, res) => {
  try {
    const recipient = await User.findOne({ _id: req.params.id, 'preferences.messages': 'requests' })
      .select('+messageApprovals')
    if (!recipient || permits(recipient, 'messages', req.userId)) return res.status(409).json({ message: 'No message request is needed.' })
    const result = await User.updateOne({ _id: recipient.id, blocked: { $ne: req.userId }, 'preferences.messages': 'requests' },
      { $addToSet: { messageRequests: req.userId } })
    if (result.modifiedCount && await recordNotification({ recipientId: recipient.id, actorId: req.userId,
      type: 'message', detail: 'requested to message you.', eventKey: 'message-request:' + req.userId })) {
      notifyInboxChanged(recipient.id, true)
    }
    res.status(204).end()
  } catch { res.status(500).json({ message: 'Could not send the message request.' }) }
})

router.post('/:id', readMedia, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : ''
  const replyTo = req.body?.replyTo || undefined
  const source = req.body?.forwardFrom
  if (text.length > 2000 || (!source && !text && !req.postPhoto && !req.postVideo)) {
    return res.status(400).json({ message: 'Enter up to 2,000 characters or attach a photo or video.' })
  }
  if (replyTo && !mongoose.isObjectIdOrHexString(replyTo)) return res.status(400).json({ message: 'Invalid reply.' })
  try {
    const person = await User.findById(req.params.id).select('_id notificationPreferences preferences +following +messageApprovals')
    if (!person) return res.status(404).json({ message: 'Account not found.' })
    if (!permits(person, 'messages', req.userId)) return res.status(403).json({ message: 'This account limits who can send messages.' })
    const original = replyTo ? await Message.findOne({ _id: replyTo, thread: req.thread, hiddenFor: { $ne: req.userId } }).select('text mediaType') : null
    if (replyTo && !original) return res.status(404).json({ message: 'The message you are replying to is unavailable.' })
    const forwarded = source ? await forwardedMessage(source, req.userId) : null
    if (source && !forwarded) return res.status(404).json({ message: 'The original message is unavailable.' })
    const message = await Message.create({
      senderId: req.userId, recipientId: person.id, thread: req.thread, text: forwarded?.text ?? text, replyTo, forwarded: Boolean(forwarded),
      notificationDismissed: !notificationEnabled(person.notificationPreferences, 'message'),
      mediaName: forwarded?.mediaName ?? req.chatMediaName,
      media: forwarded?.media ?? req.postPhoto ?? req.postVideo, mediaType: forwarded?.mediaType ?? (req.postPhoto ? 'image/webp' : req.postVideoType),
    })
    notifyMessagesChanged(req.userId, person.id, message.id, !message.notificationDismissed)
    res.status(201).json(toMessage(message, req.userId, original))
  } catch {
    res.status(500).json({ message: 'Could not send your message.' })
  }
})

router.patch('/:id/read', async (req, res) => {
  const { through } = req.body ?? {}
  if (!mongoose.isObjectIdOrHexString(through)) return res.status(400).json({ message: 'Invalid read position.' })
  try {
    if (!(await Message.exists({ _id: through, thread: req.thread }))) return res.status(404).json({ message: 'Message no longer available.' })
    const result = await Message.updateMany(
      { thread: req.thread, _id: { $lte: through }, recipientId: req.userId, readAt: null },
      { $set: { readAt: new Date() } },
    )
    const cleared = await Message.updateMany(
      { thread: req.thread, _id: { $lte: through }, recipientId: req.userId, notificationRead: false },
      { $set: { notificationRead: true } },
    )
    if (result.modifiedCount || cleared.modifiedCount) notifyMessagesChanged(req.userId, req.params.id)
    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not mark messages as read.' })
  }
})

router.get('/:id/:messageId/media', async (req, res) => {
  try {
    const message = await Message.findOne({ _id: req.params.messageId, thread: req.thread, hiddenFor: { $ne: req.userId } }).select('+media mediaType mediaName')
    if (!message?.media?.length || !message.mediaType) return res.status(404).json({ message: 'Attachment not found.' })
    if (message.mediaType === 'application/pdf') res.attachment('Gatherlane-document.pdf')
    res.set('X-Content-Type-Options', 'nosniff').type(message.mediaType).send(message.media)
  } catch {
    res.status(500).json({ message: 'Could not load the attachment.' })
  }
})

router.put('/:id/:messageId/reaction', async (req, res) => {
  const { emoji } = req.body ?? {}
  if (emoji !== '' && !allowedReactions.has(emoji)) return res.status(400).json({ message: 'Choose a supported reaction.' })
  const field = 'reactions.' + req.userId
  try {
    const result = await Message.updateOne(
      { _id: req.params.messageId, thread: req.thread },
      emoji ? { $set: { [field]: emoji } } : { $unset: { [field]: 1 } },
    )
    if (!result.matchedCount) return res.status(404).json({ message: 'Message not found.' })
    if (result.modifiedCount) notifyMessagesChanged(req.userId, req.params.id)
    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not update your reaction.' })
  }
})

router.patch('/:id/:messageId', async (req, res) => {
  const { action, text, value } = req.body ?? {}
  const filter = { _id: req.params.messageId, thread: req.thread, hiddenFor: { $ne: req.userId } }
  let update
  if (action === 'edit' && typeof text === 'string' && text.trim().length <= 2000) {
    filter.senderId = req.userId
    if (!text.trim()) filter.mediaType = { $exists: true }
    update = { $set: { text: text.trim(), editedAt: new Date() } }
  } else if (action === 'save' && typeof value === 'boolean') {
    update = value ? { $addToSet: { savedBy: req.userId } } : { $pull: { savedBy: req.userId } }
  } else if (action === 'hide') update = { $addToSet: { hiddenFor: req.userId } }
  else return res.status(400).json({ message: 'That message action is unavailable.' })
  try {
    const result = await Message.updateOne(filter, update)
    if (!result.matchedCount) return res.status(404).json({ message: 'Message not found.' })
    notifyMessagesChanged(req.userId, action === 'edit' ? req.params.id : req.userId)
    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not update the message.' })
  }
})

router.delete('/:id/:messageId', async (req, res) => {
  try {
    const result = await Message.deleteOne({ _id: req.params.messageId, thread: req.thread, senderId: req.userId })
    if (!result.deletedCount) return res.status(404).json({ message: 'Message not found.' })
    notifyMessagesChanged(req.userId, req.params.id)
    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not delete the message.' })
  }
})

module.exports = router
