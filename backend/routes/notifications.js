const express = require('express')
const mongoose = require('mongoose')
const Notification = require('../models/Notification')
const Message = require('../models/Message')
const User = require('../models/User')
const Post = require('../models/Post')
const { visiblePosts, accessFor } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')
const { defaults } = require('../services/notificationEvents')
const { notifyInboxChanged } = require('../services/notificationSocket')

const router = express.Router()
const categories = {
  all: [], unread: [], followers: ['follow'], likes: ['like'], comments: ['comment', 'reply'],
  mentions: ['mention'], messages: ['message'], system: ['system'],
}

router.use(requireLogin, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

const messageUnread = { $or: [{ notificationRead: false }, { notificationRead: null, readAt: null }] }
const visibleMessages = (id) => ({ recipientId: id, notificationDismissed: { $ne: true }, hiddenFor: { $ne: id } })
const visibleActivity = (id) => ({ recipientId: id, dismissedAt: null })

async function unreadCount(id) {
  const { hidden } = await accessFor(id)
  const [activity, messages] = await Promise.all([
    Notification.countDocuments({ ...visibleActivity(id), actorId: { $nin: hidden }, readAt: null }),
    Message.countDocuments({ ...visibleMessages(id), senderId: { $nin: hidden }, ...messageUnread }),
  ])
  return activity + messages
}

async function preferences(id) {
  const user = await User.findById(id).select('notificationPreferences +following').lean()
  return { settings: { ...defaults, ...user?.notificationPreferences }, following: new Set((user?.following ?? []).map(String)) }
}

function sendError(res, message) {
  res.status(500).json({ message })
}

router.get('/unread-count', async (req, res) => {
  try { res.json({ unreadCount: await unreadCount(req.userId) }) }
  catch { sendError(res, 'Could not count unread notifications.') }
})

router.get('/settings', async (req, res) => {
  try { res.json((await preferences(req.userId)).settings) }
  catch { sendError(res, 'Could not load notification settings.') }
})

function validSetting(key, value) {
  if (!Object.hasOwn(defaults, key)) return false
  if (typeof defaults[key] === 'boolean') return typeof value === 'boolean'
  if (typeof value !== 'string') return false
  if (key !== 'quietZone') return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
  if (value.length > 80) return false
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true }
  catch { return false }
}

router.patch('/settings', async (req, res) => {
  const entries = Object.entries(req.body ?? {})
  if (!entries.length || entries.some(([key, value]) => !validSetting(key, value))) {
    return res.status(400).json({ message: 'Choose valid notification settings.' })
  }
  try {
    const properties = Object.fromEntries(entries.map(([key, value]) => ['notificationPreferences.' + key, value]))
    await User.updateOne({ _id: req.userId }, { $set: properties })
    notifyInboxChanged(req.userId)
    res.json((await preferences(req.userId)).settings)
  } catch { sendError(res, 'Could not save notification settings.') }
})

