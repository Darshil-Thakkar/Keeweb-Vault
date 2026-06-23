import express from 'express';
import multer from 'multer';
import { 
  updateUser, 
  getUser, 
  uploadProfileImage,
  getProfileImage,
  deleteProfileImage,
  verifyMasterPassword,
  getAuditLogs,
  getUserPublicKey,
  recoverOwnPasswordKeys,
  updateVaultKeys
} from '../Controllers/Usercontroller.js';
import { requireAuth } from '../Middleware/auth.js';
import { checkMasterPasswordStatus, setMasterPassword, getMasterPasswordRotationEntries, changeMasterPassword } from '../services/secure.js';
import { logAuditEvent } from '../services/audit.js';
import { getEscrowPublicConfig } from '../services/escrow.js';
import rateLimit from 'express-rate-limit';

const router = express.Router();
const MAX_PROFILE_IMAGE_FILE_BYTES = Math.max(64 * 1024, Number(process.env.MAX_PROFILE_IMAGE_FILE_BYTES || 2 * 1024 * 1024));
const profileImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROFILE_IMAGE_FILE_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file?.mimetype || '').toLowerCase();
    if (!mime.startsWith('image/')) {
      cb(new Error('Only image uploads are allowed'));
      return;
    }
    cb(null, true);
  }
});

const emitVaultSecurityEvent = async (userId, payload) => {
  try {
    const { io } = await import('../app.js');
    io.to(userId).emit('vaultSecurityEvent', payload);
  } catch (error) {
    // Socket server may not be available in some test/runtime contexts.
  }
};

const buildRateLimitHandler = (defaultMessage) => (req, res) => {
  const nowMs = Date.now();
  const resetTimeValue = req.rateLimit?.resetTime;
  const resetAtMs = resetTimeValue instanceof Date
    ? resetTimeValue.getTime()
    : (typeof resetTimeValue === 'number' ? resetTimeValue : null);

  const retryAfterSeconds = resetAtMs
    ? Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000))
    : null;

  if (retryAfterSeconds) {
    res.set('Retry-After', String(retryAfterSeconds));
  }

  return res.status(429).json({
    success: false,
    message: defaultMessage,
    retryAfterSeconds,
    retryAfterAt: resetAtMs ? new Date(resetAtMs).toISOString() : null
  });
};

const verifyMasterPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many vault unlock attempts. Try again later.',
  keyGenerator: (req) => req.userId || req.ip,
  handler: buildRateLimitHandler('Too many vault unlock attempts. Try again later.')
});

const changeMasterPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many master password change attempts. Try again later.',
  keyGenerator: (req) => req.userId || req.ip,
  handler: buildRateLimitHandler('Too many master password change attempts. Try again later.')
});

const vaultRecoveryLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many vault recovery attempts. Verify again and try later.',
  keyGenerator: (req) => req.userId || req.ip,
  handler: buildRateLimitHandler('Too many vault recovery attempts. Verify again and try later.')
});

const vaultKeyUpdateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many vault key update attempts. Verify again and try later.',
  keyGenerator: (req) => req.userId || req.ip,
  handler: buildRateLimitHandler('Too many vault key update attempts. Verify again and try later.')
});

const profileImageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many profile image updates. Try again later.',
  keyGenerator: (req) => req.userId || req.ip,
  handler: buildRateLimitHandler('Too many profile image updates. Try again later.')
});

// All user routes require authentication
// PATCH /api/user/update - Update current user's profile
router.patch('/update', requireAuth, updateUser);

// GET /api/user/get - Get current user profile
router.get('/get', requireAuth, getUser);

// GET /api/user/profile-image - Get current user's profile image
router.get('/profile-image', requireAuth, getProfileImage);

// POST /api/user/profile-image - Upload current user's profile image
router.post('/profile-image', requireAuth, profileImageLimiter, profileImageUpload.single('profileImage'), uploadProfileImage);

// DELETE /api/user/profile-image - Remove current user's profile image
router.delete('/profile-image', requireAuth, profileImageLimiter, deleteProfileImage);

// GET /api/user/audit-logs - Get current user's audit log history
router.get('/audit-logs', requireAuth, getAuditLogs);

// GET /api/user/public-key - Fetch a user's public key for sharing
router.get('/public-key', requireAuth, getUserPublicKey);

