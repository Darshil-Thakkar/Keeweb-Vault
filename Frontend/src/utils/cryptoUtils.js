/**
 * Utility for Client-Side End-to-End Encryption (E2EE)
 */

const ITERATIONS = 100000;
const ALGO = 'AES-GCM';

export async function deriveKey(password, salt) {
  const encoder = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations: ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: ALGO, length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function hashMasterPassword(password) {
  const encoder = new TextEncoder();
  const data = encoder.encode(password + "KeeWeb-Auth-Salt"); // Static salt for auth hash
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function encryptData(text, key) {
  if (!text || !key) return text;
  const encoder = new TextEncoder();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await window.crypto.subtle.encrypt(
    { name: ALGO, iv },
    key,
    encoder.encode(text)
  );

  const exportedIv = Array.from(iv).map(b => b.toString(16).padStart(2, '0')).join('');
  const exportedData = btoa(String.fromCharCode(...new Uint8Array(encrypted)));
  return `${exportedIv}:${exportedData}`;
}

export async function decryptData(encryptedText, key) {
  if (!encryptedText || !key || !encryptedText.includes(':')) return encryptedText;
  const [ivHex, dataBase64] = encryptedText.split(':');
  const iv = new Uint8Array(ivHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
  const data = new Uint8Array(atob(dataBase64).split('').map(char => char.charCodeAt(0)));

  const decrypted = await window.crypto.subtle.decrypt({ name: ALGO, iv }, key, data);
  return new TextDecoder().decode(decrypted);
}

const bufToHex = (buffer) => {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

const hexToBuf = (hexString) => {
  const bytes = new Uint8Array(hexString.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hexString.substr(i * 2, 2), 16);
  }
  return bytes.buffer;
};

/**
 * Step 1: Generate a unique extractable random data key per entry
 */
export async function generateDataKey() {
  return await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true, // Must be extractable so we can wrap it later
    ['encrypt', 'decrypt']
  );
}

/**
 * Step 2: Encrypt the actual secret using the data_key
 */
export async function encryptPayloadWithDataKey(dataKey, payloadObject) {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encodedPayload = new TextEncoder().encode(JSON.stringify(payloadObject));

  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    dataKey,
    encodedPayload
  );

  // WebCrypto appends the 16-byte auth tag at the end of the ciphertext.
  const ciphertextLength = encryptedBuffer.byteLength - 16;
  const encryptedData = encryptedBuffer.slice(0, ciphertextLength);
  const authTag = encryptedBuffer.slice(ciphertextLength);

  return {
    encryptedData: bufToHex(encryptedData),
    iv: bufToHex(iv),
    authTag: bufToHex(authTag)
  };
}

/**
 * Step 3a: Wrap data_key for User (AES-GCM)
 */
export async function wrapDataKeySymmetric(dataKey, wrappingKey) {
  const rawDataKey = await window.crypto.subtle.exportKey('raw', dataKey);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const wrappedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    rawDataKey
  );

  // Prepend the IV to the wrapped key so it can be decrypted later
  // Format: iv (12 bytes) + wrapped_key_ciphertext_with_auth_tag
  const combined = new Uint8Array(12 + wrappedBuffer.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(wrappedBuffer), 12);

  return bufToHex(combined.buffer);
}

/**
 * Step 3b: Wrap data_key for Sharing (RSA-OAEP)
 */
export async function wrapDataKeyAsymmetric(dataKey, rsaPublicKey) {
  const rawDataKey = await window.crypto.subtle.exportKey('raw', dataKey);

  const wrappedBuffer = await window.crypto.subtle.encrypt(
    { name: 'RSA-OAEP' },
    rsaPublicKey,
    rawDataKey
  );

  return bufToHex(wrappedBuffer);
}

