const mongoose = require('mongoose')

const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  device: String,
  createdAt: Date,
  lastSeenAt: Date,
  expiresAt: { type: Date, required: true, expires: 0 },
})

sessionSchema.index({ userId: 1, expiresAt: 1 })

module.exports = mongoose.model('Session', sessionSchema)
