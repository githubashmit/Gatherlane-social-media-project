const express = require('express')
const mongoose = require('mongoose')
const Post = require('../models/Post')
const User = require('../models/User')
const { recordNotification, mentionedUsers } = require('../services/notificationEvents')
const { notifyInboxChanged } = require('../services/notificationSocket')
const { visiblePosts, permits, accessFor, hasId, privacy } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')
const readPostPhoto = require('../middleware/readPostPhoto')

const router = express.Router()

function toFeedPost(post, viewerId, username, metadata = {}) {
  const likedBy = post.likedBy ?? []
  return {
    id: post._id.toString(),
    author: username ? '@' + username : 'Account without a username',
    caption: post.caption,
    createdAt: post.createdAt,
    visibility: post.visibility ?? 'community',
    feeling: post.feeling ?? '',
    hasVideo: Boolean(post.videoType),
    ...metadata,
    category: post.category ?? 'update',
    expiresAt: post.expiresAt ?? null,
    authorId: post.authorId?.toString() ?? null,
    likeCount: likedBy.length,
    hasPhoto: Boolean(post.hasPhoto),
    liked: Boolean(viewerId && likedBy.some((id) => id.toString() === viewerId)),
  }
}

async function serializePosts(posts, viewer) {
  const authorIds = [...new Set(posts.flatMap((post) => post.authorId ? [post.authorId.toString()] : []))]
  const [authors, counts] = await Promise.all([
    User.find({ _id: { $in: authorIds } }).select('username emailVerifiedAt'),
    Post.aggregate([
      { $match: { _id: { $in: posts.map((post) => post._id) } } },
      { $project: { count: { $size: { $ifNull: ['$comments', []] } } } },
    ]),
  ])
  const byAuthor = new Map(authors.map((author) => [author.id, author]))
  const byPost = new Map(counts.map((item) => [item._id.toString(), item.count]))
  const savedIds = new Set((viewer.savedPosts ?? []).map(String))

  return posts.flatMap((post) => {
    const author = byAuthor.get(post.authorId?.toString())
    if (!author) return []
    return [toFeedPost(post, viewer.id, author.username, {
      verified: Boolean(author?.emailVerifiedAt),
      commentCount: byPost.get(post.id) ?? 0,
      saved: savedIds.has(post.id),
    })]
  })
}

router.get('/', requireLogin, privacy, async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const filter = {
      ...await visiblePosts(req),
      category: req.query.feed === 'stories' ? 'story' : { $ne: 'story' },
    }

    const viewer = await User.findById(req.userId).select('+following +savedPosts')

    if (!viewer) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    if (['all', 'following', 'stories', 'opportunities'].includes(req.query.feed ?? 'all') && req.access.user?.mutedAccounts?.length) {
      filter.$nor.push({ authorId: { $in: req.access.user.mutedAccounts } })
    }
    if (['mine', 'media'].includes(req.query.feed)) filter.authorId = viewer._id
    if (req.query.feed === 'media') filter.$and = [{ $or: [{ hasPhoto: true }, { videoType: { $exists: true } }] }]
    if (req.query.feed === 'liked') filter.likedBy = viewer._id
    if (req.query.feed === 'following') filter.authorId = { $in: viewer.following ?? [] }
    if (req.query.feed === 'saved') filter._id = { $in: viewer.savedPosts ?? [] }
    if (req.query.feed === 'opportunities') filter.category = 'opportunity'

    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : ''
    if (query) filter.caption = new RegExp(query.replace(/[.*+?^$(){}|[\]\\]/g, (symbol) => '\\' + symbol), 'i')

    if (req.query.before) {
      if (!mongoose.isObjectIdOrHexString(req.query.before)) {
        return res.status(400).json({ message: 'Invalid feed cursor.' })
      }
      filter._id = { ...filter._id, $lt: req.query.before }
    }

    const pageSize = 12
    const posts = []
    while (posts.length <= pageSize) {
      const batch = await Post.find(filter).sort({ _id: -1 }).limit(pageSize + 1)
      posts.push(...await serializePosts(batch, viewer))
      if (batch.length < pageSize + 1) break
      filter._id = { ...filter._id, $lt: batch.at(-1)._id }
    }
    if (posts.length > pageSize) res.set('X-Next-Cursor', posts[pageSize - 1].id)
    res.json(posts.slice(0, pageSize))
  } catch {
    res.status(500).json({ message: 'Could not load posts.' })
  }
})

