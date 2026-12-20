const mongoose = require('mongoose')

const notificationSchema = new mongoose.Schema(
  {
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['follow', 'comment', 'like', 'reply', 'mention', 'message', 'system'], required: true },
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'Post' },
    groupId: mongoose.Schema.Types.ObjectId,
    groupMessageId: mongoose.Schema.Types.ObjectId,
    commentId: mongoose.Schema.Types.ObjectId,
    groupKey: String,
    eventKey: String,
    detail: { type: String, maxlength: 180 },
    dismissedAt: Date,
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
)

notificationSchema.index({ recipientId: 1, createdAt: -1, _id: -1 })

notificationSchema.index({ recipientId: 1, readAt: 1 })
notificationSchema.index({ recipientId: 1, groupKey: 1, _id: -1 })
notificationSchema.index({ recipientId: 1, eventKey: 1 }, { unique: true, partialFilterExpression: { eventKey: { $type: 'string' } } })

module.exports = mongoose.model('Notification', notificationSchema)
