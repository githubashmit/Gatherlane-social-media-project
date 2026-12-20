const sharp = require('sharp')

const imageTypes = ['image/jpeg', 'image/png', 'image/webp']

function matchesImageType(bytes, type) {
  if (type === 'image/jpeg') return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
  if (type === 'image/png') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  if (type === 'image/webp') {
    return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  }
  return false
}

function resizeImage(bytes, width, height, options) {
  return sharp(bytes, { limitInputPixels: 16_000_000 })
    .rotate()
    .resize(width, height, options)
    .webp({ quality: 82 })
    .toBuffer()
}

module.exports = { imageTypes, matchesImageType, resizeImage }
