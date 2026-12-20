const express = require('express')
const Post = require('../models/Post')
const User = require('../models/User')
const { privacy, visiblePosts } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')

const router = express.Router()

router.get('/', requireLogin, privacy, async (req, res) => {
  try {
    const viewer = await User.findById(req.userId).select('+following')
    if (!viewer) return res.status(401).json({ message: 'Account not found.' })

    const [candidates, suggested] = await Promise.all([
      Post.find({
        ...await visiblePosts(req),
        visibility: { $ne: 'private' },
        authorId: { $nin: req.access.user?.mutedAccounts ?? [] },
        category: { $ne: 'story' },
        createdAt: { $gte: new Date(Date.now() - 7 * 86400000) },
      }).select('caption likedBy authorId').sort({ _id: -1 }).limit(100),
      User.find({
        _id: { $nin: [viewer._id, ...(viewer.following ?? []), ...req.access.hidden] },
        username: { $type: 'string' }, 'preferences.directory': { $ne: false },
      }).select('username headline').sort({ _id: -1 }).limit(4),
    ])

    const authorIds = candidates.flatMap(({ authorId }) => authorId ? [authorId] : [])
    const owners = new Set((await User.distinct('_id', { _id: { $in: authorIds } })).map(String))
    const recent = candidates.filter(({ authorId }) => owners.has(String(authorId)))
    const counts = new Map()
    const contributors = new Map()
    for (const post of recent) {
      for (const tag of new Set((post.caption.match(/#[\p{L}\p{N}_]{1,50}/gu) ?? []).map((item) => item.toLowerCase()))) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
        if (post.authorId) {
          if (!contributors.has(tag)) contributors.set(tag, new Set())
          contributors.get(tag).add(post.authorId.toString())
        }
      }
    }

    const topics = [...counts]
      .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
      .slice(0, 5)
      .map(([tag, count]) => ({ tag, count }))

    const communities = [...contributors]
      .map(([tag, authors]) => ({ tag, contributors: authors.size }))
      .filter((item) => item.contributors > 1)
      .sort((a, b) => b.contributors - a.contributors)
      .slice(0, 3)

    const popular = recent.map((post) => ({
      id: post.id,
      caption: post.caption.slice(0, 95),
      likes: post.likedBy?.length ?? 0,
    })).filter((post) => post.likes > 0)
      .sort((a, b) => b.likes - a.likes).slice(0, 3)

    res.set('Cache-Control', 'private, no-store').json({
      topics,
      communities,
      popular,
      suggested: suggested.map((person) => ({ id: person.id, username: person.username, headline: person.headline ?? '' })),
    })
  } catch {
    res.status(500).json({ message: 'Could not load discovery.' })
  }
})

module.exports = router
