import User from '../Models/Usermodel.js';
import AuditLog from '../Models/Auditlogmodel.js';
import { io } from '../app.js';
import { verifyMasterPasswordHash as verifyMasterPasswordHashSecure } from '../services/secure.js';
import Password from '../Models/Passwordmodel.js';
import crypto from 'crypto';
import { logAuditEvent } from '../services/audit.js';
import { generateVaultStepupToken, verifyVaultStepupToken } from '../Middleware/auth.js';
import { resolveVaultAccessPolicy } from '../Middleware/auth.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateAttachmentInput } from '../services/uploadValidation.js';

const BASE64_DER_REGEX = /^[A-Za-z0-9+/=]+$/;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');
const PROFILE_IMAGE_UPLOAD_DIR = path.join(BACKEND_ROOT, 'uploads', 'profile-images');
const PROFILE_IMAGE_MAX_BYTES = Math.max(64 * 1024, Number(process.env.MAX_PROFILE_IMAGE_FILE_BYTES || 2 * 1024 * 1024));
const PROFILE_IMAGE_ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const PROFILE_IMAGE_EXT_BY_MIME = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
};

const PROFILE_IMAGE_MIME_BY_EXT = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif'
};

const ensureProfileImageUploadDir = () => {
    if (!fs.existsSync(PROFILE_IMAGE_UPLOAD_DIR)) {
        fs.mkdirSync(PROFILE_IMAGE_UPLOAD_DIR, { recursive: true });
    }
};

const buildProfileImageUrl = () => `/api/user/profile-image?v=${Date.now()}`;

const resolveProfileImagePath = (filename) => {
    const normalized = path.basename(String(filename || '').trim());
    if (!normalized) return null;
    return path.join(PROFILE_IMAGE_UPLOAD_DIR, normalized);
};

const removeProfileImageFile = async (filename) => {
    const filePath = resolveProfileImagePath(filename);
    if (!filePath) return;

    try {
        await fs.promises.unlink(filePath);
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            console.warn('Failed to remove previous profile image:', error?.message || error);
        }
    }
};

const assertNoDirectImageUrlUpdate = (value) => {
    if (value !== undefined) {
        throw new Error('Use /api/user/profile-image endpoint to update profile pictures');
    }
};

const validateVaultStepup = (req, requiredScope) => {
    const token = req.headers['x-vault-stepup-token'];
    if (!token || typeof token !== 'string') {
        throw new Error('Vault verification required');
    }

    const claims = verifyVaultStepupToken(token);
    if (String(claims.userId) !== String(req.userId)) {
        throw new Error('Vault verification token does not match current user');
    }

    if (Number(claims.sv ?? 0) !== Number(req.sessionVersion ?? 0)) {
        throw new Error('Vault verification token is no longer valid for this session');
    }

    const scopes = Array.isArray(claims.scopes) ? claims.scopes : [];
    if (requiredScope && !scopes.includes(requiredScope)) {
        throw new Error('Vault verification scope is insufficient');
    }

    return claims;
};

const isSafeBase64Der = (value, minLen = 64, maxLen = 12000) => {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (trimmed.length < minLen || trimmed.length > maxLen) return false;
    return BASE64_DER_REGEX.test(trimmed);
};

/**
 * Update current user's profile
 * PATCH /api/user/update
 */
