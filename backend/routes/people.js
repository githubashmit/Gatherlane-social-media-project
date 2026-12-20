const express = require('express')
const mongoose = require('mongoose')
const User = require('../models/User')
const Post = require('../models/Post')
const { sendProfileImage } = require('./profilePhoto')
const { privacy, visiblePosts, hasId } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')

const router = express.Router()
router.use(requireLogin, privacy, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

router.get('/', async (req, res) => {
  const query = typeof req.query.name === 'string' ? req.query.name.trim() : ''
  const usernameOnly = query.startsWith('@')
  const name = usernameOnly ? query.slice(1) : query

  if (!name || name.length > 80) {
    return res.status(400).json({ message: 'Enter a name between 1 and 80 characters.' })
  }

  const literalName = name.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')

  try {
    const pattern = new RegExp(literalName, 'i')
    const filter = usernameOnly
      ? { username: pattern }
      : { $or: [{ name: pattern }, { headline: pattern }, { username: pattern }] }
    const people = await User.find({ ...filter, _id: { $nin: req.access.hidden }, 'preferences.directory': { $ne: false } })
      .select('name headline username')
      .sort({ name: 1, _id: 1 })
      .limit(15)

    res.json(people.map((person) => ({ id: person.id, name: person.name, headline: person.headline ?? '', username: person.username ?? '' })))
  } catch {
    res.status(500).json({ message: 'Could not search for people.' })
  }
})

router.use('/:id', (req, res, next) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ message: 'Invalid account ID.' })
  }
  if (hasId(req.access.hidden, req.params.id)) return res.status(404).json({ message: 'Profile not found.' })
  next()
})

router.get(['/:id/followers', '/:id/following'], async (req, res) => {
  const { id } = req.params
  const { after } = req.query
  if (after && !mongoose.isObjectIdOrHexString(after)) return res.status(400).json({ message: 'Invalid page cursor.' })
  try {
    const [person, viewer] = await Promise.all([
      User.findById(id).select('+following preferences'),
      User.findById(req.userId).select('+following'),
    ])
    if (!person || (person.preferences?.privateAccount && person.id !== req.userId && !hasId(viewer?.following ?? [], person.id))) return res.status(404).json({ message: 'Profile not found.' })
    const filter = req.path.endsWith('/followers') ? { following: id } : { _id: { $in: person.following ?? [] } }
    filter._id = { ...filter._id, $nin: req.access.hidden }
    if (after) filter._id = { ...filter._id, $gt: after }
    const people = await User.find(filter).select('name username').sort({ _id: 1 }).limit(26)
    const following = new Set((viewer?.following ?? []).map(String))
    res.json({
      people: people.slice(0, 25).map(({ id, name, username }) => ({ id, name, username, following: following.has(id) })),
      next: people.length > 25 ? people[24].id : '',
    })
  } catch {
    res.status(500).json({ message: 'Could not load accounts.' })
  }
})

router.get('/:id', async (req, res) => {
  try {
    const person = await User.findById(req.params.id).select('name bio headline location username website socialLinks emailVerifiedAt coverPhotoUrl preferences +followRequests')

    if (!person) {
      return res.status(404).json({ message: 'Profile not found.' })
    }

    const isOwnProfile = person.id === req.userId
    const [posts, follow] = await Promise.all([
      Post.find({ ...await visiblePosts(req), authorId: person._id, category: { $ne: 'story' } })
        .select('caption hasPhoto videoType')
        .sort({ createdAt: -1, _id: -1 })
        .limit(20),
      isOwnProfile ? null : User.exists({ _id: req.userId, following: person._id }),
    ])

    const privateProfile = Boolean(person.preferences?.privateAccount && !isOwnProfile && !follow)
    res.json({
      id: person.id, privateProfile, pendingFollow: hasId(person.followRequests ?? [], req.userId),
      name: person.name,
      bio: privateProfile ? '' : person.bio ?? '',
      headline: privateProfile ? '' : person.headline ?? '',
      location: privateProfile ? '' : person.location ?? '',
      username: person.username ?? '',
      website: privateProfile ? '' : person.website ?? '',
      socialLinks: privateProfile ? [] : person.socialLinks ?? [],
      verified: Boolean(person.emailVerifiedAt),
      hasCover: !privateProfile && Boolean(person.coverPhotoUrl),
      isOwnProfile,
      following: Boolean(follow),
      posts: posts.map((post) => ({
        id: post.id,
        caption: post.caption,
        hasPhoto: Boolean(post.hasPhoto),
        hasVideo: Boolean(post.videoType),
      })),
    })
  } catch {
    res.status(500).json({ message: 'Could not load this profile.' })
  }
})

router.get('/:id/photo', (req, res) => sendProfileImage(req, res, req.params.id, 'photo'))
router.get('/:id/cover', async (req, res) => {
  if (req.params.id !== req.userId && !hasId(req.access.user?.following ?? [], req.params.id) &&
      await User.exists({ _id: req.params.id, 'preferences.privateAccount': true })) return res.sendStatus(404)
  sendProfileImage(req, res, req.params.id, 'cover')
})

module.exports = router