const pemToArrayBuffer = (pem, type) => {
  const begin = `-----BEGIN ${type}-----`;
  const end = `-----END ${type}-----`;
  const sanitized = String(pem || '')
    .replace(begin, '')
    .replace(end, '')
    .replace(/\s+/g, '');

  if (!sanitized) {
    throw new Error('Invalid PEM key format');
  }

  const binary = atob(sanitized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

export async function importPublicKeyPem(publicKeyPem) {
  return await window.crypto.subtle.importKey(
    'spki',
    pemToArrayBuffer(publicKeyPem, 'PUBLIC KEY'),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    true,
    ['encrypt']
  );
}

/**
 * Step 4: Orchestrate the encryption flow before sending to backend
 */
export async function prepareVaultEntryPayload(
  plaintextSecret,
  userKey,         // CryptoKey (AES-GCM) derived from user master password
  escrowOptions = null
) {
  // 1. Generate unique key
  const dataKey = await generateDataKey();

  // 2. Encrypt the secret
  const { encryptedData, iv, authTag } = await encryptPayloadWithDataKey(
    dataKey,
    plaintextSecret
  );

  // 3. Wrap data_key for the user
  const encryptedKeyForUser = await wrapDataKeySymmetric(dataKey, userKey);

  let encryptedKeyForEscrow = null;
  let escrowKeyId = null;

  if (escrowOptions?.publicKeyPem) {
    const escrowPublicKey = await importPublicKeyPem(escrowOptions.publicKeyPem);
    encryptedKeyForEscrow = await wrapDataKeyAsymmetric(dataKey, escrowPublicKey);
    escrowKeyId = escrowOptions.keyId || null;
  }

  // 4. Return payload ready for API
  return {
    encryptedData,
    iv,
    authTag,
    encryptedKeyForUser,
    encryptedKeyForEscrow,
    escrowKeyId
  };
}

/**
 * ============================================================================
 * DECRYPTION FLOWS
 * ============================================================================
 */

/**
 * Unwrap data_key using User or Admin symmetric key
 */
export async function unwrapDataKeySymmetric(wrappedKeyHex, wrappingKey) {
  const combinedBuffer = hexToBuf(wrappedKeyHex);
  const combinedBytes = new Uint8Array(combinedBuffer);

  const iv = combinedBytes.slice(0, 12);
  const ciphertext = combinedBytes.slice(12);

  const rawDataKey = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    ciphertext
  );

  return await window.crypto.subtle.importKey(
    'raw',
    rawDataKey,
    { name: 'AES-GCM', length: 256 },
    true, // Must be extractable in case user re-saves it later
    ['encrypt', 'decrypt']
  );
}

/**
 * Unwrap data_key using Asymmetric Private Key (RSA-OAEP)
 */
export async function unwrapDataKeyAsymmetric(wrappedKeyHex, rsaPrivateKey) {
  const ciphertext = new Uint8Array(hexToBuf(wrappedKeyHex));

  const rawDataKey = await window.crypto.subtle.decrypt(
    { name: 'RSA-OAEP' },
    rsaPrivateKey,
    ciphertext
  );

  return await window.crypto.subtle.importKey(
    'raw',
    rawDataKey,
    { name: 'AES-GCM', length: 256 },
    true, // Must be extractable in case user re-saves it later
    ['encrypt', 'decrypt']
  );
}

/**
 * Decrypt the actual secret using the unwrapped data_key
 */
export async function decryptPayloadWithDataKey(encryptedDataHex, ivHex, authTagHex, dataKey) {
  const encryptedData = new Uint8Array(hexToBuf(encryptedDataHex));
  const authTag = new Uint8Array(hexToBuf(authTagHex));
  const iv = new Uint8Array(hexToBuf(ivHex));

  // WebCrypto requires the auth tag appended to the end of the ciphertext
  const combinedCiphertext = new Uint8Array(encryptedData.length + authTag.length);
  combinedCiphertext.set(encryptedData, 0);
  combinedCiphertext.set(authTag, encryptedData.length);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    dataKey,
    combinedCiphertext
  );

  const decodedString = new TextDecoder().decode(decryptedBuffer);
  return JSON.parse(decodedString);
}

