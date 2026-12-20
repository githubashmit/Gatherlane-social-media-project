const mongoose = require('mongoose')

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: String,
    username: { type: String, unique: true, sparse: true },
    mobile: { type: String, unique: true, sparse: true },
    pendingMobile: String,
    verifiedMobile: { type: String, unique: true, sparse: true },
    mobileVerifiedAt: Date,
    emailVerifiedAt: Date,
    emailCodeHash: { type: String, select: false },
    emailCodeExpiresAt: { type: Date, select: false },
    emailCodeRequestedAt: { type: Date, select: false },
    emailCodeAttempts: { type: Number, select: false },
    smsCodeRequestedAt: { type: Date, select: false },
    smsVerificationSid: { type: String, select: false },
    smsVerificationNumber: { type: String, select: false },
    phoneRecovery: { type: mongoose.Schema.Types.Mixed, select: false },
    passwordResetHash: { type: String, select: false, index: { sparse: true } },
    passwordResetExpiresAt: { type: Date, select: false },
    passwordResetRequestedAt: { type: Date, select: false },
    headline: { type: String, trim: true, maxlength: 100, default: '' },
    location: { type: String, trim: true, maxlength: 80, default: '' },
    bio: { type: String, trim: true, maxlength: 300, default: '' },
    website: { type: String, default: '' },
    socialLinks: { type: [String], default: [] },
    profilePhotoUrl: String,
    coverPhotoUrl: String,
    profilePhoto: { type: Buffer, select: false },
    coverPhoto: { type: Buffer, select: false },
    savedPosts: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Post' }], select: false },
    following: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false },
    lastLoginAt: { type: Date, select: false },
    preferences: {
      aiLauncher: Boolean,
      privateAccount: Boolean, directory: Boolean, online: Boolean, receipts: Boolean,
      audience: { type: String, enum: ['community', 'private'] },
      messages: { type: String, enum: ['everyone', 'following', 'requests', 'nobody'] },
      groups: { type: String, enum: ['everyone', 'following', 'nobody'] },
      mentions: { type: String, enum: ['everyone', 'following', 'nobody'] },
      textSize: { type: String, enum: ['normal', 'large'] }, reduceMotion: Boolean,
      theme: { type: String, enum: ['dark', 'light', 'system'] },
    },
    blocked: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false },
    messageRequests: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false },
    messageApprovals: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false },
    mutedAccounts: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false },
    followRequests: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], select: false },
    deactivatedAt: Date,
    twoFactor: { type: mongoose.Schema.Types.Mixed, select: false },
    pendingEmailChange: { type: mongoose.Schema.Types.Mixed, select: false },
    pendingTwoFactor: { type: mongoose.Schema.Types.Mixed, select: false },
    notificationPreferences: {
      paused: Boolean, follow: Boolean, like: Boolean, comment: Boolean,
      mention: Boolean, message: Boolean, toast: Boolean,
      quietEnabled: Boolean, quietStart: String, quietEnd: String, quietZone: String,
    },
    passwordHash: { type: String, required: true },
  },
  { timestamps: true }
)

userSchema.index({ email: 1 }, { name: 'unique_email_when_present', unique: true, sparse: true })
userSchema.index({ blocked: 1 })
userSchema.index({ 'preferences.privateAccount': 1 })

module.exports = mongoose.model('User', userSchema)