router.get('/', async (req, res) => {
  const filter = req.query.filter ?? 'all'
  if (!Object.hasOwn(categories, filter)) return res.status(400).json({ message: 'Unknown notification filter.' })
  const cursor = typeof req.query.before === 'string' ? req.query.before.match(/^(\d{1,13})\.([a-f0-9]{24})$/i) : null
  if (req.query.before && !cursor) return res.status(400).json({ message: 'Invalid notification cursor.' })

  const id = new mongoose.Types.ObjectId(req.userId)
  const onlyUnread = filter === 'unread'
  const { hidden } = await accessFor(id)
  const activity = { ...visibleActivity(id), actorId: { $nin: hidden } }
  if (onlyUnread) activity.readAt = null
  if (categories[filter].length) activity.type = { $in: categories[filter] }

  const pipeline = [
    { $match: activity },
    { $project: { actorId: 1, type: 1, groupId: 1, groupMessageId: 1, postId: 1, commentId: 1, createdAt: 1, detail: 1,
      key: { $ifNull: ['$groupKey', { $toString: '$_id' }] },
      unread: { $eq: [{ $ifNull: ['$readAt', null] }, null] },
    } },
  ]
  if (['all', 'unread', 'messages'].includes(filter)) pipeline.push({
    $unionWith: { coll: Message.collection.name, pipeline: [
      { $match: { ...visibleMessages(id), senderId: { $nin: hidden }, ...(onlyUnread ? messageUnread : {}) } },
      { $project: { actorId: '$senderId', createdAt: 1, type: { $literal: 'message' },
        key: { $concat: ['message:', { $toString: '$senderId' }] },
        unread: { $not: [{ $ifNull: ['$notificationRead', { $ne: [{ $ifNull: ['$readAt', null] }, null] }] }] },
      } },
    ] },
  })

  pipeline.push(
    { $sort: { createdAt: -1, _id: -1 } },
    { $group: { _id: '$key', latest: { $first: '$$ROOT' }, count: { $sum: 1 },
      actors: { $firstN: { input: '$actorId', n: 3 } }, unread: { $max: '$unread' } } },
  )
  if (cursor) {
    const ts = new Date(Number(cursor[1]))
    pipeline.push({ $match: { $or: [
      { 'latest.createdAt': { $lt: ts } },
      { 'latest.createdAt': ts, 'latest._id': { $lt: new mongoose.Types.ObjectId(cursor[2]) } },
    ] } })
  }
  pipeline.push({ $sort: { 'latest.createdAt': -1, 'latest._id': -1 } }, { $limit: 21 })

  try {
    const [groups, total, prefs] = await Promise.all([
      Notification.aggregate(pipeline), unreadCount(id), preferences(id),
    ])
    const page = groups.slice(0, 20)
    const [actors, posts] = await Promise.all([
      User.find({ _id: { $in: page.flatMap((group) => group.actors) } }).select('name username'),
      Post.find({ _id: { $in: page.flatMap(({ latest }) => latest.postId ? [latest.postId] : []) },
        ...await visiblePosts(req) }).select('hasPhoto'),
    ])
    const byActor = new Map(actors.map(({ id, name, username }) => [id, { id, name, username: username ?? '', following: prefs.following.has(id) }]))
    const byPost = new Map(posts.map((post) => [post.id, post]))
    const notifications = page.map(({ latest, actors: refs, unread, count, _id: key }) => {
      const people = [...new Set(refs.map(String))].map((ref) => byActor.get(ref)).filter(Boolean)
      const post = byPost.get(String(latest.postId))
      return {
        id: String(latest._id), key, type: latest.type, createdAt: latest.createdAt, read: !unread, count,
        actors: people, actorName: people[0]?.name ?? 'Someone',
        senderId: latest.type === 'message' ? people[0]?.id : undefined,
        groupId: latest.groupId, groupMessageId: latest.groupMessageId,
        postId: post?.id, hasPhoto: Boolean(post?.hasPhoto), commentId: post && latest.commentId,
        detail: latest.postId && !post ? '' : latest.detail,
      }
    })
    const last = page.at(-1)?.latest
    res.json({ notifications, unreadCount: total, settings: prefs.settings,
      next: groups.length > 20 ? last.createdAt.getTime() + '.' + last._id : '' })
  } catch { sendError(res, 'Could not load notifications.') }
})

function changes(action) {
  if (action === 'delete') return [{ dismissedAt: new Date() }, { notificationDismissed: true }]
  return [{ readAt: action === 'read' ? new Date() : null }, { notificationRead: action === 'read' }]
}

router.patch('/read-all', async (req, res) => bulk(req, res, 'read'))
router.delete('/', async (req, res) => bulk(req, res, 'delete'))

async function bulk(req, res, action) {
  try {
    const [activity, messages] = changes(action)
    await Notification.db.transaction(async (session) => {
      await Notification.updateMany(visibleActivity(req.userId), { $set: activity }, { session })
      await Message.updateMany(visibleMessages(req.userId), { $set: messages }, { session })
    })
    notifyInboxChanged(req.userId)
    res.json({ unreadCount: await unreadCount(req.userId) })
  } catch { sendError(res, 'Could not update notifications.') }
}

router.patch('/:id/read', (req, res) => updateOne(req, res, 'read'))
router.patch('/:id/unread', (req, res) => updateOne(req, res, 'unread'))
router.delete('/:id', (req, res) => updateOne(req, res, 'delete'))

async function updateOne(req, res, action) {
  const { id } = req.params
  if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: 'Invalid notification ID.' })
  try {
    const [activity, messages] = changes(action)
    const item = await Notification.findOne({ ...visibleActivity(req.userId), _id: id }).select('groupKey createdAt')
    if (item) {
      const target = item.groupKey ? { groupKey: item.groupKey, $or: [
        { createdAt: { $lt: item.createdAt } }, { createdAt: item.createdAt, _id: { $lte: item._id } },
      ] } : { _id: item._id }
      await Notification.updateMany({ ...visibleActivity(req.userId), ...target }, { $set: activity })
    } else {
      const message = await Message.findOne({ ...visibleMessages(req.userId), _id: id }).select('senderId createdAt')
      if (!message) return res.status(404).json({ message: 'Notification not found.' })
      await Message.updateMany({ ...visibleMessages(req.userId), senderId: message.senderId, $or: [
        { createdAt: { $lt: message.createdAt } }, { createdAt: message.createdAt, _id: { $lte: message._id } },
      ] }, { $set: messages })
    }
    notifyInboxChanged(req.userId)
    res.json({ unreadCount: await unreadCount(req.userId) })
  } catch { sendError(res, 'Could not update this notification.') }
}

module.exports = router
