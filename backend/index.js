const express = require('express')
const { createServer } = require('node:http')
const path = require('node:path')
const mongoose = require('mongoose')
const User = require('./models/User')
const Post = require('./models/Post')
const Session = require('./models/Session')
const PendingSignup = require('./models/PendingSignup')
const Message = require('./models/Message')
const Notification = require('./models/Notification')
const authRoutes = require('./routes/auth')
const signupRoutes = require('./routes/signup')
const passwordResetRoutes = require('./routes/passwordReset')
const postRoutes = require('./routes/posts')
const commentRoutes = require('./routes/comments')
const settingsRoutes = require('./routes/settings')
const userRoutes = require('./routes/users')
const verificationRoutes = require('./routes/verification')
const peopleRoutes = require('./routes/people')
const discoverRoutes = require('./routes/discover')
const followRoutes = require('./routes/follows')
const notificationRoutes = require('./routes/notifications')
const groupsRoutes = require('./routes/groups')
const { Group, GroupMessage } = require('./models/Group')
const aiRoutes = require('./routes/ai')
const messageRoutes = require('./routes/messages')
const profilePhotoRoutes = require('./routes/profilePhoto')
const { attachNotificationSocket } = require('./services/notificationSocket')

const app = express()
if (process.env.RENDER === 'true') app.set('trust proxy', 1)
app.use(express.json())
app.use('/api/auth', authRoutes)
app.use('/api/auth', signupRoutes)
app.use('/api/auth', passwordResetRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/ai', aiRoutes)
app.use('/api/messages', messageRoutes)
app.use('/api/groups', groupsRoutes)
app.use('/api/users/me', profilePhotoRoutes)
app.use('/api/users/me/verification', verificationRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api/users', userRoutes)
app.use('/api/people/:id/follow', followRoutes)
app.use('/api/people', peopleRoutes)
app.use('/api/discover', discoverRoutes)
app.use('/api/posts', postRoutes)
app.use('/api/posts/:postId/comments', commentRoutes)
app.use('/api', (req, res) => res.status(404).json({ message: 'API route not found.' }))

if (process.env.NODE_ENV === 'production') {
  const frontend = path.resolve(__dirname, '../frontend/dist')
  app.use(express.static(frontend))
  app.get('/{*page}', (req, res, next) => {
    if (!req.accepts('html') || path.extname(req.path)) return next()
    res.set('Cache-Control', 'no-cache').sendFile(path.join(frontend, 'index.html'))
  })
}

async function start() {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'gatherlane' })
  await User.init()
  // Keep uniqueness in force while replacing the old index that required every account to have an email.
  const userIndexes = await User.collection.indexes()
  if (userIndexes.some((index) => index.name === 'unique_email_when_present' && index.unique && index.sparse) &&
      userIndexes.some((index) => index.name === 'email_1' && index.unique && !index.sparse &&
        index.key.email === 1 && Object.keys(index.key).length === 1)) {
    await User.collection.dropIndex('email_1').catch((error) => { if (error.code !== 27) throw error })
  }
  await Promise.all([Notification.init(), Session.init(), PendingSignup.init(), Message.init(), Group.init(), GroupMessage.init(), Post.init()])
  await require('./services/registration').cleanExpiredRegistrations()

  const server = createServer(app)
  attachNotificationSocket(server)

  const port = Number(process.env.PORT || 5000)
  server.listen(port, '0.0.0.0', () => {
    console.log('Connected to MongoDB. Gatherlane is running on port ' + server.address().port + '.')
  })
}

start().catch((error) => {
  console.error('Could not start the backend:', error.message)
  process.exitCode = 1
})
