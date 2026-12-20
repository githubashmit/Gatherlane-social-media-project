const express = require('express')
const Post = require('../models/Post')
const User = require('../models/User')
const requireLogin = require('../middleware/requireLogin')
const { normalizeUsername, normalizeMobile } = require('../utils/accountIdentity')

const router = express.Router()
const fields = 'name email bio headline location username mobile pendingMobile verifiedMobile emailVerifiedAt website socialLinks profilePhotoUrl coverPhotoUrl +profilePhoto +following'

function validLink(value) {
  if (typeof value !== 'string' || value.length > 500) return false
  if (!value.trim()) return true
  try {
    const url = new URL(value.trim())
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

function toProfile(user) {
  return { id: user.id, name: user.name, email: user.email, bio: user.bio ?? '',
    headline: user.headline ?? '', location: user.location ?? '',
    website: user.website ?? '', socialLinks: user.socialLinks ?? [],
    hasPhoto: Boolean(user.profilePhotoUrl || user.profilePhoto?.length), hasCover: Boolean(user.coverPhotoUrl),
    username: user.username ?? '', mobile: user.pendingMobile ?? user.mobile ?? '',
    emailVerified: Boolean(user.emailVerifiedAt),
    mobileVerified: Boolean(user.verifiedMobile && user.verifiedMobile === (user.pendingMobile ?? user.mobile)),
    verifiedMobile: user.verifiedMobile ?? '' }
}

router.get('/me', requireLogin, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select(fields)

    if (!user) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    const [followers, activity] = await Promise.all([
      User.countDocuments({ following: user._id }),
      Post.aggregate([
        { $match: { ...Post.activePosts(), authorId: user._id, category: { $ne: 'story' } } },
        { $group: { _id: null, posts: { $sum: 1 }, likes: { $sum: { $size: { $ifNull: ['$likedBy', []] } } } } },
      ]),
    ])
    res.set('Cache-Control', 'no-store').json({
      ...toProfile(user), stats: { followers, following: user.following?.length ?? 0,
        posts: activity[0]?.posts ?? 0, likes: activity[0]?.likes ?? 0 },
    })
  } catch {
    res.status(500).json({ message: 'Could not load your profile.' })
  }
})

router.patch('/me', requireLogin, async (req, res) => {
  const { name, bio, headline, location, username, mobile, website, socialLinks } = req.body ?? {}
  const cleanName = typeof name === 'string' ? name.trim() : ''

  if (!cleanName || cleanName.length > 80 || typeof bio !== 'string' || bio.trim().length > 300) {
    return res.status(400).json({ message: 'Enter a display name and a bio of at most 300 characters.' })
  }

  const details = { name: cleanName, bio: bio.trim() }
  for (const [field, value, limit] of [['headline', headline, 100], ['location', location, 80]]) {
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim().length > limit) {
      return res.status(400).json({ message: 'Use a ' + field + ' of at most ' + limit + ' characters.' })
    }
    details[field] = value.trim()
  }

  if (website !== undefined) {
    if (!validLink(website)) return res.status(400).json({ message: 'Enter a valid HTTP or HTTPS website URL.' })
    details.website = website.trim()
  }
  if (socialLinks !== undefined) {
    if (!Array.isArray(socialLinks) || socialLinks.length > 5 || !socialLinks.every(validLink)) {
      return res.status(400).json({ message: 'Enter up to five HTTP or HTTPS social links.' })
    }
    details.socialLinks = [...new Set(socialLinks.map((link) => link.trim()).filter(Boolean))]
  }

  const clear = {}
  if (username !== undefined && username !== '') {
    details.username = normalizeUsername(username)
    if (!details.username) return res.status(400).json({ message: 'Choose a username of 3–30 characters.' })
  }

  if (mobile !== undefined) {
    if (typeof mobile === 'string' && !mobile.trim()) {
      details.pendingMobile = ''
      Object.assign(clear, { verifiedMobile: 1, mobileVerifiedAt: 1, smsVerificationSid: 1, smsVerificationNumber: 1 })
    } else {
      details.pendingMobile = normalizeMobile(mobile)
      if (!details.pendingMobile) return res.status(400).json({ message: 'Enter a mobile number with its country code.' })
    }
  }

  try {
    const user = await User.findByIdAndUpdate(
      req.userId,
      { $set: details, $unset: clear },
      { returnDocument: 'after', runValidators: true }
    ).select(fields)

    if (!user) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    res.json(toProfile(user))
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'That username is already in use.' })
    }
    res.status(500).json({ message: 'Could not save your profile.' })
  }
})

module.exports = router
