import User from '../Models/Usermodel.js';
import AuditLog from '../Models/Auditlogmodel.js';
import Password from '../Models/Passwordmodel.js';
import Folder from '../Models/Foldermodel.js';
import Tag from '../Models/Tagmodel.js';
import { logAuditEvent } from '../services/audit.js';
import { getEscrowPublicConfig } from '../services/escrow.js';
import { isAllowedEmailDomain, normalizeEmail } from '../services/emailPolicy.js';
import { buildSafeContentDisposition, validateAttachmentInput } from '../services/uploadValidation.js';
import ExcelJS from 'exceljs';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';





const BCRYPT_ROUNDS = 12;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');
const UPLOADS_DIR = path.join(BACKEND_ROOT, 'uploads');
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const MAX_ATTACHMENT_FILE_BYTES = Number(process.env.MAX_ATTACHMENT_FILE_BYTES || 1048576);

const ensureUploadsDir = () => {
    if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
};

const parseBase64Payload = (value) => {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error('Attachment payload is required');
    }

    const trimmed = value.trim();
    const base64Part = trimmed.startsWith('data:')
        ? (trimmed.split(',')[1] || '')
        : trimmed;

    if (!base64Part || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64Part)) {
        throw new Error('Invalid base64 attachment payload');
    }

    return Buffer.from(base64Part, 'base64');
};

const resolveStoredAttachmentPath = (storedPath) => {
    if (!storedPath || typeof storedPath !== 'string') {
        return null;
    }

    if (path.isAbsolute(storedPath) && fs.existsSync(storedPath)) {
        return storedPath;
    }

    const normalized = storedPath.replace(/\\/g, '/');
    const candidates = [
        path.resolve(BACKEND_ROOT, storedPath),
        path.resolve(process.cwd(), storedPath)
    ];

    if (normalized.startsWith('uploads/')) {
        candidates.push(path.join(UPLOADS_DIR, path.basename(normalized)));
    }

    return candidates.find((candidate) => fs.existsSync(candidate)) || null;
};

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

const sanitizeUserProjection = [
    '_id',
    'email',
    'firstname',
    'lastname',
    'role',
    'isActive',
    'isDeleted',
    'deletedAt',
    'deletedBy',
    'lastLogin',
    'createdAt',
    'updatedAt'
].join(' ');

const countActiveAdmins = async () => {
    return User.countDocuments({ role: 'admin', isActive: true, isDeleted: false });
};

const buildAdminAuditQuery = ({ userId, actorEmail, entityType, action, startDate, endDate }) => {
    const query = {};

    if (userId) query.userId = String(userId);
    if (actorEmail) query.actorEmail = String(actorEmail).toLowerCase();
    if (entityType) query.entityType = entityType;
    if (action) query.action = action;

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

    return query;
};

const parseBooleanFlag = (value) => {
    if (value === true || value === false) return value;
    if (typeof value === 'string') {
        if (value.toLowerCase() === 'true') return true;
        if (value.toLowerCase() === 'false') return false;
    }
    return undefined;
};

const isAdminEscrowVerificationProvided = (req) => {
    const headerValue = String(req.headers?.['x-admin-escrow-verified'] || '').trim().toLowerCase();
    if (headerValue === 'true') return true;

    if (req.body?.adminEscrowVerified === true || req.body?.escrowVerified === true) {
        return true;
    }

    const queryFlag = parseBooleanFlag(req.query?.adminEscrowVerified);
    return queryFlag === true;
};

const ensureAdminEscrowVerification = (req, res, actionLabel) => {
    if (isAdminEscrowVerificationProvided(req)) {
        return true;
    }

    res.status(403).json({
        success: false,
        message: `Escrow verification is required to ${actionLabel}.`
    });
    return false;
};

const revokeAllShareAccessForResetUser = async (targetUserId) => {
    const revokedAt = new Date();
    const normalizedUserId = String(targetUserId);

    // 1) Revoke all shares on passwords owned by this user.
    const ownedShareResult = await Password.updateMany(
        { userId: normalizedUserId, isDeleted: false, 'shares.revokedAt': null },
        {
            $set: { 'shares.$[share].revokedAt': revokedAt },
            $inc: { version: 1 }
        },
        {
            arrayFilters: [{ 'share.revokedAt': null }]
        }
    );

    // 2) Revoke this user's recipient access on passwords owned by others.
    const recipientShareResult = await Password.updateMany(
        {
            isDeleted: false,
            userId: { $ne: normalizedUserId },
            shares: {
                $elemMatch: {
                    userId: normalizedUserId,
                    revokedAt: null
                }
            }
        },
        {
            $set: { 'shares.$[share].revokedAt': revokedAt },
            $inc: { version: 1 }
        },
        {
            arrayFilters: [{ 'share.userId': normalizedUserId, 'share.revokedAt': null }]
        }
    );

    return {
        revokedAt,
        ownerPasswordsUpdated: Number(ownedShareResult?.modifiedCount || 0),
        recipientPasswordsUpdated: Number(recipientShareResult?.modifiedCount || 0),
    };
};

const MAX_SHARE_VALIDITY_DAYS = 365;

const isShareActive = (share, now = Date.now()) => {
    if (!share) return false;
    if (share.revokedAt) return false;
    if (share.validityExpiresAt) {
        const expiresAt = new Date(share.validityExpiresAt).getTime();
        if (Number.isFinite(expiresAt) && expiresAt <= now) {
            return false;
        }
    }
    return true;
};

const getActiveRecipientUserIdsFromShares = (shares, now = Date.now()) => {
    if (!Array.isArray(shares) || !shares.length) return [];
    return [...new Set(
        shares
            .filter((share) => isShareActive(share, now))
            .map((share) => String(share?.userId || '').trim())
            .filter(Boolean)
    )];
};

const parseShareValidity = (validityExpiresAt) => {
    if (validityExpiresAt === undefined || validityExpiresAt === null || validityExpiresAt === '') {
        return null;
    }

    const parsed = new Date(validityExpiresAt);
    if (Number.isNaN(parsed.getTime())) {
        throw new Error('Invalid share validity expiry date');
    }

    const now = Date.now();
    if (parsed.getTime() <= now) {
        throw new Error('Share validity must be in the future');
    }

    const maxFuture = now + (MAX_SHARE_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
    if (parsed.getTime() > maxFuture) {
        throw new Error(`Share validity cannot exceed ${MAX_SHARE_VALIDITY_DAYS} days`);
    }

    return parsed;
};

const parseFolderMemberEncryptedKeys = (value) => {
    if (value === undefined || value === null) {
        return new Map();
    }

    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('folderMemberEncryptedKeys must be an object keyed by userId');
    }

    const normalizedMap = new Map();
    for (const [rawUserId, rawEncryptedKey] of Object.entries(value)) {
        const recipientUserId = String(rawUserId || '').trim();
        const encryptedKey = String(rawEncryptedKey || '').trim().toLowerCase();

        if (!recipientUserId) {
            throw new Error('folderMemberEncryptedKeys contains an invalid userId key');
        }

        if (!/^[a-f0-9]+$/.test(encryptedKey) || encryptedKey.length < 128) {
            throw new Error(`Invalid encrypted key for user ${recipientUserId}`);
        }

        normalizedMap.set(recipientUserId, encryptedKey);
    }

    return normalizedMap;
};


const buildActiveShareAccessCondition = (targetUserId, now = new Date()) => ({
    shares: {
        $elemMatch: {
            userId: String(targetUserId),
            revokedAt: null,
            $or: [
                { validityExpiresAt: null },
                { validityExpiresAt: { $gt: now } }
            ]
        }
    }
});

const emitSocketEvent = async (userId, eventName, payload) => {
    try {
        const { io } = await import('../app.js');
        io.to(String(userId)).emit(eventName, payload);
    } catch {
        // Socket may be unavailable in some execution contexts.
    }
};

const revokeUserSocketSessions = async (userId, reason = 'admin_session_revoked') => {
    try {
        const { disconnectUserSockets } = await import('../app.js');
        disconnectUserSockets(String(userId), reason);
    } catch {
        // Socket revocation is best-effort in contexts where websocket server is unavailable.
    }
};

const emitSocketEventForAdminAction = async (targetUserId, actorUserId, eventName, payload) => {
    await emitSocketEvent(String(targetUserId), eventName, payload);
    if (actorUserId && String(actorUserId) !== String(targetUserId)) {
        await emitSocketEvent(String(actorUserId), eventName, payload);
    }
};

const getActiveRecipientSetFromShares = (shares, now = Date.now()) => {
    const recipientIds = getActiveRecipientUserIdsFromShares(shares, now);
    return new Set(recipientIds.map((id) => String(id)));
};

const emitShareAwareUpdate = async ({
    beforeShares,
    afterShares,
    ownerUserId,
    actorUserId,
    targetUserId,
    updateEventName,
    revokedEventName,
    buildUpdatePayload,
    buildRevokedPayload
}) => {
    const ownerId = String(ownerUserId || '');
    const actorId = String(actorUserId || '');
    const targetId = String(targetUserId || '');

    const previousRecipients = getActiveRecipientSetFromShares(beforeShares);
    const currentRecipients = getActiveRecipientSetFromShares(afterShares);

    for (const recipientId of currentRecipients) {
        if (!recipientId) continue;
        if (recipientId === ownerId || recipientId === actorId || recipientId === targetId) continue;

        await emitSocketEvent(recipientId, updateEventName, buildUpdatePayload(recipientId));
    }

    for (const recipientId of previousRecipients) {
        if (!recipientId || currentRecipients.has(recipientId)) continue;
        if (recipientId === ownerId || recipientId === actorId || recipientId === targetId) continue;

        const revokedPayload = typeof buildRevokedPayload === 'function'
            ? buildRevokedPayload(recipientId)
            : buildRevokedPayload;

        await emitSocketEvent(recipientId, revokedEventName, revokedPayload);
    }

    const allRecipients = new Set([...previousRecipients, ...currentRecipients]);
    for (const recipientId of allRecipients) {
        if (!recipientId) continue;
        if (recipientId === ownerId || recipientId === actorId || recipientId === targetId) continue;

        await emitSocketEvent(recipientId, 'sharedDataChanged', {
            ownerUserId: ownerId || null,
            updatedBy: actorId || null,
            at: new Date().toISOString()
        });
    }
};