export const updateUser = async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: "Unauthorized: Authentication required" });
        }

        const { firstname, lastname, gender, mobile, imageUrl, inactivityTimeout, version } = req.body;
        assertNoDirectImageUrlUpdate(imageUrl);
        
        // Prepare update data - only include fields that are provided
        const updateData = {};
        if (firstname !== undefined) updateData.firstname = firstname;
        if (lastname !== undefined) updateData.lastname = lastname;
        if (gender !== undefined) updateData.gender = gender;
        if (mobile !== undefined) updateData.mobile = mobile;
        if (imageUrl !== undefined) updateData.imageUrl = imageUrl;
        if (inactivityTimeout !== undefined) updateData.inactivityTimeout = inactivityTimeout;
        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ success: false, message: "No update data provided." });
        }

        let user;

        if (version !== undefined) {
            // Optimistic Locking: Only update if version matches
            const query = { _id: userId, version: Number(version) };
            const updateOp = { $set: updateData, $inc: { version: 1 } };

            user = await User.findOneAndUpdate(query, updateOp, { new: true, runValidators: true }).select('-passwordHash -refreshToken');

            if (!user) {
                const currentDoc = await User.findById(userId).select('-passwordHash -refreshToken');
                if (!currentDoc) {
                    return res.status(404).json({ success: false, message: "User not found to update." });
                }
                return res.status(409).json({ 
                    success: false, 
                    message: 'Conflict detected. The user profile has been modified by another session.',
                    serverData: currentDoc 
                });
            }
        } else {
            // Fallback: Last-Write-Wins if no version provided
            user = await User.findByIdAndUpdate(
                userId,
                { $set: updateData },
                { new: true, runValidators: true }
            ).select('-passwordHash -refreshToken');
        }

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found to update." });
        }

        io.to(userId).emit('userUpdated', user);

        const accessPolicy = await resolveVaultAccessPolicy(userId);

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.status(200).json({
            success: true,
            data: {
                ...user.toObject(),
                accessPolicy
            }
        });
    } catch (error) {
        if (String(error?.message || '').includes('/api/user/profile-image')) {
            return res.status(400).json({ success: false, message: error.message });
        }
        console.error("Error updating user:", error);
        res.status(500).json({ success: false, message: "Server Error" });
    }
};

/**
 * Upload current user's profile image
 * POST /api/user/profile-image
 */
export const uploadProfileImage = async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
            return res.status(400).json({ success: false, message: 'Profile image file is required' });
        }

        const validation = validateAttachmentInput({
            filename: req.file.originalname,
            mimetype: req.file.mimetype,
            fileBuffer: req.file.buffer,
            maxBytes: PROFILE_IMAGE_MAX_BYTES
        });

        const effectiveMime = validation.detectedMime || validation.safeMimetype;
        if (!PROFILE_IMAGE_ALLOWED_MIME.has(effectiveMime)) {
            return res.status(400).json({ success: false, message: `Unsupported image format: ${effectiveMime}` });
        }

        const extension = PROFILE_IMAGE_EXT_BY_MIME[effectiveMime] || 'bin';
        ensureProfileImageUploadDir();

        const storageName = `${String(userId)}-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${extension}`;
        const storagePath = path.join(PROFILE_IMAGE_UPLOAD_DIR, storageName);
        await fs.promises.writeFile(storagePath, req.file.buffer, { flag: 'wx' });

        const previous = await User.findById(userId).select('profileImageFile');

        const user = await User.findByIdAndUpdate(
            userId,
            {
                $set: {
                    profileImageFile: storageName,
                    imageUrl: buildProfileImageUrl()
                }
            },
            { new: true, runValidators: true }
        ).select('-passwordHash -refreshToken');

        if (!user) {
            await removeProfileImageFile(storageName);
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (previous?.profileImageFile && previous.profileImageFile !== storageName) {
            await removeProfileImageFile(previous.profileImageFile);
        }

        io.to(userId).emit('userUpdated', user);

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'user',
            entityId: userId,
            action: 'profile_image_updated',
            ip: req.ip,
            metadata: {
                mimeType: effectiveMime,
                size: validation.size
            }
        });

        return res.status(200).json({ success: true, data: user });
    } catch (error) {
        const message = String(error?.message || '');
        if (message.includes('Attachment') || message.includes('mimetype') || message.includes('filename')) {
            return res.status(400).json({ success: false, message });
        }
        console.error('Error uploading profile image:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

/**
 * Get current user's profile image
 * GET /api/user/profile-image
 */
export const getProfileImage = async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const user = await User.findById(userId).select('profileImageFile');
        if (!user || !user.profileImageFile) {
            return res.status(404).json({ success: false, message: 'Profile image not found' });
        }

        const storagePath = resolveProfileImagePath(user.profileImageFile);
        if (!storagePath || !fs.existsSync(storagePath)) {
            return res.status(404).json({ success: false, message: 'Profile image not found' });
        }

        const extension = path.extname(storagePath).replace('.', '').toLowerCase();
        const mimeType = PROFILE_IMAGE_MIME_BY_EXT[extension] || 'application/octet-stream';
        res.set('Content-Type', mimeType);
        res.set('Cache-Control', 'private, max-age=300');
        res.set('X-Content-Type-Options', 'nosniff');
        return res.sendFile(storagePath);
    } catch (error) {
        console.error('Error serving profile image:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

/**
 * Delete current user's profile image
 * DELETE /api/user/profile-image
 */
export const deleteProfileImage = async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const current = await User.findById(userId).select('profileImageFile');
        if (!current) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const previousFile = current.profileImageFile;
        const user = await User.findByIdAndUpdate(
            userId,
            {
                $set: {
                    profileImageFile: null,
                    imageUrl: null
                }
            },
            { new: true, runValidators: true }
        ).select('-passwordHash -refreshToken');

        if (previousFile) {
            await removeProfileImageFile(previousFile);
        }

        io.to(userId).emit('userUpdated', user);
        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'user',
            entityId: userId,
            action: 'profile_image_deleted',
            ip: req.ip
        });

        return res.status(200).json({ success: true, data: user });
    } catch (error) {
        console.error('Error deleting profile image:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

/**
 * Get current user profile
 * GET /api/user/get
 */
export const getUser = async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: "Unauthorized: Authentication required" });
        }

        // Exclude sensitive fields from the response
        const user = await User.findById(userId).select('-passwordHash -refreshToken');

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.status(200).json({ success: true, data: user });
    } catch (error) {
        console.error("Error fetching user:", error);
        res.status(500).json({ success: false, message: error.message || "Server Error" });
    }
};

