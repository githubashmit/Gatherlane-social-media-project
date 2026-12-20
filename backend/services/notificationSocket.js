const { Server } = require('socket.io')
const mongoose = require('mongoose')
const Message = require('../models/Message')
const { accessFor, hasId } = require('./accountPrivacy')
const { Group } = require('../models/Group')
const { verifyAccessToken } = require('../middleware/requireLogin')

let io

function accountRoom(userId) {
  return 'account:' + userId.toString().toLowerCase()
}

function attachNotificationSocket(httpServer) {
  io = new Server(httpServer)

  io.use(async (socket, next) => {
    try {
      const auth = await verifyAccessToken(socket.handshake.auth.token)
      if (!Number.isFinite(auth.expiresAt)) throw new Error('Missing token expiration.')

      socket.data.userId = auth.sub
      socket.data.sessionId = auth.sid
      socket.data.expiresAt = auth.expiresAt
      next()
    } catch {
      next(new Error('Please log in again.'))
    }
  })

  io.on('connection', (socket) => {
    const remainingTime = socket.data.expiresAt - Date.now()

    if (remainingTime <= 0) {
      socket.disconnect(true)
      return
    }

    socket.join([accountRoom(socket.data.userId), 'session:' + socket.data.sessionId])
    const expiry = setTimeout(() => socket.disconnect(true), remainingTime)
    socket.on('messages:delivered', async (id) => {
      if (!mongoose.isObjectIdOrHexString(id) || socket.data.expiresAt <= Date.now()) return
      try {
        const message = await Message.findOneAndUpdate(
          { _id: id, recipientId: socket.data.userId, deliveredAt: null },
          { $set: { deliveredAt: new Date() } },
        ).select('senderId recipientId')
        if (message) notifyMessagesChanged(message.senderId, message.recipientId)
      } catch {
        // Opening the thread can still record the read receipt.
      }
    })
    let lastTyping = 0
    socket.on('messages:typing', async (payload) => {
      const { id, group } = payload ?? {}
      const now = Date.now()
      const userId = socket.data.userId
      if (!mongoose.isObjectIdOrHexString(id) || now >= socket.data.expiresAt || now - lastTyping < 1000) return
      lastTyping = now
      try {
        const access = await accessFor(userId)
        if (!access.user || access.user.deactivatedAt || access.user.preferences?.online === false) return
        if (group === true) {
          const chat = await Group.findOne({ _id: id, 'members.userId': userId }).select('members.userId')
          const rooms = chat?.members.filter((member) => !member.userId.equals(userId) && !hasId(access.hidden, member.userId)).map((member) => accountRoom(member.userId)) ?? []
          if (rooms.length) io.to(rooms).emit('messages:typing', { conversation: 'group/' + id, userId })
        } else if (id !== userId && !hasId(access.hidden, id) && await Message.exists({ thread: [id, userId].sort().join(':') })) {
          io.to(accountRoom(id)).emit('messages:typing', { conversation: userId, userId })
        }
      } catch {
        // Typing is transient and does not affect message delivery.
      }
    })
    socket.once('disconnect', () => clearTimeout(expiry))
  })

  return io
}

function isAccountOnline(userId) {
  return Boolean(io?.sockets.adapter.rooms.get(accountRoom(userId))?.size)
}

function notifyInboxChanged(userId, activity = false) {
  io?.to(accountRoom(userId)).emit('notifications:changed', activity)
}

function notifyMessagesChanged(senderId, recipientId, messageId, alert) {
  if (messageId) io?.to(accountRoom(recipientId)).emit('messages:incoming', messageId, alert)
  io?.to([accountRoom(senderId), accountRoom(recipientId)]).emit('messages:changed')
}

function notifyGroupChanged(userIds) {
  if (userIds.length) io?.to(userIds.map(accountRoom)).emit('messages:changed')
}

function disconnectAccountSockets(userId) {
  io?.in(accountRoom(userId)).disconnectSockets(true)
}

function disconnectSessionSockets(sessionId) {
  io?.in('session:' + sessionId).disconnectSockets(true)
}

module.exports = {
  attachNotificationSocket,
  notifyInboxChanged,
  notifyMessagesChanged,
  notifyGroupChanged,
  isAccountOnline,
  disconnectAccountSockets,
  disconnectSessionSockets,
}
