const multer = require('multer')
const { matchesImageType, resizeImage } = require('../utils/images')

const maxPhotoBytes = 2 * 1024 * 1024
const maxBytes = 6 * 1024 * 1024
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxBytes + 1, files: 1, fields: 4, fieldSize: 100 * 1024 },
}).single('photo')

function handleMedia(req, res, next, chat = false) {
  upload(req, res, async (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE' || req.file?.size > maxBytes) {
      return res.status(413).json({ message: 'Choose a video up to 6 MB or a photo up to 2 MB.' })
    }

    if (error) {
      return res.status(400).json({ message: 'Send one media file and valid post details.' })
    }

    if (!req.file) return next()

    const { buffer, mimetype, size } = req.file

    if (chat && ['audio/webm', 'audio/ogg', 'application/pdf'].includes(mimetype)) {
      const valid = mimetype === 'audio/webm'
        ? buffer.subarray(0, 4).toString('hex') === '1a45dfa3' && buffer.subarray(0, 4096).includes(Buffer.from('A_OPUS'))
        : mimetype === 'audio/ogg'
          ? buffer.toString('ascii', 0, 4) === 'OggS' && buffer.subarray(0, 4096).includes(Buffer.from('OpusHead'))
          : buffer.toString('ascii', 0, 5) === '%PDF-'
      if (!valid) return res.status(400).json({ message: 'The voice note or PDF is invalid.' })
      req.postVideo = buffer
      req.postVideoType = mimetype
      req.chatMediaName = req.file.originalname.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120)
      return next()
    }

    if (mimetype === 'video/mp4' || mimetype === 'video/webm') {
      const valid = mimetype === 'video/mp4'
        ? buffer.toString('ascii', 4, 8) === 'ftyp'
        : buffer.subarray(0, 4).toString('hex') === '1a45dfa3' && buffer.subarray(0, 4096).includes(Buffer.from('webm'))

      if (!valid) return res.status(400).json({ message: 'Choose a valid MP4 or WebM video.' })

      req.postVideo = buffer
      req.postVideoType = mimetype
      return next()
    }

    if (size > maxPhotoBytes) {
      return res.status(413).json({ message: 'Choose a photo that is 2 MB or smaller.' })
    }

    if (!matchesImageType(buffer, mimetype)) {
      return res.status(400).json({ message: 'Choose a JPEG, PNG, WebP, MP4, or WebM file.' })
    }

    try {
      req.postPhoto = await resizeImage(req.file.buffer, 1200, 1200, {
        fit: 'inside',
        withoutEnlargement: true,
      })
    } catch {
      return res.status(400).json({ message: 'Choose a valid photo under 16 megapixels.' })
    }

    next()
  })
}

module.exports = (req, res, next) => handleMedia(req, res, next)
module.exports.readChatMedia = (req, res, next) => handleMedia(req, res, next, true)