// GET /api/user/escrow-config - Get public admin escrow config for dual encryption mode, plus user's org key
router.get('/escrow-config', requireAuth, async (req, res) => {
  try {
    const config = getEscrowPublicConfig();
    // Fetch the current user's org key fields
    const userId = req.userId;
    const User = (await import('../Models/Usermodel.js')).default;
    const user = await User.findById(userId).select('organizationPublicKey encryptedOrganizationPrivateKey adminVaultKeyId vaultEscrowKeyId');
    return res.status(200).json({
      success: true,
      data: {
        enabled: config.enabled,
        keyId: config.keyId,
        algorithm: config.algorithm,
        publicKeyPem: config.publicKeyPem,
        // Add user's org key fields if present
        organizationPublicKey: user?.organizationPublicKey || null,
        encryptedOrganizationPrivateKey: user?.encryptedOrganizationPrivateKey || null,
        vaultEscrowKeyId: user?.adminVaultKeyId || user?.vaultEscrowKeyId || null
      }
    });
  } catch (error) {
    console.error('[/api/user/escrow-config] Error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Check Master Password Status
router.get('/status', requireAuth, async (req, res) => {
  try {
    const userId = req.userId;
    const isSet = await checkMasterPasswordStatus(userId);
    
    res.status(200).json({ success: true, isSet });
  } catch (error) {
    console.error(`[/api/user/status] Error:`, error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Set Master Password
router.post('/set-master-password', requireAuth, async (req, res) => {
  try {
    const result = await setMasterPassword(req.userId, req.body);

    await emitVaultSecurityEvent(req.userId, {
      type: 'masterPasswordSet',
      message: 'Master password was set. Please verify to unlock vault.'
    });

    res.status(200).json({
      success: true,
      message: 'Master password set successfully',
      masterPasswordSalt: result.masterPasswordSalt
    });
  } catch (error) {
    console.error(error);
    res.status(400).json({ success: false, message: error.message });
  }
});

// Get all owned active entries for safe master password rotation
router.get('/master-password-entries', requireAuth, async (req, res) => {
  try {
    const entries = await getMasterPasswordRotationEntries(req.userId);
    res.status(200).json({
      success: true,
      data: entries
    });
  } catch (error) {
    console.error(error);
    res.status(400).json({ success: false, message: error.message });
  }
});

// Safely rotate master password after re-encrypting all owned active vault entries client-side
router.post('/change-master-password', requireAuth, changeMasterPasswordLimiter, async (req, res) => {
  try {
    const result = await changeMasterPassword(req.userId, req.body);

    await emitVaultSecurityEvent(req.userId, {
      type: 'masterPasswordChanged',
      message: 'Master password changed. Re-verify to unlock vault.'
    });

    await logAuditEvent({
      userId: req.userId,
      actorEmail: req.userEmail,
      entityType: 'user',
      entityId: req.userId,
      action: 'master_password_change',
      ip: req.ip,
      metadata: {
        rotatedCount: result.rotatedCount
      }
    });

    res.status(200).json({
      success: true,
      message: 'Master password changed successfully',
      rotatedCount: result.rotatedCount,
      masterPasswordSalt: result.masterPasswordSalt,
      newPasswordVerified: result.newPasswordVerified === true
    });
  } catch (error) {
    console.error(error);
    const message = error.message || 'Failed to change master password';
    const isAuthError = message.includes('incorrect') || message.includes('Vault not set up');
    const isConflict = message.includes('changed') || message.includes('incomplete rotation payload');

    if (isAuthError) {
      return res.status(401).json({ success: false, message });
    }

    if (isConflict) {
      return res.status(409).json({ success: false, message });
    }

    return res.status(400).json({ success: false, message });
  }
});

// Verify Master Password (Zero-Knowledge Hash check)
router.post('/verify-password', requireAuth, verifyMasterPasswordLimiter, verifyMasterPassword);

// Update own vault key material (step-up verified)
router.patch('/vault-keys', requireAuth, vaultKeyUpdateLimiter, updateVaultKeys);

// Recover own pending vault keys (after vault reset + re-setup)
router.post('/recover-password-keys', requireAuth, vaultRecoveryLimiter, recoverOwnPasswordKeys);

export default router;