/**
 * Verify Master Password (Zero-Knowledge Hash check)
 * POST /api/user/verify-password
 */
export const verifyMasterPassword = async (req, res) => {
    try {
        const { masterPasswordHash } = req.body;
        const userId = req.userId;
        
        if (!userId) return res.status(401).json({ success: false, message: "Unauthorized" });

        if (typeof masterPasswordHash !== 'string' || !/^[a-f0-9]{64}$/i.test(masterPasswordHash)) {
            return res.status(400).json({ success: false, message: 'Invalid request format' });
        }

        const result = await verifyMasterPasswordHashSecure(userId, masterPasswordHash.toLowerCase());
        if (result.notSetup) {
            return res.status(400).json({ success: false, message: "Vault not set up" });
        }

        if (result.isValid) {
            const vaultStepupToken = generateVaultStepupToken(req.userId, req.userEmail, ['recover', 'key_write'], req.sessionVersion);
            res.status(200).json({
                success: true,
                message: "Vault unlocked",
                masterPasswordSalt: result.masterPasswordSalt,
                vaultStepupToken,
                vaultStepupExpiresInSeconds: Number(process.env.VAULT_STEPUP_TTL_SECONDS || 600)
            });
        } else {
            res.status(401).json({ success: false, message: "Invalid master password" });
        }
    } catch (error) {
        console.error("Verification error:", error);
        res.status(500).json({ success: false, message: "Server Error" });
    }
};

/**
 * Update vault key material for current user with step-up verification
 * PATCH /api/user/vault-keys
 */