const sanitizeFolderProjection = (doc, viewerUserId = null) => {
    const f = doc.toObject ? doc.toObject() : doc;
    const now = Date.now();

    let activeShares = [];
    if (Array.isArray(f.shares) && f.shares.length > 0) {
        const filteredShares = f.shares.filter((share) => isShareActive(share, now));

        if (viewerUserId) {
            // Recipient view: only show their own share entry
            activeShares = filteredShares
                .filter((share) => String(share.userId) === String(viewerUserId))
                .map((share) => ({
                    userId: String(share.userId),
                    encryptedFolderKey: share.encryptedFolderKey,
                    role: share.role || 'viewer',
                    sharedBy: share.sharedBy ? String(share.sharedBy) : null,
                    sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                    message: share.message || '',
                    validityExpiresAt: share.validityExpiresAt || null,
                    sharedAt: share.sharedAt || null
                }));
        } else {
            // Owner or admin view: show all active shares
            activeShares = filteredShares.map((share) => ({
                userId: String(share.userId),
                encryptedFolderKey: share.encryptedFolderKey,
                role: share.role || 'viewer',
                sharedBy: share.sharedBy ? String(share.sharedBy) : null,
                sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                message: share.message || '',
                validityExpiresAt: share.validityExpiresAt || null,
                sharedAt: share.sharedAt || null
            }));
        }
    }

    return {
        _id: f._id,
        userId: f.userId,
        title: f.title,
        parentId: f.parentId,
        wrappedAdminKey: f.wrappedAdminKey,
        adminKeyId: f.adminKeyId,
        shares: activeShares,
        isDeleted: f.isDeleted,
        deletedAt: f.deletedAt,
        version: f.version,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt
    };
};

const sanitizePasswordProjection = (doc, viewerUserId = null) => {
    const p = doc.toObject ? doc.toObject() : doc;
    const now = Date.now();

    // If viewerUserId is provided, filter shares to only what that user should see
    let activeShares = [];
    if (Array.isArray(p.shares) && p.shares.length > 0) {
        const filteredShares = p.shares.filter((share) => isShareActive(share, now));

        if (viewerUserId) {
            // Recipient view: only show their own share entry
            activeShares = filteredShares
                .filter((share) => String(share.userId) === String(viewerUserId))
                .map((share) => ({
                    userId: String(share.userId),
                    encryptedKey: share.encryptedKey,
                    sharedBy: share.sharedBy ? String(share.sharedBy) : null,
                    sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                    message: share.message || '',
                    validityExpiresAt: share.validityExpiresAt || null,
                    sharedAt: share.sharedAt || null
                }));
        } else {
            // Owner or admin view: show all active shares
            activeShares = filteredShares.map((share) => ({
                userId: String(share.userId),
                encryptedKey: share.encryptedKey,
                sharedBy: share.sharedBy ? String(share.sharedBy) : null,
                sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                message: share.message || '',
                validityExpiresAt: share.validityExpiresAt || null,
                sharedAt: share.sharedAt || null
            }));
        }
    }

    return {
        _id: p._id,
        userId: p.userId,
        title: p.title,
        encryptedData: p.encryptedData,
        iv: p.iv,
        authTag: p.authTag,
        encryptedKeyForUser: p.encryptedKeyForUser,
        encryptedKeyForEscrow: p.encryptedKeyForEscrow,
        folder: p.folder,
        tags: p.tags,
        icon: p.icon,
        color: p.color,
        customFields: Array.isArray(p.customFields) ? p.customFields : [],
        attachments: Array.isArray(p.attachments)
            ? p.attachments.map((a) => ({
                _id: a?._id,
                filename: a?.filename,
                mimetype: a?.mimetype,
                size: a?.size,
                uploadedAt: a?.uploadedAt
            }))
            : [],
        shares: activeShares,
        isFavorite: p.isFavorite,
        isDeleted: p.isDeleted,
        deletedAt: p.deletedAt,
        syncRequired: p.syncRequired === true,
        syncFromEscrowAt: p.syncFromEscrowAt || null,
        version: p.version,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt
    };
};

const validateEncryptionPayload = ({ encryptedData, iv, authTag }) => {
    const hasAny = encryptedData !== undefined || iv !== undefined || authTag !== undefined;
    if (!hasAny) return null;

    if (!encryptedData || typeof encryptedData !== 'string' || !encryptedData.trim()) {
        return 'encryptedData is required when encryption payload is present';
    }
    if (!iv || typeof iv !== 'string' || !iv.trim()) {
        return 'iv is required when encryption payload is present';
    }
    if (!authTag || typeof authTag !== 'string' || !authTag.trim()) {
        return 'authTag is required when encryption payload is present';
    }

    const hexRegex = /^[a-f0-9]*$/i;
    if (!hexRegex.test(encryptedData) || !hexRegex.test(iv) || !hexRegex.test(authTag)) {
        return 'encryptedData, iv, and authTag must be hex strings';
    }

    return null;
};

const resolveFolderForUser = async (targetUserId, folderInput) => {
    if (folderInput === undefined) {
        return { includeInUpdate: false, value: undefined, error: null };
    }

    if (folderInput === null || folderInput === '') {
        return { includeInUpdate: true, value: null, error: null };
    }

    if (!mongoose.Types.ObjectId.isValid(folderInput)) {
        return { includeInUpdate: true, value: null, error: 'Invalid folder id' };
    }

    const folderDoc = await Folder.findOne({ _id: folderInput, userId: targetUserId });
    if (!folderDoc) {
        return { includeInUpdate: true, value: null, error: 'Folder not found for target user' };
    }

    return { includeInUpdate: true, value: folderDoc._id, error: null };
};

const resolveTagsForUser = async (targetUserId, tagsInput) => {
    if (!Array.isArray(tagsInput)) {
        return { includeInUpdate: false, value: undefined, error: null };
    }

    const processedTags = [];
    for (const tagItem of tagsInput) {
        if (mongoose.Types.ObjectId.isValid(tagItem)) {
            const existingTag = await Tag.findOne({ _id: tagItem, userId: targetUserId });
            if (!existingTag) {
                return { includeInUpdate: true, value: [], error: `Tag not found for target user: ${tagItem}` };
            }
            processedTags.push(existingTag._id);
            continue;
        }

        if (typeof tagItem !== 'string' || !tagItem.trim()) {
            return { includeInUpdate: true, value: [], error: 'Each tag must be a valid ObjectId or non-empty string title' };
        }

        let tag = await Tag.findOne({ userId: targetUserId, title: tagItem.trim() });
        if (!tag) {
            tag = new Tag({ userId: targetUserId, title: tagItem.trim() });
            await tag.save();
        }
        processedTags.push(tag._id);
    }

    return { includeInUpdate: true, value: processedTags, error: null };
};

