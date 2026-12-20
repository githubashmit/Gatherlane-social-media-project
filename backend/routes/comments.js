const express = require('express')
const mongoose = require('mongoose')
const Post = require('../models/Post')
const User = require('../models/User')
const { visiblePosts, accessFor, hasId } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')
const savePostComment = require('../services/savePostComment')

const router = express.Router({ mergeParams: true })

function toComment(comment, username) {
  return {
    id: comment._id.toString(),
    author: username ? '@' + username : 'Account without a username',
    authorId: comment.authorId?.toString() ?? null,
    text: comment.text,
    createdAt: comment.createdAt,
    replyTo: comment.replyTo?.toString() ?? null,
    editedAt: comment.editedAt ?? null,
  }
}

function validatePostId(req, res, next) {
  if (!mongoose.isObjectIdOrHexString(req.params.postId)) {
    return res.status(400).json({ message: 'Invalid post ID.' })
  }

  next()
}

router.get('/', requireLogin, validatePostId, async (req, res) => {
  try {
    const post = await Post.findOne({ _id: req.params.postId, ...await visiblePosts(req) }).select('+comments').lean()

    if (!post) {
      return res.status(404).json({ message: 'Post not found.' })
    }

    const access = await accessFor(req.userId)
    const comments = (post.comments ?? []).filter((comment) => !hasId(access.hidden, comment.authorId))
    const authorIds = [...new Set(comments.flatMap((comment) => comment.authorId ? [comment.authorId.toString()] : []))]
    const authors = await User.find({ _id: { $in: authorIds } }).select('username')
    const usernames = new Map(authors.map((author) => [author.id, author.username]))

    res.set('Cache-Control', 'no-store').json(
      comments.map((comment) => toComment(comment, usernames.get(comment.authorId?.toString())))
    )
  } catch {
    res.status(500).json({ message: 'Could not load comments.' })
  }
})

router.post('/', requireLogin, validatePostId, async (req, res) => {
  const replyTo = req.body?.replyTo || undefined
  if (replyTo && !mongoose.isObjectIdOrHexString(replyTo)) return res.status(400).json({ message: 'Invalid reply.' })
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : ''

  if (!text || text.length > 500) {
    return res.status(400).json({ message: 'Enter a comment between 1 and 500 characters.' })
  }

  try {
    const user = await User.findById(req.userId).select('username')

    if (!user) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    if (!user.username) {
      return res.status(409).json({ message: 'Choose a username in My profile before commenting.' })
    }

    const comment = {
      _id: new mongoose.Types.ObjectId(),
      authorId: user._id,
      author: '@' + user.username,
      text,
      createdAt: new Date(),
      replyTo,
    }

    const saved = await savePostComment(req.params.postId, comment, await visiblePosts(req), await accessFor(req.userId))

    if (!saved) {
      return res.status(404).json({ message: 'Post or parent comment not found.' })
    }

    res.status(201).json(toComment(comment, user.username))
  } catch {
    res.status(500).json({ message: 'Could not save the comment.' })
  }
})

router.patch('/:commentId', requireLogin, validatePostId, async (req, res) => {
  const { postId, commentId } = req.params
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : ''

  if (!mongoose.isObjectIdOrHexString(commentId)) {
    return res.status(400).json({ message: 'Invalid comment ID.' })
  }

  if (!text || text.length > 500) {
    return res.status(400).json({ message: 'Enter a comment between 1 and 500 characters.' })
  }

  const ownedComment = { _id: commentId, authorId: req.userId }
  const editedAt = new Date()

  try {
    const result = await Post.updateOne(
      { _id: postId, ...await visiblePosts(req), comments: { $elemMatch: ownedComment } },
      { $set: { 'comments.$.text': text, 'comments.$.editedAt': editedAt } },
      { runValidators: true, timestamps: false }
    )

    if (!result.matchedCount) {
      return res.status(404).json({ message: 'Could not find a comment you own on this post.' })
    }

    res.json({ id: commentId, text, editedAt })
  } catch {
    res.status(500).json({ message: 'Could not edit the comment.' })
  }
})

router.delete('/:commentId', requireLogin, validatePostId, async (req, res) => {
  const { postId, commentId } = req.params

  if (!mongoose.isObjectIdOrHexString(commentId)) {
    return res.status(400).json({ message: 'Invalid comment ID.' })
  }

  const ownedComment = { _id: commentId, authorId: req.userId }

  try {
    const result = await Post.updateOne(
      { _id: postId, ...await visiblePosts(req), comments: { $elemMatch: ownedComment } },
      { $pull: { comments: ownedComment } },
      { timestamps: false }
    )

    if (!result.modifiedCount) {
      return res.status(404).json({ message: 'Could not find a comment you own on this post.' })
    }

    res.status(204).end()
  } catch {
    res.status(500).json({ message: 'Could not delete the comment.' })
  }
})

module.exports = router
