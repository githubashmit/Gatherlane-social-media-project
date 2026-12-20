const Message = require('../models/Message')
const { Group, GroupMessage } = require('../models/Group')
const { accessFor } = require('./accountPrivacy')
const mongoose = require('mongoose')

async function forwardedMessage(source, viewer, session = null) {
  if (!source || !mongoose.isObjectIdOrHexString(source.id)) return null
  const access = await accessFor(viewer)
  const filter = { _id: source.id, hiddenFor: { $ne: viewer }, senderId: { $nin: access.hidden }, recipientId: { $nin: access.hidden } }
  if (source.groupId) {
    if (!mongoose.isObjectIdOrHexString(source.groupId) ||
        !(await Group.exists({ _id: source.groupId, 'members.userId': viewer }).session(session))) return null
    return GroupMessage.findOne({ ...filter, groupId: source.groupId }).select('+media').session(session)
  }
  return Message.findOne({ ...filter, $or: [{ senderId: viewer }, { recipientId: viewer }] }).select('+media').session(session)
}

module.exports = forwardedMessage
