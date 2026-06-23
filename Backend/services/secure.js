import argon2 from 'argon2';
import crypto from 'crypto';
import User from '../Models/Usermodel.js';
import Password from '../Models/Passwordmodel.js';

const isSha256Hex = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
const isArgon2Hash = (value) => typeof value === 'string' && value.startsWith('$argon2');
const isHex = (value) => typeof value === 'string' && /^[a-f0-9]+$/i.test(value);
const isObjectIdString = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const BASE64_DER_REGEX = /^[A-Za-z0-9+/=]+$/;

const isSafeBase64Der = (value, minLen = 64, maxLen = 12000) => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return false;
  return BASE64_DER_REGEX.test(trimmed);
};

export const checkMasterPasswordStatus = async (userId) => {
  try {
    const user = await User.findById(userId).select('+masterPasswordHash');
    
    if (!user) {
      console.warn(`User not found for ID: ${userId}`);
      return false;
    }
    
    const isSet = !!(
      user.masterPasswordHash &&
      user.masterPasswordHash !== 'PENDING_SETUP' &&
      user.masterPasswordSalt
    );
    
    return isSet;
  } catch (error) {
    console.error(`Error checking master password status for user ${userId}:`, error);
    throw new Error(`Error checking status: ${error.message}`);
  }
};

export const setMasterPassword = async (userId, payload) => {
  const {
    masterPasswordHash,
    masterPasswordSalt: incomingMasterPasswordSalt,
    publicKey,
    encryptedPrivateKey
  } = payload || {};

  if (!isSha256Hex(masterPasswordHash)) {
    throw new Error('Invalid request format');
  }

  const normalizedSalt = incomingMasterPasswordSalt
    ? String(incomingMasterPasswordSalt).trim().toLowerCase()
    : null;

  if (normalizedSalt && (!isHex(normalizedSalt) || normalizedSalt.length !== 32)) {
    throw new Error('Invalid master password salt');
  }

  const normalizedPublicKey = typeof publicKey === 'string' ? publicKey.trim() : '';
  const normalizedEncryptedPrivateKey = typeof encryptedPrivateKey === 'string' ? encryptedPrivateKey.trim() : '';

  if (!normalizedPublicKey || !normalizedEncryptedPrivateKey) {
    throw new Error('publicKey and encryptedPrivateKey are required');
  }

  if (!isSafeBase64Der(normalizedPublicKey, 64, 4096)) {
    throw new Error('Invalid publicKey format');
  }

  if (!isSafeBase64Der(normalizedEncryptedPrivateKey, 64, 12000)) {
    throw new Error('Invalid encryptedPrivateKey format');
  }

  try {
    const masterPasswordSalt = normalizedSalt || crypto.randomBytes(16).toString('hex');

    // Store hardened verifier to resist offline cracking if DB leaks.
    const protectedVerifier = await argon2.hash(masterPasswordHash.toLowerCase(), {
      type: argon2.argon2id,
      timeCost: 3,
      memoryCost: 19456,
      parallelism: 1
    });

    await User.findByIdAndUpdate(
      userId,
      {
        masterPasswordHash: protectedVerifier,
        masterPasswordSalt,
        publicKey: normalizedPublicKey,
        encryptedPrivateKey: normalizedEncryptedPrivateKey
      },
      { new: true }
    );
    
    return { masterPasswordSalt };
  } catch (error) {
    throw new Error(`Error setting password: ${error.message}`);
  }
};

export const verifyMasterPasswordHash = async (userId, masterPasswordHash) => {
  if (!isSha256Hex(masterPasswordHash)) {
    throw new Error('Invalid request format');
  }

  try {
    const user = await User.findById(userId).select('+masterPasswordHash');
    
    if (!user || !user.masterPasswordHash || user.masterPasswordHash === 'PENDING_SETUP' || !user.masterPasswordSalt) {
      return { isValid: false, notSetup: true };
    }

    const stored = user.masterPasswordHash;

    if (isArgon2Hash(stored)) {
      const isValid = await argon2.verify(stored, masterPasswordHash);
      return {
        isValid,
        notSetup: false,
        masterPasswordSalt: isValid ? user.masterPasswordSalt : null
      };
    }

    return { isValid: false, notSetup: false };
  } catch (error) {
    throw new Error(`Error verifying password: ${error.message}`);
  }
};

export const getMasterPasswordRotationEntries = async (userId) => {
  if (!userId) {
    throw new Error('Unauthorized');
  }

  const entries = await Password.find({ userId, isDeleted: false })
    .select('_id title encryptedData iv authTag version updatedAt')
    .sort({ _id: 1 })
    .lean();

  return entries.map((entry) => ({
    id: String(entry._id),
    title: entry.title,
    encryptedData: entry.encryptedData,
    iv: entry.iv,
    authTag: entry.authTag || null,
    version: entry.version,
    updatedAt: entry.updatedAt
  }));
};

