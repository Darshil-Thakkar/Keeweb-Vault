/**
 * Zero-Knowledge Encryption Utilities
 * All encryption happens CLIENT-SIDE ONLY
 * Master password never leaves browser
 * Server stores only encrypted gibberish
 */

/**
 * Derive encryption key from master password using PBKDF2
 * Industry standard: 600,000 iterations
 * Input: Master Password + Salt (stable user identifier)
 * Output: 256-bit encryption key
 */
export async function deriveKeyFromPassword(masterPassword, saltValue) {
  try {
    // Encode inputs
    const encoder = new TextEncoder()
    const passwordData = encoder.encode(masterPassword)
    const saltData = encoder.encode(String(saltValue || ''))

    // Import password as a key
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      passwordData,
      { name: 'PBKDF2' },
      false,
      ['deriveBits', 'deriveKey']
    )

    // Derive key using PBKDF2
    const derivedKey = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltData,
        iterations: 600000, // NIST recommendation
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )

    return derivedKey
  } catch (error) {
    console.error('Key derivation failed:', error)
    throw new Error(`Failed to derive encryption key: ${error.message}`)
  }
}

/**
 * Encrypt data using AES-256-GCM
 * Returns object with encryptedData, iv, and authTag
 */
export async function encryptData(data, derivedKey) {
  try {
    // Generate random IV (12 bytes is recommended for GCM)
    const iv = window.crypto.getRandomValues(new Uint8Array(12))

    // Convert data to JSON and encode
    const encoder = new TextEncoder()
    const plaintext = encoder.encode(JSON.stringify(data))

    // Encrypt using AES-256-GCM
    const encryptedBuffer = await window.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: iv
      },
      derivedKey,
      plaintext
    )

    // Convert to hex strings for safe transmission
    return {
      encryptedData: bufferToHex(encryptedBuffer),
      iv: bufferToHex(iv),
      authTag: bufferToHex(encryptedBuffer.slice(-16)) // Last 16 bytes are auth tag in GCM
    }
  } catch (error) {
    console.error('Encryption failed:', error)
    throw new Error(`Encryption failed: ${error.message}`)
  }
}

/**
 * Decrypt data using AES-256-GCM
 * Input: object with encryptedData, iv, authTag (as hex strings)
 * Output: decrypted data object
 */
export async function decryptData(encryptedPayload, derivedKey) {
  try {
    if (!encryptedPayload || typeof encryptedPayload !== 'object') {
      throw new Error('Invalid encrypted payload')
    }

    const { encryptedData, iv, authTag } = encryptedPayload

    if (typeof encryptedData !== 'string' || typeof iv !== 'string') {
      throw new Error('Encrypted payload must include hex encoded encryptedData and iv')
    }

    // Some legacy records store GCM auth tag separately.
    // If authTag is present and not already appended, reconstruct full ciphertext+tag.
    const normalizedEncryptedHex = normalizeAesGcmCipherHex(encryptedData, authTag)

    // Convert hex strings back to buffers
    const encryptedBuffer = hexToBuffer(normalizedEncryptedHex)
    const ivBuffer = hexToBuffer(iv)

    // Decrypt using AES-256-GCM
    const decryptedBuffer = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivBuffer
      },
      derivedKey,
      encryptedBuffer
    )

    // Decode to string and parse JSON
    const decoder = new TextDecoder()
    const plaintext = decoder.decode(decryptedBuffer)
    return JSON.parse(plaintext)
  } catch (error) {
    console.error('Decryption failed:', error)
    throw new Error(`Decryption failed: ${error.message}`)
  }
}

function normalizeAesGcmCipherHex(cipherHex, authTagHex) {
  if (typeof authTagHex !== 'string' || authTagHex.length === 0) {
    return cipherHex
  }

  if (authTagHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(authTagHex)) {
    throw new Error('Malformed authTag input')
  }

  const normalizedCipher = cipherHex.toLowerCase()
  const normalizedTag = authTagHex.toLowerCase()

  if (normalizedCipher.endsWith(normalizedTag)) {
    return normalizedCipher
  }

  return normalizedCipher + normalizedTag
}

/**
 * Convert ArrayBuffer to hex string
 */
function bufferToHex(buffer) {
  const bytes = new Uint8Array(buffer)
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Convert hex string to ArrayBuffer
 */
function hexToBuffer(hexString) {
  if (typeof hexString !== 'string' || hexString.length === 0) {
    throw new Error('Invalid hex input')
  }

  if (hexString.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hexString)) {
    throw new Error('Malformed hex input')
  }

  const bytes = new Uint8Array(hexString.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hexString.substr(i * 2, 2), 16)
  }
  return bytes.buffer
}

/**
 * Utility: Encrypt a single password entry
 * Used before sending to server
 */
export async function encryptPasswordEntry(passwordData, derivedKey) {
  const payload = buildPasswordEncryptionPayload(passwordData)
  return encryptData(payload, derivedKey)
}

export function buildPasswordEncryptionPayload(passwordData) {
  return {
    title: passwordData.title,
    username: passwordData.username,
    password: passwordData.password,
    url: passwordData.url,
    remarks: passwordData.remarks,
    expires: passwordData.expires || null,
    customFields: passwordData.customFields || [],
    totpSecret: passwordData.totpSecret || null
  }
}

/**
 * Utility: Decrypt a single password entry
 * Used after receiving from server
 */
export async function decryptPasswordEntry(encryptedEntry, derivedKey) {
  return decryptData(encryptedEntry, derivedKey)
}

const pemToArrayBuffer = (pem) => {
  const sanitized = String(pem || '')
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '')

  if (!sanitized) {
    throw new Error('Invalid escrow public key')
  }

  const binary = atob(sanitized)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

export async function encryptWithAdminEscrow(payloadObject, publicKeyPem, keyId = 'default-v1') {
  const encoder = new TextEncoder()
  const iv = window.crypto.getRandomValues(new Uint8Array(12))
  const symmetricKeyBytes = window.crypto.getRandomValues(new Uint8Array(32))

  const aesKey = await window.crypto.subtle.importKey(
    'raw',
    symmetricKeyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  )

  const plaintext = encoder.encode(JSON.stringify(payloadObject))
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plaintext
  )

  const encryptedBytes = new Uint8Array(encryptedBuffer)
  const ciphertext = encryptedBytes.slice(0, Math.max(0, encryptedBytes.length - 16))
  const authTag = encryptedBytes.slice(Math.max(0, encryptedBytes.length - 16))

  const rsaPublicKey = await window.crypto.subtle.importKey(
    'spki',
    pemToArrayBuffer(publicKeyPem),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  )

  const wrappedKeyBuffer = await window.crypto.subtle.encrypt(
    { name: 'RSA-OAEP' },
    rsaPublicKey,
    symmetricKeyBytes
  )

  return {
    keyId,
    algorithm: 'RSA-OAEP-256',
    encryptedData: bufferToHex(ciphertext),
    iv: bufferToHex(iv),
    authTag: bufferToHex(authTag),
    wrappedKey: bufferToHex(wrappedKeyBuffer)
  }
}

/**
 * Verify master password (server will compare hashes)
 * This just returns the hash for submission
 */
export async function hashMasterPassword(masterPassword) {
  try {
    const encoder = new TextEncoder()
    const data = encoder.encode(masterPassword)
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', data)
    return bufferToHex(hashBuffer)
  } catch (error) {
    console.error('Password hashing failed:', error)
    throw new Error(`Password hashing failed: ${error.message}`)
  }
}