export const updateVaultKeys = async (req, res) => {
    try {
        validateVaultStepup(req, 'key_write');

        const userId = req.userId;
        const actorEmail = req.userEmail;
        const { publicKey, encryptedPrivateKey, encryptedOrganizationPrivateKey } = req.body || {};

        const includesPublicKey = publicKey !== undefined;
        const includesEncryptedPrivateKey = encryptedPrivateKey !== undefined;
        if (includesPublicKey !== includesEncryptedPrivateKey) {
            return res.status(400).json({ success: false, message: 'publicKey and encryptedPrivateKey must be provided together' });
        }

        const updateData = {};
        if (publicKey !== undefined) {
            if (!isSafeBase64Der(publicKey, 64, 4096)) {
                return res.status(400).json({ success: false, message: 'Invalid publicKey format' });
            }
            updateData.publicKey = String(publicKey).trim();
        }

        if (encryptedPrivateKey !== undefined) {
            if (!isSafeBase64Der(encryptedPrivateKey, 64, 12000)) {
                return res.status(400).json({ success: false, message: 'Invalid encryptedPrivateKey format' });
            }
            updateData.encryptedPrivateKey = String(encryptedPrivateKey).trim();
        }

        if (encryptedOrganizationPrivateKey !== undefined) {
            if (!isSafeBase64Der(encryptedOrganizationPrivateKey, 64, 16000)) {
                return res.status(400).json({ success: false, message: 'Invalid encryptedOrganizationPrivateKey format' });
            }
            updateData.encryptedOrganizationPrivateKey = String(encryptedOrganizationPrivateKey).trim();
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ success: false, message: 'No vault key updates provided' });
        }

        const user = await User.findByIdAndUpdate(
            userId,
            { $set: updateData },
            { new: true, runValidators: true }
        ).select('-passwordHash -refreshToken');

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        await logAuditEvent({
            userId: String(userId),
            actorEmail,
            entityType: 'user',
            entityId: String(userId),
            action: 'user_vault_key_material_updated',
            ip: req.ip,
            metadata: {
                updatedFields: Object.keys(updateData)
            }
        });

        io.to(userId).emit('userUpdated', user);
        return res.status(200).json({ success: true, data: user });
    } catch (error) {
        if (error?.name === 'TokenExpiredError') {
            return res.status(401).json({ success: false, message: 'Vault verification expired. Verify master password again.' });
        }
        if (String(error?.message || '').toLowerCase().includes('vault verification')) {
            return res.status(401).json({ success: false, message: error.message });
        }
        console.error('Error updating vault keys:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

/**
 * Get current user's audit logs
 * GET /api/user/audit-logs
 */
export const getAuditLogs = async (req, res) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const {
            entityType,
            action,
            limit = 50,
            page = 1,
            startDate,
            endDate
        } = req.query;

        const parsedLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
        const parsedPage = Math.max(Number(page) || 1, 1);
        const skip = (parsedPage - 1) * parsedLimit;

        const parseDateBoundary = (value, boundary) => {
            if (!value) return null;

            if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
                const [year, month, day] = value.split('-').map(Number);
                if (boundary === 'start') {
                    return new Date(year, month - 1, day, 0, 0, 0, 0);
                }
                return new Date(year, month - 1, day, 23, 59, 59, 999);
            }

            const parsed = new Date(value);
            if (Number.isNaN(parsed.getTime())) return null;
            return parsed;
        };

        const query = { userId };
        if (entityType) {
            query.entityType = entityType;
        }
        if (action) {
            query.action = action;
        }
        if (startDate || endDate) {
            query.occurredAt = {};
            const parsedStartDate = parseDateBoundary(startDate, 'start');
            const parsedEndDate = parseDateBoundary(endDate, 'end');

            if (parsedStartDate) query.occurredAt.$gte = parsedStartDate;
            if (parsedEndDate) query.occurredAt.$lte = parsedEndDate;

            if (!query.occurredAt.$gte && !query.occurredAt.$lte) {
                delete query.occurredAt;
            }
        }

        const [items, total] = await Promise.all([
            AuditLog.find(query)
                .sort({ occurredAt: -1 })
                .skip(skip)
                .limit(parsedLimit)
                .lean(),
            AuditLog.countDocuments(query)
        ]);

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: items,
            pagination: {
                page: parsedPage,
                limit: parsedLimit,
                total,
                totalPages: Math.ceil(total / parsedLimit)
            }
        });
    } catch (error) {
        console.error('Error fetching audit logs:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

/**
 * Get User Public Key for sharing
 * GET /api/user/public-key?email=test@test.com
 */
export const getUserPublicKey = async (req, res) => {
    try {
        const { email } = req.query;
        const normalizedEmail = String(email || '').trim().toLowerCase();

        if (!normalizedEmail) {
            return res.status(400).json({ success: false, message: 'Email query parameter is required' });
        }

        const targetUser = await User.findOne({
            email: normalizedEmail,
            isActive: true,
            isDeleted: false
        }).select('_id email publicKey');
        
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'Active user not found' });
        }

        if (!targetUser.publicKey) {
            return res.status(400).json({ success: false, message: 'User has not initialized their vault keys yet' });
        }

        return res.status(200).json({
            success: true,
            data: { userId: targetUser._id, email: targetUser.email, publicKey: targetUser.publicKey }
        });
    } catch (error) {
        console.error('Error fetching user public key:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

/**
 * Recover current user's pending vault keys from escrow
 * POST /api/user/recover-password-keys
 */
export const recoverOwnPasswordKeys = async (req, res) => {
    try {
        validateVaultStepup(req, 'recover');

        const userId = req.userId;
        const actorEmail = req.userEmail;

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const user = await User.findById(userId).select('_id email isDeleted publicKey');
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (user.isDeleted) {
            return res.status(409).json({ success: false, message: 'Cannot recover deleted user' });
        }

        const userPublicKeyBase64 = String(user.publicKey || '').trim();
        if (!userPublicKeyBase64) {
            return res.status(409).json({ success: false, message: 'User public key is missing. Unlock vault first.' });
        }

        const escrowPrivateKeyPem = String(process.env.ADMIN_ESCROW_PRIVATE_KEY_PEM || '').replace(/\\n/g, '\n').trim();
        if (!escrowPrivateKeyPem) {
            return res.status(500).json({ success: false, message: 'Escrow private key is not configured on server.' });
        }

        const userPublicKey = crypto.createPublicKey({
            key: Buffer.from(userPublicKeyBase64, 'base64'),
            format: 'der',
            type: 'spki'
        });

        const pendingEntries = await Password.find({
            userId: String(userId),
            isDeleted: false,
            syncRequired: true,
            encryptedKeyForEscrow: { $type: 'string', $ne: '' }
        }).select('_id encryptedKeyForEscrow');

        if (!pendingEntries.length) {
            return res.status(200).json({
                success: true,
                message: 'No pending password keys to recover.',
                data: { total: 0, recovered: 0, failed: 0 }
            });
        }

        const bulkOps = [];
        let recovered = 0;
        let failed = 0;

        for (const entry of pendingEntries) {
            try {
                const wrappedForEscrow = Buffer.from(String(entry.encryptedKeyForEscrow || ''), 'hex');
                if (!wrappedForEscrow.length) {
                    failed += 1;
                    continue;
                }

                const rawDataKey = crypto.privateDecrypt(
                    {
                        key: escrowPrivateKeyPem,
                        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                        oaepHash: 'sha256'
                    },
                    wrappedForEscrow
                );

                const wrappedForUser = crypto.publicEncrypt(
                    {
                        key: userPublicKey,
                        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                        oaepHash: 'sha256'
                    },
                    rawDataKey
                ).toString('hex');

                bulkOps.push({
                    updateOne: {
                        filter: { _id: entry._id, userId: String(userId), isDeleted: false, syncRequired: true },
                        update: {
                            $set: {
                                encryptedKeyForUser: wrappedForUser,
                                syncRequired: false,
                                syncFromEscrowAt: null
                            },
                            $inc: { version: 1 }
                        }
                    }
                });
                recovered += 1;
            } catch {
                failed += 1;
            }
        }

        if (bulkOps.length) {
            await Password.bulkWrite(bulkOps, { ordered: false });
        }

        io.to(String(userId)).emit('vaultSecurityEvent', {
            type: 'vaultRecoveryCompleted',
            message: 'Vault key recovery completed. Refreshing vault entries.',
            ts: Date.now()
        });

        await logAuditEvent({
            userId: String(userId),
            actorEmail,
            entityType: 'user',
            entityId: String(userId),
            action: 'user_vault_key_recovery',
            ip: req.ip,
            metadata: {
                total: pendingEntries.length,
                recovered,
                failed
            }
        });

        return res.status(200).json({
            success: true,
            message: 'Vault key recovery completed.',
            data: {
                total: pendingEntries.length,
                recovered,
                failed
            }
        });
    } catch (error) {
        if (error?.name === 'TokenExpiredError') {
            return res.status(401).json({ success: false, message: 'Vault verification expired. Verify master password again.' });
        }
        if (String(error?.message || '').toLowerCase().includes('vault verification')) {
            return res.status(401).json({ success: false, message: error.message });
        }
        console.error('User recover password keys error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};
