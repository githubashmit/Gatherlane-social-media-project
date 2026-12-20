const User = require('../models/User')

const settingsDefaults = {
  aiLauncher: true,
  privateAccount: false, directory: true, online: true, receipts: true, audience: 'community',
  messages: 'everyone', groups: 'everyone', mentions: 'everyone', textSize: 'normal', reduceMotion: false,
}
const choices = {
  audience: ['community', 'private'], messages: ['everyone', 'following', 'requests', 'nobody'],
  groups: ['everyone', 'following', 'nobody'], mentions: ['everyone', 'following', 'nobody'],
  textSize: ['normal', 'large'], theme: ['dark', 'light', 'system'],
}

function permits(user, setting, source) {
  const policy = user.preferences?.[setting] ?? settingsDefaults[setting]
  if (setting === 'messages' && policy === 'requests') return hasId(user.messageApprovals ?? [], source)
  return policy === 'everyone' || (policy === 'following' && user.following?.some((id) => id.equals(source)))
}

async function accessFor(viewer) {
  const [user, blockedBy] = await Promise.all([
    User.findById(viewer).select('+blocked +following +mutedAccounts preferences deactivatedAt'),
    User.find({ $or: [{ blocked: viewer }, { deactivatedAt: { $type: 'date' } }] }).select('_id'),
  ])
  const hidden = [...(user?.blocked ?? []), ...blockedBy.map(({ _id }) => _id)]
  return { user, hidden }
}

async function postAccessFor(access, viewer) {
  const accounts = await User.find({ 'preferences.privateAccount': true, _id: { $nin: [viewer, ...(access.user?.following ?? [])] } }).select('_id')
  return [...access.hidden, ...accounts.map(({ _id }) => _id)]
}

function hasId(ids, value) {
  return ids.some((id) => String(id) === String(value).toLowerCase())
}

async function privacy(req, res, next) {
  req.access = await accessFor(req.userId)
  next()
}

async function visiblePosts(req) {
  const hidden = await postAccessFor(req.access ?? await accessFor(req.userId), req.userId)
  return { ...require('../models/Post').visibleTo(req.userId), $nor: [{ authorId: { $in: hidden } }] }
}

module.exports = { privacy, visiblePosts, settingsDefaults, choices, permits, accessFor, postAccessFor, hasId }