const createUserAdmin = async (req, res) => {
    try {
        const actorEmail = req.userEmail;
        const actorUserId = req.userId;
        const { firstname, lastname, email, password, role, gender, mobile, imageUrl, inactivityTimeout } = req.body;

        if (!firstname || !lastname || !email || !password) {
            return res.status(400).json({
                success: false,
                message: 'firstname, lastname, email, and password are required'
            });
        }

        if (typeof password !== 'string' || password.length < 12) {
            return res.status(400).json({ success: false, message: 'Password must be at least 12 characters long' });
        }

        const normalizedEmail = normalizeEmail(email);

        if (!isAllowedEmailDomain(normalizedEmail)) {
            return res.status(403).json({
                success: false,
                message: 'User creation is restricted to approved email domains'
            });
        }

        const existing = await User.findOne({ email: normalizedEmail });
        if (existing) {
            return res.status(409).json({ success: false, message: 'Email already registered' });
        }

        const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        const newUser = new User({
            firstname: String(firstname).trim(),
            lastname: String(lastname).trim(),
            email: normalizedEmail,
            passwordHash,
            role: role === 'admin' ? 'admin' : 'user',
            gender,
            mobile,
            imageUrl,
            inactivityTimeout,
            masterPasswordHash: 'PENDING_SETUP'
        });

        await newUser.save();

        await logAuditEvent({
            userId: newUser._id.toString(),
            actorEmail,
            entityType: 'user',
            entityId: newUser._id.toString(),
            action: 'admin_user_created',
            ip: req.ip,
            metadata: {
                actorUserId,
                email: newUser.email,
                role: newUser.role
            }
        });

        const sanitized = await User.findById(newUser._id).select(sanitizeUserProjection);
        return res.status(201).json({ success: true, data: sanitized });
    } catch (error) {
        console.error('Admin create user error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const updateUserAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const {
            firstname,
            lastname,
            role,
            gender,
            mobile,
            imageUrl,
            inactivityTimeout,
            isEmailVerified,
            isActive,
            isDeleted
        } = req.body;

        const targetUser = await User.findById(targetUserId);
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const nextRole = role === 'admin' || role === 'user' ? role : targetUser.role;
        const nextIsActive = typeof isActive === 'boolean' ? isActive : targetUser.isActive;
        const nextIsDeleted = typeof isDeleted === 'boolean' ? isDeleted : targetUser.isDeleted;

        const isTargetAdmin = targetUser.role === 'admin';
        const willLoseAdminPrivileges = isTargetAdmin && nextRole !== 'admin';
        const willBecomeInactiveAdmin = isTargetAdmin && !nextIsActive;
        const willBecomeDeletedAdmin = isTargetAdmin && nextIsDeleted;

        if (willLoseAdminPrivileges || willBecomeInactiveAdmin || willBecomeDeletedAdmin) {
            const activeAdminCount = await countActiveAdmins();
            if (activeAdminCount <= 1) {
                return res.status(409).json({
                    success: false,
                    message: 'Cannot modify the last active admin in a way that removes admin access'
                });
            }
        }

        if (actorUserId === targetUserId && (nextIsDeleted || !nextIsActive)) {
            return res.status(409).json({
                success: false,
                message: 'You cannot delete or deactivate your own account via this endpoint'
            });
        }

        if (firstname !== undefined) targetUser.firstname = firstname;
        if (lastname !== undefined) targetUser.lastname = lastname;
        if (gender !== undefined) targetUser.gender = gender;
        if (mobile !== undefined) targetUser.mobile = mobile;
        if (imageUrl !== undefined) targetUser.imageUrl = imageUrl;
        if (inactivityTimeout !== undefined) targetUser.inactivityTimeout = inactivityTimeout;
        if (typeof isEmailVerified === 'boolean') targetUser.isEmailVerified = isEmailVerified;
        if (role === 'admin' || role === 'user') targetUser.role = role;
        if (typeof isActive === 'boolean') targetUser.isActive = isActive;
        if (typeof isDeleted === 'boolean') {
            targetUser.isDeleted = isDeleted;
            targetUser.deletedAt = isDeleted ? new Date() : null;
            targetUser.deletedBy = isDeleted ? actorUserId : null;
        }

        if (!targetUser.isActive || targetUser.isDeleted) {
            targetUser.refreshToken = null;
            targetUser.sessionVersion = Number(targetUser.sessionVersion || 0) + 1;
        }

        await targetUser.save();
        if (!targetUser.isActive || targetUser.isDeleted) {
            await revokeUserSocketSessions(targetUser._id, 'admin_account_disabled');
        }

        await logAuditEvent({
            userId: targetUser._id.toString(),
            actorEmail,
            entityType: 'user',
            entityId: targetUser._id.toString(),
            action: 'admin_user_updated',
            ip: req.ip,
            metadata: {
                actorUserId,
                role: targetUser.role,
                isActive: targetUser.isActive,
                isDeleted: targetUser.isDeleted
            }
        });

        const sanitized = await User.findById(targetUser._id).select(sanitizeUserProjection);
        return res.status(200).json({ success: true, data: sanitized });
    } catch (error) {
        console.error('Admin update user error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const listUserPasswordsAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const includeDeleted = parseBooleanFlag(req.query.includeDeleted) === true;

        const user = await User.findById(targetUserId).select('_id');
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const query = includeDeleted
            ? { userId: String(targetUserId) }
            : { userId: String(targetUserId), isDeleted: false };

        const passwords = await Password.find(query)
            .sort({ createdAt: -1 })
            .populate('tags')
            .populate('folder');

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: passwords.map((item) => sanitizePasswordProjection(item))
        });
    } catch (error) {
        console.error('Admin list passwords error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};
const getUserPasswordAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const password = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        })
            .populate('tags')
            .populate('folder');

        if (!password) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: password._id.toString(),
            action: 'admin_password_view',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: password.title
            }
        });

        // Escrow: No threshold or admin shares required. Decryption is client-side.
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: sanitizePasswordProjection(password)
        });
    } catch (error) {
        console.error('Admin get password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const logUserPasswordViewAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const source = String(req.body?.source || 'drawer').trim() || 'drawer';
        const escrowVerified = req.body?.escrowVerified === true;

        const password = await Password.findOne({
            _id: passwordId,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        })
            .select('_id title isDeleted');

        if (!password) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: password._id.toString(),
            action: 'admin_password_view',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: password.title,
                source,
                escrowVerified,
                isDeleted: Boolean(password.isDeleted)
            }
        });

        return res.status(200).json({ success: true });
    } catch (error) {
        console.error('Admin log password view error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const createUserPasswordAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'create passwords in admin user vault')) {
            return;
        }

        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const { title, encryptedData, iv, authTag, icon, color, folder, tags, isFavorite, folderMemberEncryptedKeys } = req.body;

        if (!title || typeof title !== 'string' || !title.trim()) {
            return res.status(400).json({ success: false, message: 'title is required' });
        }

        const encryptionError = validateEncryptionPayload({ encryptedData, iv, authTag });
        if (encryptionError) {
            return res.status(400).json({ success: false, message: encryptionError });
        }

        if (!req.body.encryptedKeyForUser || typeof req.body.encryptedKeyForUser !== 'string') {
            return res.status(400).json({ success: false, message: 'encryptedKeyForUser is required' });
        }

        const existing = await Password.findOne({ userId: String(targetUserId), title: title.trim() });
        if (existing) {
            return res.status(409).json({ success: false, message: 'Password with this title already exists for the user (including trash)' });
        }

        const resolvedFolder = await resolveFolderForUser(String(targetUserId), folder);
        if (resolvedFolder.error) {
            return res.status(400).json({ success: false, message: resolvedFolder.error });
        }

        const resolvedTags = await resolveTagsForUser(String(targetUserId), tags);
        if (resolvedTags.error) {
            return res.status(400).json({ success: false, message: resolvedTags.error });
        }

        let inheritedPasswordShares = [];
        if (resolvedFolder.includeInUpdate && resolvedFolder.value) {
            const folderDoc = await Folder.findOne({
                _id: resolvedFolder.value,
                userId: String(targetUserId),
                isDeleted: false
            }).select('shares');

            if (!folderDoc) {
                return res.status(400).json({ success: false, message: 'Selected folder is invalid or unavailable' });
            }

            const nowTs = Date.now();
            const activeFolderShares = Array.isArray(folderDoc.shares)
                ? folderDoc.shares.filter((share) => isShareActive(share, nowTs) && String(share?.userId || '') !== String(targetUserId))
                : [];

            if (activeFolderShares.length > 0) {
                let encryptedKeysByRecipient;
                try {
                    encryptedKeysByRecipient = parseFolderMemberEncryptedKeys(folderMemberEncryptedKeys);
                } catch (validationError) {
                    return res.status(400).json({ success: false, message: validationError.message });
                }

                const missingRecipientIds = [];
                const now = new Date();
                inheritedPasswordShares = activeFolderShares
                    .map((share) => {
                        const recipientUserId = String(share?.userId || '').trim();
                        const encryptedKey = encryptedKeysByRecipient.get(recipientUserId);

                        if (!encryptedKey) {
                            missingRecipientIds.push(recipientUserId);
                            return null;
                        }

                        return {
                            userId: recipientUserId,
                            encryptedKey,
                            sharedBy: String(share?.sharedBy || targetUserId),
                            sourceTeamId: share?.sourceTeamId ? String(share.sourceTeamId) : null,
                            message: String(share?.message || '').trim(),
                            validityExpiresAt: share?.validityExpiresAt || null,
                            sharedAt: now,
                            revokedAt: null
                        };
                    })
                    .filter(Boolean);

                if (missingRecipientIds.length > 0) {
                    return res.status(400).json({
                        success: false,
                        message: 'Missing encrypted keys for one or more shared-folder recipients',
                        data: { missingRecipientIds }
                    });
                }
            }
        }

        // Escrow: Store encryptedKeyForUser and encryptedKeyForEscrow (provided by client)
        const password = new Password({
            userId: String(targetUserId),
            title: title.trim(),
            encryptedData,
            iv,
            authTag,
            encryptedKeyForUser: req.body.encryptedKeyForUser,
            encryptedKeyForEscrow: req.body.encryptedKeyForEscrow,
            icon: typeof icon === 'string' && icon.trim() ? icon.trim() : undefined,
            color: typeof color === 'string' && color.trim() ? color.trim() : undefined,
            folder: resolvedFolder.includeInUpdate ? resolvedFolder.value : undefined,
            tags: resolvedTags.includeInUpdate ? resolvedTags.value : [],
            isFavorite: typeof isFavorite === 'boolean' ? isFavorite : false,
            shares: inheritedPasswordShares,
            version: 1
        });

        await password.save();
        await password.populate('tags');
        await password.populate('folder');

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: password._id.toString(),
            action: 'admin_password_create',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: password.title
            }
        });

        const ownerUserId = String(targetUserId);

        // Emit to owner with full share data
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'passwordCreated', sanitizePasswordProjection(password, ownerUserId));

        // Emit to each active shared recipient with their personalized view
        const activePasswordRecipients = getActiveRecipientUserIdsFromShares(password.shares);
        for (const recipientId of activePasswordRecipients) {
            if (recipientId !== ownerUserId && recipientId !== String(actorUserId)) {
                await emitSocketEvent(recipientId, 'passwordCreated', sanitizePasswordProjection(password, recipientId));
            }
        }

        return res.status(201).json({ success: true, data: sanitizePasswordProjection(password, ownerUserId) });
    } catch (error) {
        console.error('Admin create password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const createUserPasswordDecryptedAdmin = async (req, res) => {
    return res.status(501).json({ success: false, message: 'Server-side encryption is disabled in Zero-Knowledge architecture' });
};


const updateUserPasswordAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'update passwords in admin user vault')) {
            return;
        }

        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const existing = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        });
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }
        // Escrow: No threshold or admin shares required. Update is allowed.

        const {
            title,
            encryptedData,
            iv,
            authTag,
            icon,
            color,
            customFields,
            folder,
            tags,
            isFavorite,
            isDeleted,
            encryptedKeyForEscrow
        } = req.body;

        const previousShares = Array.isArray(existing.shares) ? [...existing.shares] : [];

        const encryptionError = validateEncryptionPayload({ encryptedData, iv, authTag });
        if (encryptionError) {
            return res.status(400).json({ success: false, message: encryptionError });
        }


        const updateData = {};
        if (title !== undefined) {
            if (typeof title !== 'string' || !title.trim()) {
                return res.status(400).json({ success: false, message: 'title must be a non-empty string' });
            }
            updateData.title = title.trim();
        }
        if (encryptedData !== undefined) updateData.encryptedData = encryptedData;
        if (iv !== undefined) updateData.iv = iv;
        if (authTag !== undefined) updateData.authTag = authTag;
        if (icon !== undefined) updateData.icon = icon;
        if (color !== undefined) updateData.color = color;
        if (customFields !== undefined) {
            if (!Array.isArray(customFields)) {
                return res.status(400).json({ success: false, message: 'customFields must be an array' });
            }
            updateData.customFields = customFields;
        }
        if (req.body.encryptedKeyForUser !== undefined) {
            updateData.encryptedKeyForUser = req.body.encryptedKeyForUser;
        }
        if (encryptedKeyForEscrow !== undefined) {
            if (encryptedKeyForEscrow !== null && typeof encryptedKeyForEscrow !== 'string') {
                return res.status(400).json({ success: false, message: 'encryptedKeyForEscrow must be a string or null' });
            }
            updateData.encryptedKeyForEscrow = encryptedKeyForEscrow;
        }
        if (typeof isFavorite === 'boolean') updateData.isFavorite = isFavorite;

        const ownerUserId = String(existing.userId);

        const resolvedFolder = await resolveFolderForUser(ownerUserId, folder);
        if (resolvedFolder.error) {
            return res.status(400).json({ success: false, message: resolvedFolder.error });
        }
        if (resolvedFolder.includeInUpdate) {
            updateData.folder = resolvedFolder.value;
        }

        const resolvedTags = await resolveTagsForUser(ownerUserId, tags);
        if (resolvedTags.error) {
            return res.status(400).json({ success: false, message: resolvedTags.error });
        }
        if (resolvedTags.includeInUpdate) {
            updateData.tags = resolvedTags.value;
        }

        if (typeof isDeleted === 'boolean') {
            updateData.isDeleted = isDeleted;
            updateData.deletedAt = isDeleted ? new Date() : null;
        }



        const updated = await Password.findOneAndUpdate(
            { _id: passwordId, isDeleted: false },
            { $set: updateData, $inc: { version: 1 } },
            { new: true }
        ).populate('tags').populate('folder');

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: updated._id.toString(),
            action: 'admin_password_update',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: updated.title,
                hasEscrowKey: typeof updated.encryptedKeyForEscrow === 'string' && updated.encryptedKeyForEscrow.length > 0,
                escrowKeyId: updated.escrowKeyId || null
            }
        });

        // Emit to owner with full share data
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'passwordUpdated', sanitizePasswordProjection(updated, ownerUserId));

        // Emit to target user (if different from owner) with their personalized view
        if (ownerUserId !== String(targetUserId)) {
            await emitSocketEvent(String(targetUserId), 'passwordUpdated', sanitizePasswordProjection(updated, String(targetUserId)));
        }

        await emitShareAwareUpdate({
            beforeShares: previousShares,
            afterShares: updated.shares,
            ownerUserId,
            actorUserId,
            targetUserId,
            updateEventName: 'passwordUpdated',
            revokedEventName: 'passwordDeleted',
            buildUpdatePayload: (recipientId) => sanitizePasswordProjection(updated, recipientId),
            buildRevokedPayload: () => String(updated._id)
        });

        return res.status(200).json({ success: true, data: sanitizePasswordProjection(updated, ownerUserId) });
    } catch (error) {
        console.error('Admin update password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};


const deleteUserPasswordAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'delete passwords in admin user vault')) {
            return;
        }

        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const existing = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        });
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }
        // Escrow: No threshold or admin shares required. Delete is allowed.

        const ownerUserId = String(existing.userId);

        if (ownerUserId !== String(targetUserId)) {
            const shareIndex = Array.isArray(existing.shares)
                ? existing.shares.findIndex((share) => String(share?.userId) === String(targetUserId) && isShareActive(share))
                : -1;

            if (shareIndex === -1) {
                return res.status(404).json({ success: false, message: 'Shared access not found for target user' });
            }

            existing.shares[shareIndex].revokedAt = new Date();
            existing.version = Number(existing.version || 0) + 1;
            await existing.save();
            await existing.populate('tags');
            await existing.populate('folder');

            await logAuditEvent({
                userId: String(targetUserId),
                actorEmail,
                entityType: 'password',
                entityId: existing._id.toString(),
                action: 'admin_password_shared_access_revoked',
                ip: req.ip,
                metadata: {
                    actorUserId,
                    title: existing.title,
                    ownerUserId,
                    revokedForUserId: String(targetUserId)
                }
            });

            await emitSocketEvent(ownerUserId, 'passwordUpdated', sanitizePasswordProjection(existing));
            await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'passwordDeleted', passwordId);

            return res.status(200).json({ success: true, message: 'Shared access revoked for target user' });
        }

        const deletedPassword = await Password.findOneAndUpdate(
            { _id: passwordId, userId: String(targetUserId), isDeleted: false },
            { $set: { isDeleted: true, deletedAt: new Date() }, $inc: { version: 1 } },
            { new: true }
        );

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: deletedPassword._id.toString(),
            action: 'admin_password_delete',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: deletedPassword.title
            }
        });

        await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'passwordDeleted', passwordId);

        const activePasswordRecipients = getActiveRecipientUserIdsFromShares(deletedPassword.shares);
        for (const recipientId of activePasswordRecipients) {
            if (recipientId !== String(targetUserId) && recipientId !== String(actorUserId)) {
                await emitSocketEvent(recipientId, 'passwordDeleted', passwordId);
            }
        }

        return res.status(200).json({ success: true, message: 'Password moved to trash' });
    } catch (error) {
        console.error('Admin delete password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const shareUserPasswordAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'share passwords in admin user vault')) {
            return;
        }

        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const { targetUserId: recipientUserIdRaw, encryptedKeyForTarget, validityExpiresAt, message } = req.body || {};

        if (!recipientUserIdRaw || typeof recipientUserIdRaw !== 'string') {
            return res.status(400).json({ success: false, message: 'targetUserId is required' });
        }

        if (!encryptedKeyForTarget || typeof encryptedKeyForTarget !== 'string') {
            return res.status(400).json({ success: false, message: 'encryptedKeyForTarget is required' });
        }

        const encryptedKey = String(encryptedKeyForTarget).trim().toLowerCase();
        if (!/^[a-f0-9]+$/.test(encryptedKey) || encryptedKey.length < 128) {
            return res.status(400).json({ success: false, message: 'Invalid encryptedKeyForTarget format' });
        }

        const recipientUserId = String(recipientUserIdRaw);
        const shareMessage = typeof message === 'string' ? message.trim() : '';
        if (shareMessage.length > 500) {
            return res.status(400).json({ success: false, message: 'Share message exceeds 500 characters' });
        }

        let parsedExpiry = null;
        try {
            parsedExpiry = parseShareValidity(validityExpiresAt);
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message });
        }

        const [ownerUser, recipientUser] = await Promise.all([
            User.findById(targetUserId).select('_id'),
            User.findById(recipientUserId).select('_id email isActive isDeleted')
        ]);

        if (!ownerUser) {
            return res.status(404).json({ success: false, message: 'Target user not found' });
        }

        if (!recipientUser || !recipientUser.isActive || recipientUser.isDeleted) {
            return res.status(404).json({ success: false, message: 'Recipient user not found or inactive' });
        }

        const passwordDoc = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        });
        if (!passwordDoc) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }

        const ownerUserId = String(passwordDoc.userId);
        if (recipientUserId === ownerUserId) {
            return res.status(400).json({ success: false, message: 'Cannot share to the same owner user' });
        }

        const now = new Date();
        const existingShares = Array.isArray(passwordDoc.shares) ? passwordDoc.shares : [];
        const nextShares = existingShares.filter((share) => String(share?.userId) !== recipientUserId);

        nextShares.push({
            userId: recipientUserId,
            encryptedKey,
            sharedBy: String(actorUserId),
            message: shareMessage,
            validityExpiresAt: parsedExpiry,
            sharedAt: now,
            revokedAt: null
        });

        passwordDoc.shares = nextShares;
        passwordDoc.version = Number(passwordDoc.version || 0) + 1;
        await passwordDoc.save();
        await passwordDoc.populate(['tags', 'folder']);

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: passwordDoc._id.toString(),
            action: 'admin_password_share',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: passwordDoc.title,
                ownerUserId,
                targetUserId: recipientUserId,
                targetEmail: recipientUser.email,
                validityExpiresAt: parsedExpiry || null
            }
        });

        const ownerPayload = sanitizePasswordProjection(passwordDoc, ownerUserId);
        const recipientPayload = sanitizePasswordProjection(passwordDoc, recipientUserId);

        // Emit to owner
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'passwordUpdated', ownerPayload);

        // Emit to target user (if different from owner)
        if (ownerUserId !== String(targetUserId)) {
            await emitSocketEvent(String(targetUserId), 'passwordUpdated', sanitizePasswordProjection(passwordDoc, String(targetUserId)));
        }

        // Emit to the new recipient
        await emitSocketEvent(recipientUserId, 'passwordUpdated', recipientPayload);

        return res.status(200).json({
            success: true,
            message: 'Password shared successfully',
            data: {
                passwordId: String(passwordDoc._id),
                ownerUserId,
                targetUserId: recipientUserId,
                validityExpiresAt: parsedExpiry || null
            }
        });
    } catch (error) {
        console.error('Admin share password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};
const listUserTrashAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;

        const user = await User.findById(targetUserId).select('_id');
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const passwords = await Password.find({ userId: String(targetUserId), isDeleted: true })
            .sort({ deletedAt: -1, updatedAt: -1, createdAt: -1 })
            .populate('tags')
            .populate('folder');

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: passwords.map((item) => sanitizePasswordProjection(item))
        });
    } catch (error) {
        console.error('Admin list trash error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const restoreUserPasswordAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'restore passwords in admin user vault')) {
            return;
        }

        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const password = await Password.findOne({ _id: passwordId, userId: String(targetUserId), isDeleted: true });
        if (!password) {
            return res.status(404).json({ success: false, message: 'Password not found in trash for target user' });
        }

        if (password.folder) {
            const folder = await Folder.findOne({ _id: password.folder, userId: String(targetUserId) });
            if (!folder) {
                password.folder = null;
            }
        }

        password.isDeleted = false;
        password.deletedAt = null;
        password.version = Number(password.version || 0) + 1;
        await password.save();
        await password.populate('tags');
        await password.populate('folder');

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: password._id.toString(),
            action: 'admin_password_restore',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: password.title,
                folderId: password.folder?._id || null
            }
        });

        await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'passwordRestored', sanitizePasswordProjection(password));

        const activePasswordRecipients = getActiveRecipientUserIdsFromShares(password.shares);
        for (const recipientId of activePasswordRecipients) {
            if (recipientId !== String(targetUserId) && recipientId !== String(actorUserId)) {
                await emitSocketEvent(recipientId, 'passwordRestored', sanitizePasswordProjection(password));
            }
        }

        return res.status(200).json({ success: true, data: sanitizePasswordProjection(password), message: 'Password restored from trash' });
    } catch (error) {
        console.error('Admin restore password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};


const permanentDeleteUserPasswordAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'permanently delete passwords in admin user vault')) {
            return;
        }

        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const existing = await Password.findOne({ _id: passwordId, userId: String(targetUserId) });
        if (!existing || !existing.isDeleted) {
            return res.status(404).json({ success: false, message: 'Password not found in trash for target user' });
        }
        // Escrow: No threshold or admin shares required. Permanent delete is allowed.

        const deletedPassword = await Password.findOneAndDelete({
            _id: passwordId,
            userId: String(targetUserId),
            isDeleted: true
        });

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: deletedPassword._id.toString(),
            action: 'admin_password_permanent_delete',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: deletedPassword.title
            }
        });

        await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'passwordPermanentlyDeleted', passwordId);

        const activePasswordRecipients = getActiveRecipientUserIdsFromShares(deletedPassword.shares);
        for (const recipientId of activePasswordRecipients) {
            if (recipientId !== String(targetUserId) && recipientId !== String(actorUserId)) {
                await emitSocketEvent(recipientId, 'passwordPermanentlyDeleted', passwordId);
            }
        }

        return res.status(200).json({ success: true, message: 'Password permanently deleted' });
    } catch (error) {
        console.error('Admin permanent delete password error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getEscrowStatusAdmin = async (req, res) => {
    try {
        const status = getEscrowPublicConfig();
        return res.status(200).json({
            success: true,
            data: status
        });
    } catch (error) {
        console.error('Admin escrow status error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const decryptUserPasswordAdmin = async (req, res) => {
    return res.status(501).json({ success: false, message: 'Server-side decryption is disabled in Zero-Knowledge architecture' });
};

const updateUserPasswordDecryptedAdmin = async (req, res) => {
    return res.status(501).json({ success: false, message: 'Server-side encryption is disabled in Zero-Knowledge architecture' });
};

const uploadUserPasswordAttachmentBase64Admin = async (req, res) => {
    try {
        const { userId: targetUserId, passwordId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const { filename, mimetype, dataBase64 } = req.body || {};
        if (!dataBase64 || typeof dataBase64 !== 'string') {
            return res.status(400).json({ success: false, message: 'dataBase64 is required' });
        }

        const password = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        });
        if (!password) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }

        const fileBuffer = parseBase64Payload(dataBase64);

        const safeFilename = filename || 'attachment.bin';
        const safeMimetype = mimetype || 'application/octet-stream';
        const size = fileBuffer.length;

        if (size > MAX_ATTACHMENT_FILE_BYTES) {
            return res.status(400).json({ success: false, message: 'Attachment exceeds maximum file size' });
        }

        ensureUploadsDir();

        // ZERO-KNOWLEDGE: The base64 payload is already encrypted.

        const storageName = crypto.randomBytes(16).toString('hex');
        const storagePath = path.join(UPLOADS_DIR, storageName);
        fs.writeFileSync(storagePath, fileBuffer);

        const attachmentId = new mongoose.Types.ObjectId();
        password.attachments.push({
            _id: attachmentId,
            filename: safeFilename,
            path: storagePath,
            mimetype: safeMimetype,
            size: size,
            uploadedAt: new Date()
        });
        password.version = Number(password.version || 0) + 1;
        await password.save();
        await password.populate('tags');
        await password.populate('folder');

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: password._id.toString(),
            action: 'admin_password_attachment_upload',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: password.title,
                attachmentId: attachmentId.toString(),
                filename: safeFilename,
                size: size
            }
        });

        const ownerUserId = String(password.userId);

        // Emit to owner
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'passwordUpdated', sanitizePasswordProjection(password, ownerUserId));

        // Emit to target user (if different from owner)
        if (ownerUserId !== String(targetUserId)) {
            await emitSocketEvent(String(targetUserId), 'passwordUpdated', sanitizePasswordProjection(password, String(targetUserId)));
        }

        // Emit to each active shared recipient
        const activePasswordRecipients = getActiveRecipientUserIdsFromShares(password.shares);
        for (const recipientId of activePasswordRecipients) {
            if (recipientId !== ownerUserId && recipientId !== String(actorUserId) && recipientId !== String(targetUserId)) {
                await emitSocketEvent(recipientId, 'passwordUpdated', sanitizePasswordProjection(password, recipientId));
            }
        }

        return res.status(200).json({ success: true, data: sanitizePasswordProjection(password, ownerUserId), attachmentId });
    } catch (error) {
        console.error('Admin upload attachment base64 error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getUserPasswordAttachmentAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, passwordId, attachmentId } = req.params;
        const { inline } = req.query;

        const password = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        });
        if (!password) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }

        const attachment = Array.isArray(password.attachments)
            ? password.attachments.find((a) => String(a._id) === String(attachmentId))
            : null;
        if (!attachment) {
            return res.status(404).json({ success: false, message: 'Attachment not found' });
        }

        const resolvedAttachmentPath = resolveStoredAttachmentPath(attachment.path);
        if (!resolvedAttachmentPath) {
            return res.status(404).json({ success: false, message: 'File not found on server' });
        }

        const fileBuffer = fs.readFileSync(resolvedAttachmentPath);

        const disposition = inline === 'true' ? 'inline' : 'attachment';
        const contentType = String(attachment?.mimetype || 'application/octet-stream').trim() || 'application/octet-stream';
        res.setHeader('Content-Disposition', buildSafeContentDisposition(disposition, attachment.filename));
        res.setHeader('Content-Type', contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Length', String(fileBuffer.length));
        return res.send(fileBuffer);
    } catch (error) {
        console.error('Admin get attachment error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const deleteUserPasswordAttachmentAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, passwordId, attachmentId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const password = await Password.findOne({
            _id: passwordId,
            isDeleted: false,
            $or: [
                { userId: String(targetUserId) },
                buildActiveShareAccessCondition(String(targetUserId))
            ]
        });
        if (!password) {
            return res.status(404).json({ success: false, message: 'Password not found for target user' });
        }

        const attachment = Array.isArray(password.attachments)
            ? password.attachments.find((a) => String(a._id) === String(attachmentId))
            : null;
        if (!attachment) {
            return res.status(404).json({ success: false, message: 'Attachment not found' });
        }

        const resolvedAttachmentPath = resolveStoredAttachmentPath(attachment.path);
        if (resolvedAttachmentPath) {
            try {
                fs.unlinkSync(resolvedAttachmentPath);
            } catch (unlinkError) {
                console.error('Admin attachment unlink error:', unlinkError);
            }
        }

        password.attachments = (password.attachments || []).filter((a) => String(a._id) !== String(attachmentId));
        password.version = Number(password.version || 0) + 1;
        await password.save();
        await password.populate('tags');
        await password.populate('folder');

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'password',
            entityId: password._id.toString(),
            action: 'admin_password_attachment_delete',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: password.title,
                attachmentId: String(attachmentId),
                filename: attachment.filename
            }
        });

        const ownerUserId = String(password.userId);

        // Emit to owner
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'passwordUpdated', sanitizePasswordProjection(password, ownerUserId));

        // Emit to target user (if different from owner)
        if (ownerUserId !== String(targetUserId)) {
            await emitSocketEvent(String(targetUserId), 'passwordUpdated', sanitizePasswordProjection(password, String(targetUserId)));
        }

        // Emit to each active shared recipient
        const activePasswordRecipients = getActiveRecipientUserIdsFromShares(password.shares);
        for (const recipientId of activePasswordRecipients) {
            if (recipientId !== ownerUserId && recipientId !== String(actorUserId) && recipientId !== String(targetUserId)) {
                await emitSocketEvent(recipientId, 'passwordUpdated', sanitizePasswordProjection(password, recipientId));
            }
        }

        return res.status(200).json({ success: true, data: sanitizePasswordProjection(password, ownerUserId) });
    } catch (error) {
        console.error('Admin delete attachment error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const listUserFoldersAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const folders = await Folder.find({ userId: String(targetUserId) }).sort({ title: 1 });

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({ success: true, data: folders });
    } catch (error) {
        console.error('Admin list folders error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getUserFolderAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, folderId } = req.params;
        const folder = await Folder.findOne({ _id: folderId, userId: String(targetUserId) });

        if (!folder) {
            return res.status(404).json({ success: false, message: 'Folder not found for target user' });
        }

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({ success: true, data: folder });
    } catch (error) {
        console.error('Admin get folder error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const createUserFolderAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'create folders in admin user vault')) {
            return;
        }

        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const { title, parentId} = req.body;

        if (!title || typeof title !== 'string' || !title.trim()) {
            return res.status(400).json({ success: false, message: 'title is required' });
        }


        let normalizedParentId = null;
        let inheritedShares = [];
        if (parentId) {
            if (!mongoose.Types.ObjectId.isValid(parentId)) {
                return res.status(400).json({ success: false, message: 'Invalid parentId' });
            }

            const parentFolder = await Folder.findOne({
                _id: parentId,
                userId: String(targetUserId),
                isDeleted: false
            }).select('shares');
            if (!parentFolder) {
                return res.status(404).json({ success: false, message: 'Parent folder not found for target user' });
            }
            normalizedParentId = parentFolder._id;

            const nowMs = Date.now();
            const now = new Date();
            inheritedShares = Array.isArray(parentFolder.shares)
                ? parentFolder.shares
                    .filter((share) => isShareActive(share, nowMs) && String(share?.userId || '') !== String(targetUserId))
                    .map((share) => ({
                        userId: String(share.userId),
                        encryptedFolderKey: String(share.encryptedFolderKey || '').trim().toLowerCase(),
                        role: String(share.role || 'viewer').trim().toLowerCase() === 'editor' ? 'editor' : 'viewer',
                        sharedBy: String(share.sharedBy || targetUserId),
                        sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                        message: String(share.message || '').trim(),
                        validityExpiresAt: share.validityExpiresAt || null,
                        sharedAt: now,
                        revokedAt: null
                    }))
                : [];
        }

        const folder = new Folder({
            userId: String(targetUserId),
            title: title.trim(),
            parentId: normalizedParentId,
            shares: inheritedShares,
            version: 1
        });
        await folder.save();

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'folder',
            entityId: folder._id.toString(),
            action: 'admin_folder_create',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: folder.title,
                parentId: folder.parentId
            }
        });

        const ownerUserId = String(folder.userId);
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'folderCreated', sanitizeFolderProjection(folder, ownerUserId));

        await emitShareAwareUpdate({
            beforeShares: [],
            afterShares: folder.shares,
            ownerUserId,
            actorUserId,
            targetUserId,
            updateEventName: 'folderCreated',
            revokedEventName: 'folderDeleted',
            buildUpdatePayload: (recipientId) => sanitizeFolderProjection(folder, recipientId),
            buildRevokedPayload: () => String(folder._id)
        });

        return res.status(201).json({ success: true, data: folder });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ success: false, message: 'Folder with this name already exists in this location' });
        }
        console.error('Admin create folder error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const updateUserFolderAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'update folders in admin user vault')) {
            return;
        }

        const { userId: targetUserId, folderId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const { title, parentId} = req.body;

        const folder = await Folder.findOne({ _id: folderId, userId: String(targetUserId) });
        if (!folder) {
            return res.status(404).json({ success: false, message: 'Folder not found for target user' });
        }

        const previousShares = Array.isArray(folder.shares) ? [...folder.shares] : [];

        if (title !== undefined) {
            if (typeof title !== 'string' || !title.trim()) {
                return res.status(400).json({ success: false, message: 'title must be a non-empty string' });
            }
            folder.title = title.trim();
        }

        if (parentId !== undefined) {
            if (parentId === null || parentId === '') {
                folder.parentId = null;
            } else {
                if (!mongoose.Types.ObjectId.isValid(parentId)) {
                    return res.status(400).json({ success: false, message: 'Invalid parentId' });
                }
                if (String(folder._id) === String(parentId)) {
                    return res.status(400).json({ success: false, message: 'Folder cannot be its own parent' });
                }
                const parentFolder = await Folder.findOne({ _id: parentId, userId: String(targetUserId) });
                if (!parentFolder) {
                    return res.status(404).json({ success: false, message: 'Parent folder not found for target user' });
                }
                folder.parentId = parentFolder._id;
            }
        }

        folder.version += 1;
        await folder.save();

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'folder',
            entityId: folder._id.toString(),
            action: 'admin_folder_update',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: folder.title,
                parentId: folder.parentId
            }
        });

        const ownerUserId = String(folder.userId);

        // Emit to owner with full share data
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'folderUpdated', sanitizeFolderProjection(folder, ownerUserId));

        // Emit to target user (if different from owner) with their personalized view
        if (ownerUserId !== String(targetUserId)) {
            await emitSocketEvent(String(targetUserId), 'folderUpdated', sanitizeFolderProjection(folder, String(targetUserId)));
        }

        await emitShareAwareUpdate({
            beforeShares: previousShares,
            afterShares: folder.shares,
            ownerUserId,
            actorUserId,
            targetUserId,
            updateEventName: 'folderUpdated',
            revokedEventName: 'folderDeleted',
            buildUpdatePayload: (recipientId) => sanitizeFolderProjection(folder, recipientId),
            buildRevokedPayload: () => String(folder._id)
        });

        return res.status(200).json({ success: true, data: sanitizeFolderProjection(folder, ownerUserId) });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ success: false, message: 'Folder with this name already exists in this location' });
        }
        console.error('Admin update folder error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const deleteUserFolderAdmin = async (req, res) => {
    try {
        if (!ensureAdminEscrowVerification(req, res, 'delete folders in admin user vault')) {
            return;
        }

        const { userId: targetUserId, folderId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const deleteContents = req.query.deleteContents === 'true' || req.query.deleteContents === true;

        const folder = await Folder.findOne({ _id: folderId, userId: String(targetUserId) });
        if (!folder) {
            return res.status(404).json({ success: false, message: 'Folder not found for target user' });
        }
        const parentId = folder.parentId || null;

        // Helper: recursively get all subfolder IDs
        async function getAllSubfolderIds(folderId) {
            const subfolders = await Folder.find({ userId: String(targetUserId), parentId: folderId });
            let ids = subfolders.map(f => f._id);
            for (const sub of subfolders) {
                const subIds = await getAllSubfolderIds(sub._id);
                ids = ids.concat(subIds);
            }
            return ids;
        }

        if (deleteContents) {
            // Get all subfolder IDs recursively
            const subfolderIds = await getAllSubfolderIds(folder._id);
            const allFolderIds = [folder._id, ...subfolderIds];

            const foldersToDelete = await Folder.find({ _id: { $in: allFolderIds }, userId: String(targetUserId) }).select('_id shares');

            // Move all passwords in these folders to trash
            const passwordsToTrash = await Password.find({ userId: String(targetUserId), folder: { $in: allFolderIds } }).select('_id shares');
            if (passwordsToTrash.length > 0) {
                const passwordIds = passwordsToTrash.map(p => p._id);
                await Password.updateMany(
                    { _id: { $in: passwordIds } },
                    { isDeleted: true, deletedAt: new Date() }
                );

                for (const deletedPassword of passwordsToTrash) {
                    await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'passwordDeleted', deletedPassword._id.toString());
                    
                    const activePasswordRecipients = getActiveRecipientUserIdsFromShares(deletedPassword.shares);
                    for (const recipientId of activePasswordRecipients) {
                        if (recipientId !== String(targetUserId) && recipientId !== String(actorUserId)) {
                            await emitSocketEvent(recipientId, 'passwordDeleted', deletedPassword._id.toString());
                        }
                    }
                }
            }

            // Delete all subfolders (and the folder itself)
            await Folder.deleteMany({ userId: String(targetUserId), _id: { $in: allFolderIds } });

            await logAuditEvent({
                userId: String(targetUserId),
                actorEmail,
                entityType: 'folder',
                entityId: folder._id.toString(),
                action: 'admin_folder_delete_with_contents',
                ip: req.ip,
                metadata: {
                    actorUserId,
                    title: folder.title,
                    deletedAllContents: true
                }
            });

            // Emit folderDeleted for each deleted folder to target user and admin
            for (const deletedFolder of foldersToDelete) {
                const ownerUserId = String(deletedFolder.userId);
                await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'folderDeleted', deletedFolder._id.toString());

                // Emit to target user (if different from owner)
                if (ownerUserId !== String(targetUserId)) {
                    await emitSocketEvent(String(targetUserId), 'folderDeleted', deletedFolder._id.toString());
                }

                // Emit to each active shared recipient
                const activeFolderRecipients = getActiveRecipientUserIdsFromShares(deletedFolder.shares);
                for (const recipientId of activeFolderRecipients) {
                    if (recipientId !== ownerUserId && recipientId !== String(actorUserId) && recipientId !== String(targetUserId)) {
                        await emitSocketEvent(recipientId, 'folderDeleted', deletedFolder._id.toString());
                    }
                }
            }
            return res.status(200).json({ success: true, message: 'Folder and all contents deleted successfully' });
        } else {
            // Default: move subfolders and passwords to parent, then delete folder
            await Folder.updateMany({ userId: String(targetUserId), parentId: folder._id }, { parentId });
            await Password.updateMany({ userId: String(targetUserId), folder: folder._id }, { folder: parentId, $inc: { version: 1 } });
            await Folder.deleteOne({ _id: folder._id, userId: String(targetUserId) });

            await logAuditEvent({
                userId: String(targetUserId),
                actorEmail,
                entityType: 'folder',
                entityId: folder._id.toString(),
                action: 'admin_folder_delete',
                ip: req.ip,
                metadata: {
                    actorUserId,
                    title: folder.title,
                    movedToParentId: parentId
                }
            });

            const ownerUserId = String(folder.userId);

            // Emit to owner
            await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'folderDeleted', folder._id.toString());

            // Emit to target user (if different from owner)
            if (ownerUserId !== String(targetUserId)) {
                await emitSocketEvent(String(targetUserId), 'folderDeleted', folder._id.toString());
            }

            // Emit to each active shared recipient
            const activeFolderRecipients = getActiveRecipientUserIdsFromShares(folder.shares);
            for (const recipientId of activeFolderRecipients) {
                if (recipientId !== ownerUserId && recipientId !== String(actorUserId) && recipientId !== String(targetUserId)) {
                    await emitSocketEvent(recipientId, 'folderDeleted', folder._id.toString());
                }
            }

            return res.status(200).json({ success: true, message: 'Folder deleted successfully' });
        }
    } catch (error) {
        console.error('Admin delete folder error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const listUserTagsAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;

        if (!mongoose.Types.ObjectId.isValid(String(targetUserId))) {
            return res.status(400).json({ success: false, message: 'Invalid target user id' });
        }

        const targetUserExists = await User.exists({ _id: targetUserId });
        if (!targetUserExists) {
            return res.status(404).json({ success: false, message: 'Target user not found' });
        }

        const tags = await Tag.find({ userId: targetUserId, isDeleted: { $ne: true } }).sort({ title: 1 }).lean();
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({ success: true, data: tags });
    } catch (error) {
        console.error('Admin list tags error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getUserTagAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, tagId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(String(targetUserId))) {
            return res.status(400).json({ success: false, message: 'Invalid target user id' });
        }

        if (!mongoose.Types.ObjectId.isValid(String(tagId))) {
            return res.status(400).json({ success: false, message: 'Invalid tag id' });
        }

        const tag = await Tag.findOne({
            _id: tagId,
            userId: targetUserId,
            isDeleted: { $ne: true }
        });

        if (!tag) {
            return res.status(404).json({ success: false, message: 'Tag not found for target user' });
        }

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({ success: true, data: tag });
    } catch (error) {
        console.error('Admin get tag error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const createUserTagAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const title = String(req.body?.title || '').trim();

        if (!title) {
            return res.status(400).json({ success: false, message: 'Title is required' });
        }

        const tag = new Tag({ userId: String(targetUserId), title, version: 1, isDeleted: false });
        await tag.save();

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'tag',
            entityId: tag._id.toString(),
            action: 'admin_tag_create',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: tag.title
            }
        });

        await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'tagCreated', tag);
        return res.status(201).json({ success: true, data: tag });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({ success: false, message: 'Tag with this name already exists' });
        }
        console.error('Admin create tag error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const updateUserTagAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, tagId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const title = String(req.body?.title || '').trim();

        if (!title) {
            return res.status(400).json({ success: false, message: 'Title cannot be empty' });
        }

        const tag = await Tag.findOneAndUpdate(
            { _id: tagId, userId: String(targetUserId), isDeleted: { $ne: true } },
            { $set: { title }, $inc: { version: 1 } },
            { new: true }
        );

        if (!tag) {
            return res.status(404).json({ success: false, message: 'Tag not found for target user' });
        }

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'tag',
            entityId: tag._id.toString(),
            action: 'admin_tag_update',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: tag.title
            }
        });

        const ownerUserId = String(tag.userId);

        // Emit to owner
        await emitSocketEventForAdminAction(ownerUserId, actorUserId, 'tagUpdated', tag);

        // Emit to target user (if different from owner)
        if (ownerUserId !== String(targetUserId)) {
            await emitSocketEvent(String(targetUserId), 'tagUpdated', tag);
        }

        return res.status(200).json({ success: true, data: tag });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({ success: false, message: 'Tag with this name already exists' });
        }
        console.error('Admin update tag error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const deleteUserTagAdmin = async (req, res) => {
    try {
        const { userId: targetUserId, tagId } = req.params;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const tag = await Tag.findOneAndDelete({ _id: tagId, userId: String(targetUserId), isDeleted: { $ne: true } });
        if (!tag) {
            return res.status(404).json({ success: false, message: 'Tag not found for target user' });
        }

        await Password.updateMany(
            { userId: String(targetUserId), tags: tag._id },
            { $pull: { tags: tag._id }, $inc: { version: 1 } }
        );

        await logAuditEvent({
            userId: String(targetUserId),
            actorEmail,
            entityType: 'tag',
            entityId: tag._id.toString(),
            action: 'admin_tag_delete',
            ip: req.ip,
            metadata: {
                actorUserId,
                title: tag.title
            }
        });

        await emitSocketEventForAdminAction(String(targetUserId), actorUserId, 'tagDeleted', tagId);
        return res.status(200).json({ success: true, message: 'Tag deleted successfully' });
    } catch (error) {
        console.error('Admin delete tag error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getUserInfoAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const user = await User.findById(targetUserId).select([
            '_id',
            'email',
            'firstname',
            'lastname',
            'role',
            'gender',
            'mobile',
            'imageUrl',
            'inactivityTimeout',
            'isEmailVerified',
            'isActive',
            'isDeleted',
            'deletedAt',
            'deletedBy',
            'lastLogin',
            'createdAt',
            'updatedAt',
            'publicKey',
            '+masterPasswordHash',
            'masterPasswordSalt'
        ].join(' ')).lean();

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const masterPasswordHash = user.masterPasswordHash;
        const masterPasswordSalt = user.masterPasswordSalt;

        const masterPasswordState = masterPasswordHash === 'PENDING_SETUP'
            ? 'pending_setup'
            : (masterPasswordHash && masterPasswordSalt ? 'configured' : 'unknown');

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: {
                _id: user._id,
                email: user.email,
                firstname: user.firstname,
                lastname: user.lastname,
                role: user.role,
                gender: user.gender,
                mobile: user.mobile,
                imageUrl: user.imageUrl,
                inactivityTimeout: user.inactivityTimeout,
                isEmailVerified: user.isEmailVerified,
                isActive: user.isActive,
                isDeleted: user.isDeleted,
                deletedAt: user.deletedAt,
                deletedBy: user.deletedBy,
                lastLogin: user.lastLogin,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
                publicKey: user.publicKey || null,
                masterPasswordState
            }
        });
    } catch (error) {
        console.error('Admin get user info error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const listUsersAdmin = async (req, res) => {
    try {
        const {
            page = 1,
            limit = 25,
            search,
            role,
            isActive,
            isDeleted
        } = req.query;

        const parsedLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
        const parsedPage = Math.max(Number(page) || 1, 1);
        const skip = (parsedPage - 1) * parsedLimit;

        const query = {};

        if (search && String(search).trim()) {
            const searchRegex = new RegExp(String(search).trim(), 'i');
            query.$or = [
                { email: searchRegex },
                { firstname: searchRegex },
                { lastname: searchRegex }
            ];
        }

        if (role && ['user', 'admin'].includes(role)) {
            query.role = role;
        }

        if (isActive !== undefined) {
            query.isActive = String(isActive) === 'true';
        }

        if (isDeleted !== undefined) {
            query.isDeleted = String(isDeleted) === 'true';
        }

        const [items, total] = await Promise.all([
            User.find(query)
                .select(sanitizeUserProjection)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(parsedLimit)
                .lean(),
            User.countDocuments(query)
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
        console.error('Admin list users error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const updateUserStatusAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;
        const { isActive } = req.body;

        if (typeof isActive !== 'boolean') {
            return res.status(400).json({ success: false, message: 'isActive must be a boolean' });
        }

        const targetUser = await User.findById(targetUserId);
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (targetUser.isDeleted) {
            return res.status(409).json({ success: false, message: 'Cannot update status for deleted user' });
        }

        const isTargetAdmin = targetUser.role === 'admin';
        if (!isActive && isTargetAdmin) {
            const activeAdminCount = await countActiveAdmins();
            if (activeAdminCount <= 1) {
                return res.status(409).json({
                    success: false,
                    message: 'Cannot deactivate the last active admin'
                });
            }
        }

        if (actorUserId === targetUserId && !isActive) {
            return res.status(409).json({
                success: false,
                message: 'You cannot deactivate your own account'
            });
        }

        targetUser.isActive = isActive;
        if (!isActive) {
            targetUser.refreshToken = null;
            targetUser.sessionVersion = Number(targetUser.sessionVersion || 0) + 1;
        }
        await targetUser.save();
        if (!isActive) {
            await revokeUserSocketSessions(targetUser._id, 'admin_account_deactivated');
        }

        await logAuditEvent({
            userId: targetUser._id.toString(),
            actorEmail,
            entityType: 'user',
            entityId: targetUser._id.toString(),
            action: isActive ? 'admin_user_activated' : 'admin_user_deactivated',
            ip: req.ip,
            metadata: {
                actorUserId,
                targetEmail: targetUser.email,
                role: targetUser.role
            }
        });

        const sanitized = await User.findById(targetUserId).select(sanitizeUserProjection);

        return res.status(200).json({
            success: true,
            message: `User ${isActive ? 'activated' : 'deactivated'} successfully`,
            data: sanitized
        });
    } catch (error) {
        console.error('Admin update user status error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const resetMasterPasswordStateAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const user = await User.findById(targetUserId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (user.isDeleted) {
            return res.status(409).json({ success: false, message: 'Cannot reset deleted user' });
        }

        user.masterPasswordHash = 'PENDING_SETUP';
        user.masterPasswordSalt = null;
        // Reset wrapped key material so user generates a fresh keypair on next unlock.
        user.publicKey = null;
        user.encryptedPrivateKey = null;
        user.encryptedOrganizationPrivateKey = null;
        await user.save();

        const recoveryTimestamp = new Date();
        const passwordRecoveryUpdate = await Password.updateMany(
            { userId: String(targetUserId), isDeleted: false },
            {
                $set: {
                    syncRequired: true,
                    syncFromEscrowAt: recoveryTimestamp
                },
                $inc: { version: 1 }
            }
        );

        const revokedShareSummary = await revokeAllShareAccessForResetUser(targetUserId);

        await emitSocketEvent(String(targetUserId), 'vaultSecurityEvent', {
            type: 'masterPasswordResetByAdmin',
            message: 'Vault was reset by admin. Verify again to continue.',
            ts: Date.now()
        });

        await logAuditEvent({
            userId: user._id.toString(),
            actorEmail,
            entityType: 'user',
            entityId: user._id.toString(),
            action: 'admin_master_password_reset_state',
            ip: req.ip,
            metadata: {
                actorUserId,
                targetEmail: user.email,
                revokedSharesAt: revokedShareSummary.revokedAt,
                ownerPasswordsUpdated: revokedShareSummary.ownerPasswordsUpdated,
                recipientPasswordsUpdated: revokedShareSummary.recipientPasswordsUpdated,
            }
        });

        return res.status(200).json({
            success: true,
            message: 'Master password state reset successfully',
            data: {
                userId: user._id,
                email: user.email,
                masterPasswordPending: true,
                recoveryQueuedEntries: Number(passwordRecoveryUpdate?.modifiedCount || 0),
                revokedShareAccess: revokedShareSummary
            }
        });
    } catch (error) {
        console.error('Admin reset master password state error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const recoverUserPasswordKeysAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const user = await User.findById(targetUserId).select('_id email isDeleted publicKey');
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (user.isDeleted) {
            return res.status(409).json({ success: false, message: 'Cannot recover deleted user' });
        }

        const userPublicKeyBase64 = String(user.publicKey || '').trim();
        if (!userPublicKeyBase64) {
            return res.status(409).json({ success: false, message: 'User public key is missing. User must unlock vault first.' });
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
            userId: String(targetUserId),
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
                        filter: { _id: entry._id, userId: String(targetUserId), isDeleted: false, syncRequired: true },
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

        await emitSocketEvent(String(targetUserId), 'vaultSecurityEvent', {
            type: 'vaultRecoveryCompleted',
            message: 'Vault key recovery completed. Refreshing vault entries.',
            ts: Date.now()
        });

        await logAuditEvent({
            userId: user._id.toString(),
            actorEmail,
            entityType: 'user',
            entityId: user._id.toString(),
            action: 'admin_vault_key_recovery',
            ip: req.ip,
            metadata: {
                actorUserId,
                targetEmail: user.email,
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
        console.error('Admin recover user password keys error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const softDeleteUserAdmin = async (req, res) => {
    try {
        const targetUserId = req.params.userId;
        const actorUserId = req.userId;
        const actorEmail = req.userEmail;

        const user = await User.findById(targetUserId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (user.isDeleted) {
            return res.status(409).json({ success: false, message: 'User already deleted' });
        }

        if (actorUserId === targetUserId) {
            return res.status(409).json({
                success: false,
                message: 'You cannot delete your own account'
            });
        }

        if (user.role === 'admin') {
            const activeAdminCount = await countActiveAdmins();
            if (activeAdminCount <= 1) {
                return res.status(409).json({
                    success: false,
                    message: 'Cannot delete the last active admin'
                });
            }
        }

        user.isDeleted = true;
        user.isActive = false;
        user.deletedAt = new Date();
        user.deletedBy = actorUserId;
        user.refreshToken = null;
        user.sessionVersion = Number(user.sessionVersion || 0) + 1;
        await user.save();
        await revokeUserSocketSessions(user._id, 'admin_account_deleted');

        await logAuditEvent({
            userId: user._id.toString(),
            actorEmail,
            entityType: 'user',
            entityId: user._id.toString(),
            action: 'admin_user_soft_deleted',
            ip: req.ip,
            metadata: {
                actorUserId,
                targetEmail: user.email,
                role: user.role
            }
        });

        return res.status(200).json({
            success: true,
            message: 'User soft-deleted successfully'
        });
    } catch (error) {
        console.error('Admin soft delete user error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getGlobalAuditLogsAdmin = async (req, res) => {
    try {
        const {
            userId,
            actorEmail,
            entityType,
            action,
            page = 1,
            limit = 50,
            startDate,
            endDate
        } = req.query;

        const parsedLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
        const parsedPage = Math.max(Number(page) || 1, 1);
        const skip = (parsedPage - 1) * parsedLimit;

        const query = buildAdminAuditQuery({ userId, actorEmail, entityType, action, startDate, endDate });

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
        console.error('Admin global audit logs error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const exportGlobalAuditLogsAdmin = async (req, res) => {
    try {
        const { userId, actorEmail, entityType, action, startDate, endDate } = req.query;
        const query = buildAdminAuditQuery({ userId, actorEmail, entityType, action, startDate, endDate });

        const items = await AuditLog.find(query)
            .sort({ occurredAt: -1 })
            .lean();

        const rows = items.map((item) => ({
            userId: item.userId || '',
            actorEmail: item.actorEmail || '',
            entityType: item.entityType || '',
            entityId: item.entityId || '',
            action: item.action || '',
            ip: item.ip || '',
            occurredAt: item.occurredAt ? new Date(item.occurredAt).toISOString() : '',
            metadata: item.metadata ? JSON.stringify(item.metadata) : ''
        }));

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('AuditLogs');
        const columns = [
            { header: 'userId', key: 'userId' },
            { header: 'actorEmail', key: 'actorEmail' },
            { header: 'entityType', key: 'entityType' },
            { header: 'entityId', key: 'entityId' },
            { header: 'action', key: 'action' },
            { header: 'ip', key: 'ip' },
            { header: 'occurredAt', key: 'occurredAt' },
            { header: 'metadata', key: 'metadata' }
        ];

        worksheet.columns = columns;
        worksheet.addRows(rows);

        const buffer = await workbook.xlsx.writeBuffer();
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `global-audit-logs-${timestamp}.xlsx`;

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.status(200).send(buffer);
    } catch (error) {
        console.error('Admin export audit logs error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

const getAnalyticsAdmin = async (req, res) => {
    try {
        const now = new Date();
        const last7Days = new Date(now);
        last7Days.setDate(now.getDate() - 7);

        const [
            totalUsers,
            activeUsers,
            deletedUsers,
            adminUsers,
            recentLogins,
            auditEvents7d,
            dailyEvents,
            pendingHealPasswords
        ] = await Promise.all([
            User.countDocuments({}),
            User.countDocuments({ isActive: true, isDeleted: false }),
            User.countDocuments({ isDeleted: true }),
            User.countDocuments({ role: 'admin', isActive: true, isDeleted: false }),
            User.countDocuments({ lastLogin: { $gte: last7Days }, isDeleted: false }),
            AuditLog.countDocuments({ occurredAt: { $gte: last7Days } }),
            AuditLog.aggregate([
                { $match: { occurredAt: { $gte: last7Days } } },
                {
                    $group: {
                        _id: {
                            $dateToString: { format: '%Y-%m-%d', date: '$occurredAt' }
                        },
                        count: { $sum: 1 }
                    }
                },
                { $sort: { _id: 1 } }
            ]),
            Password.countDocuments({ 
                isDeleted: false, 
                $or: [
                    { encryptedKeyForEscrow: null },
                    { encryptedKeyForEscrow: { $exists: false } }
                ] 
            })
        ]);

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: {
                users: {
                    total: totalUsers,
                    active: activeUsers,
                    deleted: deletedUsers,
                    activeAdmins: adminUsers,
                    recentLogins7d: recentLogins
                },
                audit: {
                    events7d: auditEvents7d,
                    dailyEvents: dailyEvents.map((entry) => ({
                        date: entry._id,
                        count: entry.count
                    }))
                },
                passwords: {
                    pendingHeal: pendingHealPasswords
                }
            }
        });
    } catch (error) {
        console.error('Admin analytics error:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};
export {
    createUserAdmin,
    updateUserAdmin,
    listUserPasswordsAdmin,
    getUserPasswordAdmin,
    logUserPasswordViewAdmin,
    createUserPasswordAdmin,
    createUserPasswordDecryptedAdmin,
    updateUserPasswordAdmin,
    deleteUserPasswordAdmin,
    listUserTrashAdmin,
    shareUserPasswordAdmin,
    restoreUserPasswordAdmin,
    permanentDeleteUserPasswordAdmin,
    getEscrowStatusAdmin,
    decryptUserPasswordAdmin,
    updateUserPasswordDecryptedAdmin,
    uploadUserPasswordAttachmentBase64Admin,
    getUserPasswordAttachmentAdmin,
    deleteUserPasswordAttachmentAdmin,
    listUserFoldersAdmin,
    getUserFolderAdmin,
    createUserFolderAdmin,
    updateUserFolderAdmin,
    deleteUserFolderAdmin,
    listUserTagsAdmin,
    getUserTagAdmin,
    createUserTagAdmin,
    updateUserTagAdmin,
    deleteUserTagAdmin,
    getUserInfoAdmin,
    listUsersAdmin,
    updateUserStatusAdmin,
    resetMasterPasswordStateAdmin,
    recoverUserPasswordKeysAdmin,
    softDeleteUserAdmin,
    getGlobalAuditLogsAdmin,
    exportGlobalAuditLogsAdmin,
    getAnalyticsAdmin
};
