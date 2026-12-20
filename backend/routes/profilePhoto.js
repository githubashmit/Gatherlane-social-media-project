const express = require('express')
const { unlink } = require('node:fs/promises')
const path = require('node:path')
const User = require('../models/User')
const requireLogin = require('../middleware/requireLogin')
const { imageTypes, matchesImageType, resizeImage } = require('../utils/images')

const router = express.Router()
const directory = path.resolve(process.env.PROFILE_MEDIA_DIR || path.join(__dirname, '..', '.profile-media'))
const formats = {
  photo: { field: 'profilePhotoUrl', data: 'profilePhoto', width: 256, height: 256, limit: '1mb' },
  cover: { field: 'coverPhotoUrl', data: 'coverPhoto', width: 1440, height: 480, limit: '4mb' },
}

function diskPath(url) {
  const name = url?.match(/^\/profile-media\/([a-f0-9-]{36}\.webp)$/)?.[1]
  return name ? path.join(directory, name) : null
}

async function removeImage(url) {
  const file = diskPath(url)
  if (file) await unlink(file).catch(() => {})
}

async function sendProfileImage(req, res, id, kind) {
  const { field, data } = formats[kind]
  try {
    const user = await User.findById(id).select(field + ' +' + data)
    const file = diskPath(user?.[field])
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    if (user?.[data]?.length) return res.type('image/webp').send(user[data])
    if (file) return res.sendFile(file, (error) => {
      if (error && !res.headersSent) res.status(error.code === 'ENOENT' ? 404 : 500).json({ message: 'Image unavailable.' })
    })
    res.status(404).json({ message: 'No image uploaded.' })
  } catch {
    res.status(500).json({ message: 'Could not load the image.' })
  }
}

for (const [kind, { field, data, width, height, limit }] of Object.entries(formats)) {
  const readImage = express.raw({ type: imageTypes, limit, inflate: false })
  router.get('/' + kind, requireLogin, (req, res) => sendProfileImage(req, res, req.userId, kind))
  router.put('/' + kind, requireLogin, readImage, async (req, res) => {
    const type = req.is(imageTypes)
    if (!type) return res.status(415).json({ message: 'Choose a JPEG, PNG, or WebP image.' })
    if (!Buffer.isBuffer(req.body) || !matchesImageType(req.body, type)) {
      return res.status(400).json({ message: 'The selected file is not a valid image.' })
    }

    let photo
    try {
      photo = await resizeImage(req.body, width, height, { fit: 'cover' })
    } catch {
      return res.status(400).json({ message: 'Choose a valid image under 16 megapixels.' })
    }

    try {
      const update = { $set: { [field]: '/api/users/me/' + kind, [data]: photo } }
      const previous = await User.findByIdAndUpdate(req.userId, update).select(field)
      if (!previous) {
        return res.status(401).json({ message: 'Account not found.' })
      }
      await removeImage(previous[field])
      res.status(204).end()
    } catch {
      res.status(500).json({ message: 'Could not save the image.' })
    }
  })

  router.delete('/' + kind, requireLogin, async (req, res) => {
    try {
      const unset = { [field]: 1, [data]: 1 }
      const previous = await User.findByIdAndUpdate(req.userId, { $unset: unset }).select(field)
      if (!previous) return res.status(401).json({ message: 'Account not found.' })
      await removeImage(previous[field])
      res.status(204).end()
    } catch {
      res.status(500).json({ message: 'Could not remove the image.' })
    }
  })
}

router.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') return res.status(413).json({ message: 'The image exceeds the upload limit.' })
  if (error.type === 'encoding.unsupported') return res.status(415).json({ message: 'Send the image file directly.' })
  next(error)
})

module.exports = router
module.exports.sendProfileImage = sendProfileImage

module.exports.removeImage = removeImage
