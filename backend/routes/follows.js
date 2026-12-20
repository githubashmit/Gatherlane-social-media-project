const express = require('express')
const mongoose = require('mongoose')
const User = require('../models/User')
const { recordNotification } = require('../services/notificationEvents')
const { notifyInboxChanged } = require('../services/notificationSocket')
const { privacy, hasId } = require('../services/accountPrivacy')
const requireLogin = require('../middleware/requireLogin')

const router = express.Router({ mergeParams: true })

async function updateFollow(req, res) {
  const targetId = req.params.id

  if (!mongoose.isObjectIdOrHexString(targetId)) {
    return res.status(400).json({ message: 'Invalid account ID.' })
  }

  if (targetId.toLowerCase() === req.userId.toLowerCase()) {
    return res.status(400).json({ message: 'You cannot follow yourself.' })
  }

  const following = req.method === 'PUT'

  try {
    if (hasId(req.access.hidden, targetId)) return res.status(404).json({ message: 'Profile not found.' })
    if (following && !hasId(req.access.user?.following ?? [], targetId) &&
        await User.exists({ _id: targetId, 'preferences.privateAccount': true })) {
      const result = await User.updateOne({ _id: targetId, blocked: { $ne: req.userId } }, { $addToSet: { followRequests: req.userId } })
      if (result.modifiedCount) {
        await recordNotification({ recipientId: targetId, actorId: req.userId, type: 'follow',
          eventKey: 'follow-request:' + req.userId, detail: 'requested to follow you.' })
        notifyInboxChanged(targetId, true)
      }
      return res.json({ following: false, pending: true })
    }
    if (!following) await User.updateOne({ _id: targetId }, { $pull: { followRequests: req.userId } })
    if (following && !(await User.exists({ _id: targetId }))) {
      return res.status(404).json({ message: 'Profile not found.' })
    }

    const actor = { _id: req.userId }
    const result = following
      ? await User.db.transaction(async (session) => {
        const updated = await User.updateOne(
          actor,
          { $addToSet: { following: targetId } },
          { session, timestamps: false }
        )

        const notified = updated.modifiedCount && await recordNotification({
          recipientId: targetId, actorId: req.userId, type: 'follow', eventKey: 'follow:' + req.userId,
        }, session)
        return { matchedCount: updated.matchedCount, notified }
      })
      : await User.updateOne(actor, { $pull: { following: targetId } }, { timestamps: false })

    if (!result.matchedCount) {
      return res.status(401).json({ message: 'Account not found. Log in again.' })
    }

    if (result.notified) notifyInboxChanged(targetId, true)

    res.json({ following })
  } catch {
    res.status(500).json({ message: 'Could not update this follow.' })
  }
}

router.put('/', requireLogin, privacy, updateFollow)
router.delete('/', requireLogin, privacy, updateFollow)

module.exports = router
