const { randomBytes, createHmac, createCipheriv, createDecipheriv, timingSafeEqual } = require('node:crypto')
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function secret() {
  const bytes = randomBytes(20)
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  return bits.match(/.{5}/g).map((chunk) => alphabet[parseInt(chunk, 2)]).join('')
}

function encryptionKey() {
  return createHmac('sha256', process.env.JWT_SECRET).update('gatherlane-totp-encryption-v1').digest()
}

function seal(value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const data = Buffer.concat([cipher.update(value, 'ascii'), cipher.final()])
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('hex')).join('.')
}

function unseal(value) {
  const [iv, tag, data] = value.split('.').map((part) => Buffer.from(part, 'hex'))
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv)
  cipher.setAuthTag(tag)
  return Buffer.concat([cipher.update(data), cipher.final()]).toString('ascii')
}

function counterFor(encrypted, code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null
  const bits = Array.from(unseal(encrypted), (char) => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((chunk) => parseInt(chunk, 2)))
  const now = Math.floor(Date.now() / 30000)
  for (const step of [now, now - 1, now + 1]) {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(step))
    const digest = createHmac('sha1', key).update(counter).digest()
    const value = ((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1000000).toString().padStart(6, '0')
    if (timingSafeEqual(Buffer.from(value), Buffer.from(code))) return step
  }
  return null
}

function recoveryHash(userId, code) {
  return createHmac('sha256', process.env.JWT_SECRET).update('recovery:' + userId + ':' + code.toLowerCase()).digest('hex')
}

async function verifySecondFactor(User, user, code) {
  const enrolled = user.twoFactor
  if (!enrolled?.encrypted) return true
  if (typeof code !== 'string' || !/^(?:\d{6}|[a-f0-9]{16})$/i.test(code)) return false
  const bucket = Math.floor(Date.now() / 600000)
  const enrollment = { _id: user._id, 'twoFactor.encrypted': enrolled.encrypted }
  await User.updateOne({ ...enrollment, $or: [{ 'twoFactor.rateBucket': null },
    { 'twoFactor.rateBucket': { $lt: bucket } }] }, {
    $set: { 'twoFactor.rateBucket': bucket, 'twoFactor.rateAttempts': 0 },
  }, { timestamps: false })
  const accepted = await User.updateOne({ ...enrollment, 'twoFactor.rateBucket': bucket,
    'twoFactor.rateAttempts': { $lt: 8 } },
  { $inc: { 'twoFactor.rateAttempts': 1 } }, { timestamps: false })
  if (!accepted.matchedCount) return false
  const step = counterFor(enrolled.encrypted, code)
  const filter = { _id: user._id, 'twoFactor.encrypted': enrolled.encrypted }
  let update
  if (step !== null) {
    filter['twoFactor.lastStep'] = { $lt: step }
    update = { $set: { 'twoFactor.lastStep': step } }
  } else if (code.length === 16) {
    const hash = recoveryHash(user.id, code)
    filter['twoFactor.recovery'] = hash
    update = { $pull: { 'twoFactor.recovery': hash } }
  } else return false
  return Boolean((await User.updateOne(filter, update, { timestamps: false })).modifiedCount)
}

module.exports = { secret, seal, counterFor, recoveryHash, verifySecondFactor }
