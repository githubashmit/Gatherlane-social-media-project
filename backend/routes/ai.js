const express = require('express')
const mongoose = require('mongoose')
const requireLogin = require('../middleware/requireLogin')
const { Group, GroupMessage } = require('../models/Group')
const { notifyGroupChanged } = require('../services/notificationSocket')
const { accessFor } = require('../services/accountPrivacy')
const { aiError, capabilities, ask } = require('../services/gatherlaneAi')

const router = express.Router()
const value = (text) => typeof text === 'string' ? text.trim() : ''
router.use(requireLogin, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

router.get('/', (req, res) => res.json(capabilities()))

router.post('/ask', async (req, res) => {
  const prompt = value(req.body?.prompt)
  const sharedText = value(req.body?.sharedText)
  if (!prompt || prompt.length > 4000 || sharedText.length > 2000) {
    throw aiError(400, 'Enter a question up to 4,000 characters and optional shared text up to 2,000 characters.')
  }
  res.json(await ask(req.userId, prompt, { sharedText }))
})


router.post('/groups/:groupId/messages/:messageId', async (req, res) => {
  const { groupId, messageId } = req.params
  if (![groupId, messageId].every((id) => mongoose.isObjectIdOrHexString(id))) throw aiError(404, 'Group message not found.')
  const groupFilter = { _id: groupId, 'members.userId': req.userId, aiEnabled: true }
  if (!(await Group.exists(groupFilter))) throw aiError(404, 'Group unavailable or Gatherlane AI is disabled.')
  const filter = { _id: messageId, groupId, senderId: req.userId, assistant: { $ne: true }, forwarded: { $ne: true } }
  const message = await GroupMessage.findOne(filter).select('text replyTo')
  if (!message) throw aiError(404, 'Group message not found.')
  const tag = /(?:^|\s)@GatherlaneAI(?=\s|$)/i
  const prompt = message.text.replace(tag, '').trim()
  if (!tag.test(message.text) || !prompt) throw aiError(400, 'Mention @GatherlaneAI and include a question.')
  let sharedText = ''
  if (req.body?.shareReply === true && message.replyTo) {
    const { hidden } = await accessFor(req.userId)
    const quoted = await GroupMessage.findOne({ _id: message.replyTo, groupId, senderId: { $nin: hidden },
      hiddenFor: { $ne: req.userId } }).select('text')
    if (!quoted?.text) throw aiError(404, 'The selected text is unavailable.')
    sharedText = quoted.text
  }
  const replyFilter = { groupId, replyTo: messageId, senderId: req.userId, assistant: true }
  const previous = await GroupMessage.findOne(replyFilter).select('_id')
  if (previous) return res.json({ messageId: previous.id })
  const { answer } = await ask(req.userId, prompt, { sharedText, group: true })
  const saved = await Group.db.transaction(async (session) => {
    const group = await Group.findOneAndUpdate(groupFilter, { $set: { updatedAt: new Date() } }, { session })
    if (!group || !(await GroupMessage.exists({ ...filter, text: message.text }).session(session))) {
      throw aiError(409, 'The group or original message changed while AI was answering.')
    }
    const existing = await GroupMessage.findOne(replyFilter).session(session).select('_id')
    if (existing) return { replyId: existing.id, members: [] }
    const [reply] = await GroupMessage.create([{
      groupId, senderId: req.userId, assistant: true, text: answer, replyTo: messageId,
    }], { session })
    return { replyId: reply.id, members: group.members.map((member) => member.userId) }
  })
  notifyGroupChanged(saved.members)
  res.json({ messageId: saved.replyId })

})

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  if (error.status) return res.status(error.status).json({ message: error.message })
  res.status(500).json({ message: 'Could not complete this AI action.' })
})
module.exports = router