/**
 * ============================================================================
 * PEER-TO-PEER SHARING
 * ============================================================================
 */

/**
 * Generate a personal RSA key pair for peer-to-peer sharing
 */
export async function generateUserKeyPair() {
  return await window.crypto.subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 4096,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256'
    },
    true, // Must be extractable to save the private key
    ['encrypt', 'decrypt']
  );
}

/**
 * Export Public Key as Base64 SPKI
 */
export async function exportPublicKeyBase64(publicKey) {
  const exported = await window.crypto.subtle.exportKey('spki', publicKey);
  return btoa(String.fromCharCode(...new Uint8Array(exported)));
}

/**
 * Wrap Private Key symmetrically with User's Master Key
 */
export async function wrapPrivateKey(privateKey, wrappingKey) {
  const exported = await window.crypto.subtle.exportKey('pkcs8', privateKey);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const wrappedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    exported
  );

  const combined = new Uint8Array(12 + wrappedBuffer.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(wrappedBuffer), 12);

  return bufToHex(combined.buffer);
}

/**
 * Unwrap Private Key symmetrically with User's Master Key
 */
export async function unwrapPrivateKey(wrappedKeyHex, wrappingKey) {
  const combinedBuffer = hexToBuf(wrappedKeyHex);
  const combinedBytes = new Uint8Array(combinedBuffer);

  const iv = combinedBytes.slice(0, 12);
  const ciphertext = combinedBytes.slice(12);

  const rawKey = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    ciphertext
  );

  return await window.crypto.subtle.importKey(
    'pkcs8',
    rawKey,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    true,
    ['decrypt']
  );
}

/**
 * Import Peer's Public Key from Base64 SPKI
 */
export async function importPublicKeyBase64(base64Key) {
  const binaryDer = Uint8Array.from(atob(base64Key), (c) => c.charCodeAt(0));
  return await window.crypto.subtle.importKey(
    'spki',
    binaryDer.buffer,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    true,
    ['encrypt']
  );
}

/**
 * Re-wrap a Private Key symmetrically with a New Master Key (for Master Password Rotation)
 */
export async function rewrapPrivateKeyHex(wrappedKeyHex, oldWrappingKey, newWrappingKey) {
  const privateKey = await unwrapPrivateKey(wrappedKeyHex, oldWrappingKey);
  return await wrapPrivateKey(privateKey, newWrappingKey);
}

/**
 * ============================================================================
 * ZERO-KNOWLEDGE ATTACHMENTS
 * ============================================================================
 */

export async function encryptFileBuffer(fileArrayBuffer, dataKey) {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    dataKey,
    fileArrayBuffer
  );

  // WebCrypto appends the 16-byte auth tag at the end of the ciphertext.
  const encryptedBytes = new Uint8Array(encryptedBuffer);
  const ciphertextLength = encryptedBytes.length - 16;
  const authTag = encryptedBytes.slice(ciphertextLength);
  const ciphertext = encryptedBytes.slice(0, ciphertextLength);

  // Pack format to match existing DB structure: iv (12) + authTag (16) + ciphertext
  const packed = new Uint8Array(12 + 16 + ciphertext.length);
  packed.set(iv, 0);
  packed.set(authTag, 12);
  packed.set(ciphertext, 28);

  return packed.buffer;
}

export async function decryptFileBuffer(packedArrayBuffer, dataKey) {
  const packedBytes = new Uint8Array(packedArrayBuffer);
  if (packedBytes.length < 28) throw new Error('Invalid encrypted file payload');

  const iv = packedBytes.slice(0, 12);
  const authTag = packedBytes.slice(12, 28);
  const ciphertext = packedBytes.slice(28);

  const combinedCiphertext = new Uint8Array(ciphertext.length + authTag.length);
  combinedCiphertext.set(ciphertext, 0);
  combinedCiphertext.set(authTag, ciphertext.length);

  return await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    dataKey,
    combinedCiphertext
  );
}

export function arrayBufferToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}