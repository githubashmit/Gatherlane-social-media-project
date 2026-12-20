const User = require('../models/User')
const Notification = require('../models/Notification')

const defaults = { paused: false, follow: true, like: true, comment: true, mention: true, message: true, toast: true,
  quietEnabled: false, quietStart: '22:00', quietEnd: '07:00', quietZone: 'UTC' }

function notificationEnabled(preferences, type) {
  return type === 'system' || (!preferences?.paused && preferences?.[type === 'reply' ? 'comment' : type] !== false)
}

async function recordNotification(event, session) {
  const { recipientId, actorId, type, eventKey } = event
  if (!recipientId || (type !== 'system' && String(actorId) === String(recipientId))) return false
  if (type !== 'system') {
    const recipient = await User.findById(recipientId).select('notificationPreferences +blocked deactivatedAt').session(session ?? null)
    if (!recipient || recipient.deactivatedAt || recipient.blocked?.some((id) => id.equals(actorId)) || !notificationEnabled(recipient.notificationPreferences, type)) return false
  }
  const result = await Notification.updateOne({ recipientId, eventKey }, { $setOnInsert: event },
    { upsert: true, session })
  return Boolean(result.upsertedCount)
}

async function mentionedUsers(text, session) {
  const names = [...new Set(Array.from(text.matchAll(/(?<![\w@.])@([a-z0-9_][a-z0-9_.]{2,29})(?![\w.])/gi),
    (match) => match[1].toLowerCase()))].slice(0, 20)
  if (!names.length) return []
  return User.find({ username: { $in: names } }).select('_id username preferences +following').session(session ?? null)
}

module.exports = { defaults, notificationEnabled, recordNotification, mentionedUsers }
