const mongoose = require('mongoose')

const pendingSignupSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  username: { type: String, required: true },
  name: { type: String, required: true },
  passwordHash: { type: String, required: true },
  challengeHash: { type: String, required: true, unique: true },
  existingUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  codeHash: String,
  otpExpiresAt: Date,
  attempts: { type: Number, default: 0, required: true },
  sentAt: Date,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true })

module.exports = mongoose.model('PendingSignup', pendingSignupSchema)