router.post('/', requireLogin, readPostPhoto, async (req, res) => {
  const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim() : ''

  const category = req.body?.category ?? 'update'
  const visibility = req.body?.visibility ?? (await User.findById(req.userId).select('preferences'))?.preferences?.audience ?? 'community'
  const feeling = typeof req.body?.feeling === 'string' ? req.body.feeling.trim() : ''

  if (!['community', 'private'].includes(visibility) || feeling.length > 40) {
    return res.status(400).json({ message: 'Choose a valid visibility and a shorter feeling or activity.' })
  }

  if (!['update', 'opportunity', 'story'].includes(category)) {
    return res.status(400).json({ message: 'Choose a valid post type.' })
  }

  if (!caption && !req.postPhoto && !req.postVideo) {
    return res.status(400).json({ message: 'Write a caption or attach a photo or video.' })
  }

  try {
    const user = await User.findById(req.userId)

    if (!user) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    if (!user.username) {
      return res.status(409).json({ message: 'Choose a username in My profile before publishing a post.' })
    }

    const { post, recipients } = await Post.db.transaction(async (session) => {
      const [post] = await Post.create([{
        author: '@' + user.username,
        authorId: user._id,
        caption,
        category,
        visibility,
        feeling,
        expiresAt: category === 'story' ? new Date(Date.now() + 24 * 60 * 60 * 1000) : undefined,
        photo: req.postPhoto,
        video: req.postVideo,
        videoType: req.postVideoType,
        hasPhoto: Boolean(req.postPhoto),
      }], { session })
      const recipients = []
      if (visibility !== 'private') {
        const access = await accessFor(req.userId)
        for (const person of await mentionedUsers(caption, session)) {
          if (hasId(access.hidden, person.id) || !permits(person, 'mentions', req.userId) ||
              (user.preferences?.privateAccount && !person.following?.some((id) => id.equals(req.userId)))) continue
          if (await recordNotification({ recipientId: person.id, actorId: req.userId,
            type: 'mention', postId: post.id, eventKey: 'mention:post:' + post.id }, session)) recipients.push(person.id)
        }
      }
      return { post, recipients }
    })
    recipients.forEach((id) => notifyInboxChanged(id, true))

    res.status(201).json(toFeedPost(post, req.userId, user.username, { verified: Boolean(user.emailVerifiedAt), commentCount: 0, saved: false }))
  } catch {
    res.status(500).json({ message: 'Could not save the post.' })
  }
})

async function sendMedia(req, res) {
  const postId = req.params.id

  if (!mongoose.isObjectIdOrHexString(postId)) {
    return res.status(400).json({ message: 'Invalid post ID.' })
  }

  try {
    const video = req.route.path === '/:id/video'
    const post = await Post.findOne({ _id: postId, ...await visiblePosts(req) })
      .select(video ? 'video videoType authorId' : 'photo authorId')
    const media = video ? post?.video : post?.photo

    if (!media?.length || !post.authorId || !(await User.exists({ _id: post.authorId }))) {
      return res.status(404).json({ message: 'Media not found.' })
    }

    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    }).type(video ? post.videoType : 'image/webp').send(media)
  } catch {
    res.status(500).json({ message: 'Could not load the media.' })
  }
}

router.get('/:id/photo', requireLogin, sendMedia)
router.get('/:id/video', requireLogin, sendMedia)

router.get('/:id', requireLogin, async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ message: 'Invalid post ID.' })
  }

  try {
    const post = await Post.findOne({ _id: req.params.id, ...await visiblePosts(req) })
    if (!post) return res.status(404).json({ message: 'Post not found.' })

    const viewer = await User.findById(req.userId).select('+savedPosts')
    if (!viewer) return res.status(401).json({ message: 'Account not found.' })

    const [details] = await serializePosts([post], viewer)
    if (!details) return res.status(404).json({ message: 'Post not found.' })
    res.set('Cache-Control', 'private, no-store').json(details)
  } catch {
    res.status(500).json({ message: 'Could not load this post.' })
  }
})

