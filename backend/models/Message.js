const mongoose = require('mongoose')

const messageSchema = new mongoose.Schema({
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  thread: { type: String, required: true },
  text: { type: String, default: '', trim: true, maxlength: 2000 },
  notificationRead: Boolean,
  notificationDismissed: Boolean,
  deliveredAt: Date,
  editedAt: Date,
  forwarded: Boolean,
  savedBy: [mongoose.Schema.Types.ObjectId],
  hiddenFor: [mongoose.Schema.Types.ObjectId],
  readAt: Date,
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
  reactions: { type: Map, of: String },
  mediaType: { type: String, enum: ['image/webp', 'video/mp4', 'video/webm', 'audio/webm', 'audio/ogg', 'application/pdf'] },
  mediaName: String,
  media: { type: Buffer, select: false },
}, { timestamps: { createdAt: true, updatedAt: false } })

messageSchema.index({ thread: 1, createdAt: -1, _id: -1 })
messageSchema.index({ thread: 1, _id: -1 })

messageSchema.index({ recipientId: 1, notificationDismissed: 1, notificationRead: 1, readAt: 1 })

module.exports = mongoose.model('Message', messageSchema)
