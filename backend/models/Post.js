const mongoose = require('mongoose')
const commentSchema = require('./commentSchema')

const postSchema = new mongoose.Schema(
  {
    author: { type: String, required: true, trim: true },
    caption: { type: String, trim: true, default: '' },
    visibility: { type: String, enum: ['community', 'private'], default: 'community' },
    feeling: { type: String, maxlength: 40, default: '' },
    category: { type: String, enum: ['update', 'opportunity', 'story'], default: 'update' },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    likedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    expiresAt: Date,
    photo: { type: Buffer, select: false },
    video: { type: Buffer, select: false },
    videoType: { type: String, enum: ['video/mp4', 'video/webm'] },
    hasPhoto: { type: Boolean, default: false },
    comments: { type: [commentSchema], select: false },
  },
  { timestamps: true }
)

postSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

postSchema.statics.activePosts = function activePosts() {
  return { expiresAt: { $not: { $lte: new Date() } } }
}

postSchema.statics.visibleTo = function visibleTo(viewerId) {
  return {
    ...this.activePosts(),
    $or: [{ visibility: { $ne: 'private' } }, { authorId: viewerId }],
  }
}

module.exports = mongoose.model('Post', postSchema)
