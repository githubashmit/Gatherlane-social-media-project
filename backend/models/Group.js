const mongoose = require('mongoose')
const { Schema } = mongoose
const userId = { type: Schema.Types.ObjectId, ref: 'User', required: true }
const member = new Schema({
  userId, role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
  readThrough: Schema.Types.ObjectId,
  muted: { type: String, enum: ['off', 'mentions', 'all'], default: 'off' },
  archived: Boolean, pinned: Boolean,
}, { _id: false })

const groupSchema = new Schema({
  name: { type: String, required: true, maxlength: 80, trim: true },
  avatar: { type: Buffer, select: false },
  hasAvatar: Boolean,
  aiEnabled: Boolean,
  avatarVersion: Date,
  members: { type: [member], required: true },
}, { timestamps: true, optimisticConcurrency: true })
groupSchema.index({ 'members.userId': 1, updatedAt: -1 })

const contentSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, required: true },
  senderId: userId,
  assistant: Boolean,
  text: { type: String, default: '', maxlength: 2000 },
  mediaType: { type: String, enum: ['image/webp', 'video/mp4', 'video/webm', 'audio/webm', 'audio/ogg', 'application/pdf'] },
  mediaName: String,
  media: { type: Buffer, select: false },
  replyTo: Schema.Types.ObjectId,
  mentionNames: { type: Map, of: String },
  mentions: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  reactions: { type: Map, of: String },
  savedBy: [Schema.Types.ObjectId],
  hiddenFor: [Schema.Types.ObjectId],
  pinned: Boolean,
  editedAt: Date,
  forwarded: Boolean,
  clientId: String,
}, { timestamps: { createdAt: true, updatedAt: false } })
contentSchema.index({ groupId: 1, _id: -1 })
contentSchema.index({ groupId: 1, senderId: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } })

module.exports = {
  Group: mongoose.model('Group', groupSchema),
  GroupMessage: mongoose.model('GroupMessage', contentSchema),
}
