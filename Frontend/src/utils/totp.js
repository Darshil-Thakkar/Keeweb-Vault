const DEFAULT_TOTP_PERIOD = 30
const DEFAULT_TOTP_DIGITS = 6
const DEFAULT_TOTP_ALGORITHM = 'SHA-1'

const normalizeTotpAlgorithm = (algorithm) => {
  const normalized = String(algorithm || DEFAULT_TOTP_ALGORITHM).trim().toUpperCase()
  if (normalized === 'SHA1') return 'SHA-1'
  if (normalized === 'SHA256') return 'SHA-256'
  if (normalized === 'SHA512') return 'SHA-512'
  return DEFAULT_TOTP_ALGORITHM
}

export const parseTotpInput = (rawValue) => {
  const value = String(rawValue || '').trim()
  if (!value) {
    return null
  }

  if (value.startsWith('data:')) {
    return { unsupported: true }
  }

  if (value.toLowerCase().startsWith('otpauth://')) {
    try {
      const url = new URL(value)
      const secret = url.searchParams.get('secret') || ''
      const period = Number(url.searchParams.get('period') || DEFAULT_TOTP_PERIOD)
      const digits = Number(url.searchParams.get('digits') || DEFAULT_TOTP_DIGITS)
      const algorithm = normalizeTotpAlgorithm(url.searchParams.get('algorithm'))

      return {
        secret,
        period: Number.isFinite(period) && period > 0 ? period : DEFAULT_TOTP_PERIOD,
        digits: Number.isFinite(digits) && digits > 0 ? digits : DEFAULT_TOTP_DIGITS,
        algorithm
      }
    } catch {
      return null
    }
  }

  return {
    secret: value,
    period: DEFAULT_TOTP_PERIOD,
    digits: DEFAULT_TOTP_DIGITS,
    algorithm: DEFAULT_TOTP_ALGORITHM
  }
}

const base32ToBytes = (input) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/=+$/g, '')

  if (!cleaned || /[^A-Z2-7]/.test(cleaned)) {
    throw new Error('Invalid TOTP secret format')
  }

  let bits = ''
  for (const char of cleaned) {
    const index = alphabet.indexOf(char)
    if (index === -1) {
      throw new Error('Invalid TOTP secret format')
    }
    bits += index.toString(2).padStart(5, '0')
  }

  const bytes = []
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2))
  }

  return new Uint8Array(bytes)
}

export const generateLocalTotpCode = async ({ secret, digits, period, algorithm }) => {
  const keyBytes = base32ToBytes(secret)
  const key = await window.crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: algorithm },
    false,
    ['sign']
  )

  const counter = Math.floor(Date.now() / 1000 / period)
  const counterBuffer = new ArrayBuffer(8)
  const view = new DataView(counterBuffer)
  view.setUint32(0, Math.floor(counter / 0x100000000), false)
  view.setUint32(4, counter >>> 0, false)

  const signatureBuffer = await window.crypto.subtle.sign('HMAC', key, counterBuffer)
  const signature = new Uint8Array(signatureBuffer)
  const offset = signature[signature.length - 1] & 0x0f
  const binary =
    ((signature[offset] & 0x7f) << 24) |
    ((signature[offset + 1] & 0xff) << 16) |
    ((signature[offset + 2] & 0xff) << 8) |
    (signature[offset + 3] & 0xff)

  const otp = (binary % 10 ** digits).toString().padStart(digits, '0')
  const secondsInPeriod = Math.floor(Date.now() / 1000) % period
  const secondsRemaining = Math.max(0, period - secondsInPeriod)

  return { otp, secondsRemaining }
}
