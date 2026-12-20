const express = require('express')
const mongoose = require('mongoose')
const { Group, GroupMessage } = require('../models/Group')
const User = require('../models/User')
const Notification = require('../models/Notification')
const { privacy, hasId, permits } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')
const forwardedMessage = require('../services/forwardedMessage')
const { readChatMedia: readMedia } = require('../middleware/readPostPhoto')
const { recordNotification } = require('../services/notificationEvents')
const { notifyGroupChanged, notifyInboxChanged } = require('../services/notificationSocket')

const router = express.Router()
const isId = (id) => mongoose.isObjectIdOrHexString(id)
const reactions = new Set(['❤️', '👍', '😂', '😮', '😢', '🎉'])
const member = (group, id) => group.members.find((entry) => String(entry.userId) === String(id))
const members = (group) => group.members.map((entry) => entry.userId)
const base = (req) => ({ groupId: req.group._id, hiddenFor: { $ne: req.userId }, senderId: { $nin: req.access.hidden } })
const nameOf = (value) => typeof value === 'string' ? value.trim() : ''
const bad = (res, message) => res.status(400).json({ message })
const missing = (res) => res.status(404).json({ message: 'Group or message unavailable.' })

router.use(requireLogin, privacy, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

router.get('/', async (req, res) => {
  const groups = await Group.find({ 'members.userId': req.userId }).sort({ updatedAt: -1 }).limit(100)
  res.json(await Promise.all(groups.map(async (group) => {
    const self = member(group, req.userId)
    const filter = { groupId: group._id, hiddenFor: { $ne: req.userId }, senderId: { $nin: req.access.hidden } }
    const unread = { ...filter, senderId: { ...filter.senderId, $ne: req.userId }, ...(self.readThrough ? { _id: { $gt: self.readThrough } } : {}) }
    const [last, count, mentions] = await Promise.all([
      GroupMessage.findOne(filter).sort({ _id: -1 }).select('text mediaType createdAt senderId assistant'),
      GroupMessage.countDocuments(unread),
      GroupMessage.countDocuments({ ...unread, mentions: req.userId }),
    ])
    return { id: 'group/' + group.id, name: group.name, group: true, text: last?.text || '',
      mediaType: last?.mediaType || '', createdAt: last?.createdAt || group.createdAt,
      unread: count, mentions, mine: !last?.assistant && last?.senderId?.equals(req.userId), archived: Boolean(self.archived),
      pinned: Boolean(self.pinned), hasAvatar: Boolean(group.hasAvatar), avatarVersion: group.avatarVersion }
  })))
})

router.post('/', async (req, res) => {
  const name = nameOf(req.body?.name)
  const ids = Array.isArray(req.body?.members) ? [...new Set(req.body.members)] : []
  if (!name || name.length > 80 || !ids.length || ids.length > 49 || ids.some((id) => !isId(id) || id === req.userId)) {
    return bad(res, 'Enter a group name and select 1–49 other accounts.')
  }
  const found = await User.find({ _id: { $in: ids } }).select('preferences +following')
  if (found.length !== ids.length || found.some((user) => hasId(req.access.hidden, user.id) || !permits(user, 'groups', req.userId))) return bad(res, 'One or more accounts are unavailable.')
  const group = await Group.create({ name, members: [{ userId: req.userId, role: 'owner' },
    ...ids.map((userId) => ({ userId }))] })
  notifyGroupChanged(members(group))
  res.status(201).json({ id: 'group/' + group.id })
})

router.param('id', async (req, res, next, id) => {
  if (!isId(id)) return missing(res)
  req.group = await Group.findOne({ _id: id, 'members.userId': req.userId })
  if (!req.group) return missing(res)
  req.membership = member(req.group, req.userId)
  next()
})

router.param('messageId', (req, res, next, id) => isId(id) ? next() : missing(res))

router.get('/:id', async (req, res) => {
  const { before, q, view, focus } = req.query
  if ((before && !isId(before)) || (focus && !isId(focus))) return bad(res, 'Invalid message position.')
  const filter = base(req)
  if (before) filter._id = { $lt: before }
  if (typeof q === 'string' && q.trim()) filter.text = new RegExp(q.trim().slice(0, 100).replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'), 'i')
  if (view === 'saved') filter.savedBy = req.userId
  if (view === 'media') filter.mediaType = { $exists: true }
  if (view === 'pinned') filter.pinned = true
  const limit = Math.min(200, Math.max(40, Number.parseInt(req.query.limit, 10) || 40))
  let rows = await GroupMessage.find(filter).sort({ _id: -1 }).limit(limit + 1)
  if (focus && !before && !q && !view && !rows.some((row) => row.id === focus)) {
    const anchor = await GroupMessage.findOne({ ...base(req), _id: focus }).select('_id')
    if (anchor) rows = await GroupMessage.find({ ...base(req), _id: { $lte: anchor._id } }).sort({ _id: -1 }).limit(limit + 1)
  }
  const messages = rows.slice(0, limit).reverse()
  const replyIds = messages.flatMap((item) => item.replyTo ? [item.replyTo] : [])
  const [people, originals] = await Promise.all([
    User.find({ _id: { $in: members(req.group) } }).select('name username preferences'),
    GroupMessage.find({ ...base(req), _id: { $in: replyIds } }).select('text mediaType'),
  ])
  const peopleMap = new Map(people.map((person) => [person.id, { id: person.id, name: person.name, username: person.username }]))
  const replies = new Map(originals.map((item) => [item.id, item]))
  res.json({
    person: { id: req.group.id, name: req.group.name, group: true, hasAvatar: Boolean(req.group.hasAvatar), avatarVersion: req.group.avatarVersion,
      role: req.membership.role, aiEnabled: Boolean(req.group.aiEnabled), muted: req.membership.muted, archived: Boolean(req.membership.archived),
      pinned: Boolean(req.membership.pinned), members: req.group.members.map((entry) => ({
        ...(peopleMap.get(String(entry.userId)) ?? { id: String(entry.userId), name: 'Unavailable account' }),
        role: entry.role,
      })).filter((entry) => !hasId(req.access.hidden, entry.id)) },
    messages: messages.map((item) => {
      const counts = new Map()
      for (const emoji of item.reactions?.values() ?? []) counts.set(emoji, (counts.get(emoji) ?? 0) + 1)
      const id = String(item.senderId)
      const original = replies.get(String(item.replyTo))
      const readers = req.group.members.filter((entry) => String(entry.userId) !== id && people.find((item) => item.id === String(entry.userId))?.preferences?.receipts !== false &&
        entry.readThrough && String(entry.readThrough) >= item.id)
      return {
        id: item.id, senderId: id, assistant: Boolean(item.assistant), senderName: item.assistant ? 'Gatherlane AI' : peopleMap.get(id)?.name ?? 'Former member', text: item.text,
        createdAt: item.createdAt, editedAt: item.editedAt, forwarded: Boolean(item.forwarded), mediaName: item.mediaName ?? '', mediaType: item.mediaType || '',
        reaction: item.reactions?.get(req.userId) || '', reactions: [...counts].map(([emoji, count]) => ({ emoji, count })),
        reply: item.replyTo ? { text: original?.text?.slice(0, 160), mediaType: original?.mediaType, unavailable: !original } : null,
        readBy: readers.length, readAt: req.membership.readThrough && String(req.membership.readThrough) >= item.id ? item.createdAt : null,
        mentions: item.mentions.map(String), mentionNames: Object.fromEntries(item.mentionNames ?? []), pinned: item.pinned, saved: item.savedBy.some((savedId) => savedId.equals(req.userId)),
      }
    }),
    before: rows.length > limit ? messages[0].id : '',
  })
})

router.post('/:id', readMedia, async (req, res) => {
  const text = nameOf(req.body?.text)
  const { replyTo, clientId, forwardFrom } = req.body ?? {}
  if (text.length > 2000 || (!forwardFrom && !text && !req.postPhoto && !req.postVideo) ||
      (replyTo && !isId(replyTo)) || (clientId && (typeof clientId !== 'string' || !/^[a-f0-9-]{36}$/i.test(clientId)))) {
    return bad(res, 'Enter a valid message or attach a photo or video.')
  }
  const result = await Group.db.transaction(async (session) => {
    const group = await Group.findOneAndUpdate({ _id: req.group.id, 'members.userId': req.userId },
      { $set: { updatedAt: new Date() } }, { session })
    if (!group) return null
    if (clientId) {
      const sent = await GroupMessage.findOne({ groupId: group.id, senderId: req.userId, clientId }).session(session)
      if (sent) return { item: sent, group, alerted: [] }
    }
    if (replyTo && !(await GroupMessage.exists({ ...base(req), _id: replyTo }).session(session))) return null
    const tags = [...new Set(Array.from(text.matchAll(/(?<![\w@.])@([a-z0-9_][a-z0-9_.]{2,29})(?![\w.])/gi),
      (match) => match[1].toLowerCase()))].slice(0, 20)
    const mentioned = await User.find({ _id: { $in: members(group), $ne: req.userId }, username: { $in: tags } }).select('_id username preferences +following').session(session)
    const forwarded = forwardFrom ? await forwardedMessage(forwardFrom, req.userId, session) : null
    if (forwardFrom && !forwarded) return null
    const [item] = await GroupMessage.create([{
      groupId: group.id, senderId: req.userId, text: forwarded?.text ?? text, forwarded: Boolean(forwarded), clientId, replyTo, mentions: mentioned.map((person) => person.id),
      mentionNames: Object.fromEntries(mentioned.map((person) => [person.username, person.id])),
      mediaName: forwarded?.mediaName ?? req.chatMediaName,
      media: forwarded?.media ?? req.postPhoto ?? req.postVideo,
      mediaType: forwarded?.mediaType ?? (req.postPhoto ? 'image/webp' : req.postVideoType),
    }], { session })
    const alerted = []
    const tagged = new Set(mentioned.filter((person) => permits(person, 'mentions', req.userId) && !hasId(req.access.hidden, person.id)).map((person) => person.id))
    for (const entry of group.members) {
      const recipientId = String(entry.userId)
      const mention = tagged.has(recipientId)
      if (recipientId === req.userId || hasId(req.access.hidden, recipientId) || entry.muted === 'all' || (entry.muted === 'mentions' && !mention)) continue
      if (await recordNotification({ recipientId, actorId: req.userId, type: mention ? 'mention' : 'message',
        groupId: group.id, groupMessageId: item.id, detail: group.name,
        groupKey: mention ? undefined : 'group-message:' + group.id,
        eventKey: 'group-message:' + item.id }, session) && mention) alerted.push(recipientId)
    }
    return { item, group, alerted }
  })
  if (!result) return missing(res)
  notifyGroupChanged(members(result.group))
  result.alerted.forEach((id) => notifyInboxChanged(id, true))
  res.status(201).json({ id: result.item.id })
})

router.patch('/:id/read', async (req, res) => {
  const { through } = req.body ?? {}
  if (!isId(through)) return bad(res, 'Invalid read position.')
  if (!(await GroupMessage.exists({ ...base(req), _id: through }))) return missing(res)
  const updated = await Group.updateOne({ _id: req.group.id, 'members.userId': req.userId },
    { $max: { 'members.$.readThrough': new mongoose.Types.ObjectId(through) } }, { timestamps: false })
  await Notification.updateMany({ recipientId: req.userId, groupId: req.group._id, readAt: null, groupMessageId: { $lte: through } },
    { $set: { readAt: new Date() } })
  if (updated.modifiedCount) notifyGroupChanged(members(req.group))
  res.status(204).end()
})

router.patch('/:id/settings', async (req, res) => {
  const { muted, archived, pinned } = req.body ?? {}
  const values = {}
  if (['off', 'mentions', 'all'].includes(muted)) values['members.$.muted'] = muted
  if (typeof archived === 'boolean') values['members.$.archived'] = archived
  if (typeof pinned === 'boolean') values['members.$.pinned'] = pinned
  if (!Object.keys(values).length) return bad(res, 'Choose a group setting.')
  await Group.updateOne({ _id: req.group.id, 'members.userId': req.userId }, { $set: values }, { timestamps: false })
  notifyGroupChanged([req.userId])
  res.status(204).end()
})

router.patch('/:id/manage', async (req, res) => {
  const { action, target, name, enabled } = req.body ?? {}
  const group = req.group
  const role = req.membership.role
  const owner = role === 'owner'
  const admin = owner || role === 'admin'
  if (action !== 'leave' && !admin) return res.status(403).json({ message: 'Only group admins can make this change.' })
  const old = members(group)
  const person = isId(target) ? member(group, target) : null
  if (action === 'ai' && typeof enabled === 'boolean') group.aiEnabled = enabled
  else if (action === 'rename' && nameOf(name) && nameOf(name).length <= 80) group.name = nameOf(name)
  else if (action === 'add' && isId(target) && !person && group.members.length < 50) {
    const account = await User.findById(target).select('preferences +following')
    if (!account || hasId(req.access.hidden, target) || !permits(account, 'groups', req.userId)) return bad(res, 'This account cannot be added.')
    group.members.push({ userId: target })
  }
  else if (action === 'remove' && person && person.role !== 'owner' && person.userId.toString() !== req.userId && (owner || person.role === 'member')) {
    group.members = group.members.filter((entry) => !entry.userId.equals(person.userId))
  } else if (action === 'transfer' && owner && person && person.role !== 'owner') {
    req.membership.role = 'admin'
    person.role = 'owner'
  } else if (action === 'role' && owner && person && person.role !== 'owner') {
    person.role = person.role === 'admin' ? 'member' : 'admin'
  } else if (action === 'leave' && !owner) group.members = group.members.filter((entry) => !entry.userId.equals(req.userId))
  else return bad(res, owner && action === 'leave' ? 'Transfer ownership before leaving.' : 'That group change is unavailable.')
  await group.save()
  const removed = old.filter((id) => !member(group, id))
  if (removed.length) await Notification.updateMany({ groupId: group._id, recipientId: { $in: removed } }, { $set: { dismissedAt: new Date() } })
  notifyGroupChanged([...old, ...members(group)])
  res.status(204).end()
})

router.get('/:id/avatar', async (req, res) => {
  const group = await Group.findOne({ _id: req.group.id, 'members.userId': req.userId }).select('+avatar')
  if (!group?.avatar) return missing(res)
  res.set('X-Content-Type-Options', 'nosniff').type('image/webp').send(group.avatar)
})

router.put('/:id/avatar', require('../middleware/readPostPhoto'), async (req, res) => {
  if (req.membership.role === 'member') return res.status(403).json({ message: 'Only admins can change the group photo.' })
  if (!req.postPhoto) return bad(res, 'Choose a JPEG, PNG, or WebP group photo.')
  await Group.updateOne({ _id: req.group.id, members: { $elemMatch: { userId: req.userId, role: { $in: ['owner', 'admin'] } } } },
    { $set: { avatar: req.postPhoto, hasAvatar: true, avatarVersion: new Date() } })
  notifyGroupChanged(members(req.group))
  res.status(204).end()
})

router.get('/:id/:messageId/media', async (req, res) => {
  const item = await GroupMessage.findOne({ ...base(req), _id: req.params.messageId }).select('+media mediaType mediaName')
  if (!item?.media?.length || !item.mediaType) return missing(res)
  res.set('X-Content-Type-Options', 'nosniff').type(item.mediaType).send(item.media)
})

router.put('/:id/:messageId/reaction', async (req, res) => {
  const { emoji } = req.body ?? {}
  if (emoji !== '' && !reactions.has(emoji)) return bad(res, 'Choose a valid reaction.')
  const field = 'reactions.' + req.userId
  const result = await GroupMessage.updateOne({ ...base(req), _id: req.params.messageId },
    emoji ? { $set: { [field]: emoji } } : { $unset: { [field]: 1 } })
  if (!result.matchedCount) return missing(res)
  notifyGroupChanged(members(req.group))
  res.status(204).end()
})

router.patch('/:id/:messageId', async (req, res) => {
  const { action, text, value } = req.body ?? {}
  const filter = { ...base(req), _id: req.params.messageId }
  let update
  if (action === 'edit' && typeof text === 'string' && text.trim().length <= 2000) {
    filter.senderId = req.userId
    filter.assistant = { $ne: true }
    if (!text.trim()) filter.mediaType = { $exists: true }
    update = { $set: { text: text.trim(), editedAt: new Date() } }
  } else if (action === 'save' && typeof value === 'boolean') {
    update = value ? { $addToSet: { savedBy: req.userId } } : { $pull: { savedBy: req.userId } }
  } else if (action === 'pin' && typeof value === 'boolean' && req.membership.role !== 'member') {
    update = { $set: { pinned: value } }
  } else if (action === 'hide') update = { $addToSet: { hiddenFor: req.userId } }
  else return bad(res, 'That message action is unavailable.')
  const result = await GroupMessage.updateOne(filter, update)
  if (!result.matchedCount) return missing(res)
  notifyGroupChanged(['save', 'hide'].includes(action) ? [req.userId] : members(req.group))
  res.status(204).end()
})

router.delete('/:id/:messageId', async (req, res) => {
  const result = await GroupMessage.deleteOne({ ...base(req), _id: req.params.messageId, senderId: req.userId, assistant: { $ne: true } })
  if (!result.deletedCount) return missing(res)
  await Notification.updateMany({ groupId: req.group.id, groupMessageId: req.params.messageId }, { $set: { dismissedAt: new Date() } })
  notifyGroupChanged(members(req.group))
  res.status(204).end()
})

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  if (error.name === 'VersionError') return res.status(409).json({ message: 'The group changed. Reload and try again.' })
  res.status(500).json({ message: 'Could not complete this group action.' })
})
module.exports = router
