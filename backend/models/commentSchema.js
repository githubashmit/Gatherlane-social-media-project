const mongoose = require('mongoose')

const commentSchema = new mongoose.Schema({
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  author: { type: String, required: true },
  text: { type: String, required: true, trim: true, maxlength: 500 },
  createdAt: { type: Date, default: Date.now },
  replyTo: mongoose.Schema.Types.ObjectId,
  editedAt: Date,
})

module.exports = commentSchema