export const changeMasterPassword = async (userId, payload) => {
  const {
    currentMasterPasswordHash,
    newMasterPasswordHash,
    newMasterPasswordSalt,
    rotatedPasswords,
    publicKey,
    encryptedPrivateKey,
    encryptedOrganizationPrivateKey
  } = payload || {};

  if (!isSha256Hex(currentMasterPasswordHash) || !isSha256Hex(newMasterPasswordHash)) {
    throw new Error('Invalid request format');
  }

  if (!isHex(newMasterPasswordSalt) || newMasterPasswordSalt.length !== 32) {
    throw new Error('Invalid new master password salt');
  }

  if (!Array.isArray(rotatedPasswords)) {
    throw new Error('Invalid rotated password payload');
  }

  if (currentMasterPasswordHash.toLowerCase() === newMasterPasswordHash.toLowerCase()) {
    throw new Error('New master password must be different from current password');
  }

  const normalizedPublicKey = typeof publicKey === 'string' ? publicKey.trim() : '';
  const normalizedEncryptedPrivateKey = typeof encryptedPrivateKey === 'string' ? encryptedPrivateKey.trim() : '';

  if ((normalizedPublicKey && !normalizedEncryptedPrivateKey) || (!normalizedPublicKey && normalizedEncryptedPrivateKey)) {
    throw new Error('publicKey and encryptedPrivateKey must be provided together');
  }

  if (normalizedPublicKey && !isSafeBase64Der(normalizedPublicKey, 64, 4096)) {
    throw new Error('Invalid publicKey format');
  }

  if (normalizedEncryptedPrivateKey && !isSafeBase64Der(normalizedEncryptedPrivateKey, 64, 12000)) {
    throw new Error('Invalid encryptedPrivateKey format');
  }

  const session = await User.startSession();

  try {
    session.startTransaction();

    const user = await User.findById(userId).select('+masterPasswordHash').session(session);

    if (!user || !user.masterPasswordHash || user.masterPasswordHash === 'PENDING_SETUP' || !user.masterPasswordSalt) {
      throw new Error('Vault not set up');
    }

    if (!isArgon2Hash(user.masterPasswordHash)) {
      throw new Error('Master password verifier format is invalid');
    }

    const isCurrentValid = await argon2.verify(user.masterPasswordHash, currentMasterPasswordHash.toLowerCase());
    if (!isCurrentValid) {
      throw new Error('Current master password is incorrect');
    }

    const currentPasswords = await Password.find({ userId, isDeleted: false })
      .select('_id version')
      .sort({ _id: 1 })
      .session(session)
      .lean();

    if (rotatedPasswords.length !== currentPasswords.length) {
      throw new Error('Vault data changed or incomplete rotation payload. Refresh and try again.');
    }

    const expectedById = new Map(currentPasswords.map((p) => [String(p._id), p.version]));
    const seenIds = new Set();

    const bulkOps = rotatedPasswords.map((item) => {
      const id = item?.id;
      const { encryptedData, iv, authTag, version } = item || {};

      if (!isObjectIdString(id)) {
        throw new Error('Invalid password entry id in rotation payload');
      }

      if (seenIds.has(id)) {
        throw new Error('Duplicate password entry id in rotation payload');
      }
      seenIds.add(id);

      if (!expectedById.has(id)) {
        throw new Error('Rotation payload contains unknown or unauthorized password entry');
      }

      if (!isHex(encryptedData) || encryptedData.length < 32) {
        throw new Error(`Invalid encryptedData for entry ${id}`);
      }

      if (!isHex(iv) || iv.length !== 24) {
        throw new Error(`Invalid iv for entry ${id}`);
      }

      if (!isHex(authTag) || authTag.length !== 32) {
        throw new Error(`Invalid authTag for entry ${id}`);
      }

      const expectedVersion = expectedById.get(id);
      if (Number(version) !== Number(expectedVersion)) {
        throw new Error('Vault entries changed while rotating. Refresh and try again.');
      }

      return {
        updateOne: {
          filter: { _id: id, userId, isDeleted: false, version: Number(version) },
          update: {
            $set: {
              encryptedData,
              iv,
              authTag
            },
            $inc: { version: 1 }
          }
        }
      };
    });

    if (bulkOps.length > 0) {
      const updateResult = await Password.bulkWrite(bulkOps, { session, ordered: true });
      if (updateResult.matchedCount !== bulkOps.length || updateResult.modifiedCount !== bulkOps.length) {
        throw new Error('Vault entries changed during rotation. Refresh and try again.');
      }
    }

    const protectedVerifier = await argon2.hash(newMasterPasswordHash.toLowerCase(), {
      type: argon2.argon2id,
      timeCost: 3,
      memoryCost: 19456,
      parallelism: 1
    });

    // Confirm newly generated verifier accepts the provided new hash before persisting.
    const isNewHashVerified = await argon2.verify(protectedVerifier, newMasterPasswordHash.toLowerCase());
    if (!isNewHashVerified) {
      throw new Error('Failed to verify new master password');
    }

    user.masterPasswordHash = protectedVerifier;
    user.masterPasswordSalt = newMasterPasswordSalt.toLowerCase();
    if (normalizedPublicKey) user.publicKey = normalizedPublicKey;
    if (normalizedEncryptedPrivateKey) user.encryptedPrivateKey = normalizedEncryptedPrivateKey;
    if (encryptedOrganizationPrivateKey) user.encryptedOrganizationPrivateKey = encryptedOrganizationPrivateKey;
    user.version = Number(user.version || 0) + 1;
    await user.save({ session });

    await session.commitTransaction();

    return {
      rotatedCount: bulkOps.length,
      masterPasswordSalt: user.masterPasswordSalt,
      newPasswordVerified: true
    };
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
};