router.patch('/:id', requireLogin, async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ message: 'Invalid post ID.' })
  const { caption, visibility } = req.body ?? {}
  if (typeof caption !== 'string' || caption.trim().length > 10000 || !['community', 'private'].includes(visibility)) {
    return res.status(400).json({ message: 'Enter a valid caption and visibility.' })
  }
  const filter = { _id: req.params.id, authorId: req.userId, ...Post.activePosts() }
  if (!caption.trim()) filter.$or = [{ hasPhoto: true }, { videoType: { $exists: true } }]
  try {
    const post = await Post.findOneAndUpdate(filter, { $set: { caption: caption.trim(), visibility } },
      { returnDocument: 'after', runValidators: true })
    if (!post) return res.status(404).json({ message: 'Post unavailable or a caption is required.' })
    res.json({ caption: post.caption, visibility: post.visibility })
  } catch {
    res.status(500).json({ message: 'Could not edit the post.' })
  }
})

router.delete('/:id', requireLogin, async (req, res) => {
  const postId = req.params.id

  if (!mongoose.isObjectIdOrHexString(postId)) {
    return res.status(400).json({ message: 'Invalid post ID.' })
  }

  try {
    const post = await Post.findOneAndDelete({
      _id: postId,
      authorId: req.userId,
    })

    if (!post) {
      return res.status(404).json({
        message: 'Could not find a post you own with that ID.',
      })
    }

    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not delete the post.' })
  }
})

async function updateLike(req, res) {
  const postId = req.params.id

  if (!mongoose.isObjectIdOrHexString(postId)) {
    return res.status(400).json({ message: 'Invalid post ID.' })
  }

  const update = req.method === 'PUT'
    ? { $addToSet: { likedBy: req.userId } }
    : { $pull: { likedBy: req.userId } }

  try {
    const result = await Post.db.transaction(async (session) => {
      const previous = await Post.findOneAndUpdate(
        { _id: postId, ...await visiblePosts(req) }, update, { session, timestamps: false }
      ).select('authorId likedBy')

      if (!previous) return null

      const likedBy = previous.likedBy ?? []
      const previouslyLiked = likedBy.some((id) => id.toString() === req.userId)
      const liked = req.method === 'PUT'
      const recipientId = liked && !previouslyLiked && previous.authorId &&
        previous.authorId.toString() !== req.userId ? previous.authorId : null

      const added = recipientId && await recordNotification({ recipientId, actorId: req.userId, postId,
        type: 'like', groupKey: 'like:' + postId, eventKey: 'like:' + postId + ':' + req.userId }, session)

      return { liked, likeCount: likedBy.length + Number(liked) - Number(previouslyLiked), recipientId: added ? recipientId : null }
    })

    if (!result) return res.status(404).json({ message: 'Post not found.' })
    if (result.recipientId) notifyInboxChanged(result.recipientId, true)
    res.json({ id: postId, liked: result.liked, likeCount: result.likeCount })
  } catch {
    res.status(500).json({ message: 'Could not update the like.' })
  }
}

router.put('/:id/like', requireLogin, updateLike)
router.delete('/:id/like', requireLogin, updateLike)

async function updateSavedPost(req, res) {
  const postId = req.params.id
  const saved = req.method === 'PUT'

  if (!mongoose.isObjectIdOrHexString(postId)) {
    return res.status(400).json({ message: 'Invalid post ID.' })
  }

  try {
    if (saved && !(await Post.exists({ _id: postId, category: { $ne: 'story' }, ...await visiblePosts(req) }))) {
      return res.status(404).json({ message: 'Post not found.' })
    }

    const update = saved
      ? { $addToSet: { savedPosts: postId } }
      : { $pull: { savedPosts: postId } }
    const result = await User.updateOne({ _id: req.userId }, update, { timestamps: false })

    if (!result.matchedCount) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    res.json({ saved })
  } catch {
    res.status(500).json({ message: 'Could not update this saved post.' })
  }
}

router.put('/:id/save', requireLogin, updateSavedPost)
router.delete('/:id/save', requireLogin, updateSavedPost)

module.exports = router
