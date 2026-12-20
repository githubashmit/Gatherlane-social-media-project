const { permits, hasId } = require('./accountPrivacy')
const Post = require('../models/Post')
const { recordNotification, mentionedUsers } = require('./notificationEvents')
const { notifyInboxChanged } = require('./notificationSocket')

async function savePostComment(postId, comment, visibility, access) {
  const recipients = await Post.db.transaction(async (session) => {
    const filter = { _id: postId, ...visibility }
    if (comment.replyTo) filter['comments._id'] = comment.replyTo
    const post = await Post.findOneAndUpdate(filter, { $push: { comments: comment } },
      { session, runValidators: true, timestamps: false }).select('authorId visibility +comments')

    if (!post) return null
    const targets = new Map()
    if (post.visibility !== 'private') {
      for (const person of await mentionedUsers(comment.text, session)) {
        if (permits(person, 'mentions', comment.authorId) && !hasId(access.hidden, person.id)) targets.set(person.id, 'mention')
      }
    }
    if (post.authorId) targets.set(String(post.authorId), 'comment')
    const parent = comment.replyTo && post.comments.id(comment.replyTo)
    if (parent?.authorId) targets.set(String(parent.authorId), 'reply')

    const notified = []
    for (const [recipientId, type] of targets) {
      if (hasId(access.hidden, recipientId)) continue
      if (await recordNotification({ recipientId, actorId: comment.authorId, type, postId,
        commentId: comment._id, detail: comment.text.slice(0, 180),
        eventKey: 'comment:' + comment._id }, session)) notified.push(recipientId)
    }
    return notified
  })

  recipients?.forEach((id) => notifyInboxChanged(id, true))
  return Boolean(recipients)
}

module.exports = savePostComment
