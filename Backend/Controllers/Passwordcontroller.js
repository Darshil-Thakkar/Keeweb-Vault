import Password from '../Models/Passwordmodel.js'
import Tag from '../Models/Tagmodel.js'
import Folder from '../Models/Foldermodel.js'
import User from '../Models/Usermodel.js'
import Team from '../Models/Teammodel.js'
import mongoose from 'mongoose'
import fs from 'fs'
import crypto from 'crypto'

import path from 'path'
import { fileURLToPath } from 'url'
import Jimp from 'jimp'
import QrCode from 'qrcode-reader'
import { logAuditEvent, recordIdProbeAttempt } from '../services/audit.js'
import { buildSafeContentDisposition, validateAttachmentInput } from '../services/uploadValidation.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const BACKEND_ROOT = path.resolve(__dirname, '..')
const UPLOADS_DIR = path.join(BACKEND_ROOT, 'uploads')

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const ESCROW_ENABLED = process.env.ESCROW_ENABLED === 'true'
const DEFAULT_ESCROW_KEY_ID = String(process.env.ADMIN_ESCROW_KEY_ID || 'default-v1')
const MAX_SHARE_VALIDITY_DAYS = 365
const MAX_ATTACHMENT_FILE_BYTES = Number(process.env.MAX_ATTACHMENT_FILE_BYTES || 1048576)

const escapeRegExp = (string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const parseBase64Payload = (value) => {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error('Attachment payload is required')
    }

    const trimmed = value.trim()
    const base64Part = trimmed.startsWith('data:')
        ? (trimmed.split(',')[1] || '')
        : trimmed

    if (!base64Part || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64Part)) {
        throw new Error('Invalid base64 attachment payload')
    }

    return Buffer.from(base64Part, 'base64')
}

const TOTP_BASE32_REGEX = /^[A-Z2-7]+=*$/

const normalizeTotpAlgorithm = (algorithm) => {
    const normalized = String(algorithm || 'SHA1').trim().toUpperCase()
    if (normalized === 'SHA1' || normalized === 'SHA-1') return 'SHA1'
    if (normalized === 'SHA256' || normalized === 'SHA-256') return 'SHA256'
    if (normalized === 'SHA512' || normalized === 'SHA-512') return 'SHA512'
    return 'SHA1'
}

const sanitizeBase32Secret = (secret) => String(secret || '').trim().replace(/\s+/g, '').toUpperCase()

const parseTotpFromString = (rawInput) => {
    const trimmed = String(rawInput || '').trim()
    if (!trimmed) {
        throw new Error('TOTP input is required')
    }

    if (trimmed.toLowerCase().startsWith('otpauth://')) {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== 'otpauth:' || parsed.hostname.toLowerCase() !== 'totp') {
            throw new Error('Only otpauth://totp URLs are supported')
        }

        const secret = sanitizeBase32Secret(parsed.searchParams.get('secret'))
        if (!secret || !TOTP_BASE32_REGEX.test(secret)) {
            throw new Error('Invalid or missing TOTP secret in otpauth URL')
        }

        const periodRaw = Number(parsed.searchParams.get('period') || 30)
        const digitsRaw = Number(parsed.searchParams.get('digits') || 6)

        return {
            sourceType: 'otpauth',
            secret,
            otpauthUrl: trimmed,
            period: Number.isFinite(periodRaw) && periodRaw > 0 ? periodRaw : 30,
            digits: Number.isFinite(digitsRaw) && digitsRaw > 0 ? digitsRaw : 6,
            algorithm: normalizeTotpAlgorithm(parsed.searchParams.get('algorithm')),
            issuer: parsed.searchParams.get('issuer') || '',
            label: decodeURIComponent((parsed.pathname || '').replace(/^\//, ''))
        }
    }

    const secret = sanitizeBase32Secret(trimmed)
    if (!TOTP_BASE32_REGEX.test(secret)) {
        throw new Error('TOTP input must be a base32 secret or otpauth URL')
    }

    return {
        sourceType: 'secret',
        secret,
        otpauthUrl: null,
        period: 30,
        digits: 6,
        algorithm: 'SHA1',
        issuer: '',
        label: ''
    }
}

const decodeQrFromImageBuffer = async (fileBuffer) => {
    const image = await Jimp.read(fileBuffer)
    const qr = new QrCode()

    return await new Promise((resolve, reject) => {
        qr.callback = (error, value) => {
            if (error) {
                reject(error)
                return
            }

            const decodedText = value?.result
            if (!decodedText) {
                reject(new Error('No QR content found in image'))
                return
            }

            resolve(decodedText)
        }

        try {
            qr.decode(image.bitmap)
        } catch (error) {
            reject(error)
        }
    })
}

const ensureUploadsDir = () => {
    if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true })
    }
}

const resolveStoredAttachmentPath = (storedPath) => {
    if (!storedPath || typeof storedPath !== 'string') {
        return null
    }

    if (path.isAbsolute(storedPath) && fs.existsSync(storedPath)) {
        return storedPath
    }

    const normalized = storedPath.replace(/\\/g, '/')
    const candidates = [
        path.resolve(BACKEND_ROOT, storedPath),
        path.resolve(process.cwd(), storedPath)
    ]

    if (normalized.startsWith('uploads/')) {
        candidates.push(path.join(UPLOADS_DIR, path.basename(normalized)))
    }

    return candidates.find((candidate) => fs.existsSync(candidate)) || null
}

const isShareActive = (share, now = Date.now()) => {
    if (!share) return false
    if (share.revokedAt) return false
    if (share.validityExpiresAt) {
        const expiresAt = new Date(share.validityExpiresAt).getTime()
        if (Number.isFinite(expiresAt) && expiresAt <= now) {
            return false
        }
    }
    return true
}

const getActiveShareForUser = (shares, currentUserId, now = Date.now()) => {
    if (!Array.isArray(shares)) return null
    return shares.find((share) => String(share?.userId) === String(currentUserId) && isShareActive(share, now)) || null
}

const hasAdminEscrowVerification = (req) => {
    const headerValue = String(req.headers?.['x-admin-escrow-verified'] || '').trim().toLowerCase()
    if (headerValue === 'true') return true
    if (req.body?.adminEscrowVerified === true || req.body?.escrowVerified === true) return true
    const queryValue = String(req.query?.adminEscrowVerified || '').trim().toLowerCase()
    return queryValue === 'true'
}

const ensureAdminMonitoringEscrowVerification = (req, res, isAdminMonitoring, actionLabel) => {
    if (!isAdminMonitoring) return true
    if (hasAdminEscrowVerification(req)) return true

    res.status(403).json({
        success: false,
        message: `Escrow verification is required to ${actionLabel}.`
    })
    return false
}

const parseShareValidity = (validityExpiresAt) => {
    if (validityExpiresAt === undefined || validityExpiresAt === null || validityExpiresAt === '') {
        return null
    }

    const parsed = new Date(validityExpiresAt)
    if (Number.isNaN(parsed.getTime())) {
        throw new Error('Invalid share validity expiry date')
    }

    const now = Date.now()
    if (parsed.getTime() <= now) {
        throw new Error('Share validity must be in the future')
    }

    const maxFuture = now + (MAX_SHARE_VALIDITY_DAYS * 24 * 60 * 60 * 1000)
    if (parsed.getTime() > maxFuture) {
        throw new Error(`Share validity cannot exceed ${MAX_SHARE_VALIDITY_DAYS} days`)
    }

    return parsed
}

const parseMemberEncryptedKeys = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('memberEncryptedKeys must be an object keyed by userId')
    }

    const normalizedEntries = []
    for (const [rawUserId, rawEncryptedKey] of Object.entries(value)) {
        const recipientUserId = String(rawUserId || '').trim()
        const encryptedKey = String(rawEncryptedKey || '').trim().toLowerCase()
        if (!recipientUserId) {
            throw new Error('memberEncryptedKeys contains an invalid userId key')
        }
        if (!/^[a-f0-9]+$/.test(encryptedKey) || encryptedKey.length < 128) {
            throw new Error(`Invalid encrypted key for user ${recipientUserId}`)
        }

        normalizedEntries.push({
            userId: recipientUserId,
            encryptedKey
        })
    }

    if (!normalizedEntries.length) {
        throw new Error('memberEncryptedKeys must include at least one recipient')
    }

    return normalizedEntries
}

const parseFolderMemberEncryptedKeys = (value) => {
    if (value === undefined || value === null) {
        return new Map()
    }

    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('folderMemberEncryptedKeys must be an object keyed by userId')
    }

    const normalizedMap = new Map()
    for (const [rawUserId, rawEncryptedKey] of Object.entries(value)) {
        const recipientUserId = String(rawUserId || '').trim()
        const encryptedKey = String(rawEncryptedKey || '').trim().toLowerCase()

        if (!recipientUserId) {
            throw new Error('folderMemberEncryptedKeys contains an invalid userId key')
        }

        if (!/^[a-f0-9]+$/.test(encryptedKey) || encryptedKey.length < 128) {
            throw new Error(`Invalid encrypted key for user ${recipientUserId}`)
        }

        normalizedMap.set(recipientUserId, encryptedKey)
    }

    return normalizedMap
}

const getActiveSharedRootFolderIdsForUser = async (userId) => {
    const now = new Date()
    const sharedRoots = await Folder.find({
        isDeleted: false,
        shares: {
            $elemMatch: {
                userId: String(userId),
                revokedAt: null,
                $or: [
                    { validityExpiresAt: null },
                    { validityExpiresAt: { $gt: now } }
                ]
            }
        }
    }).select('_id')

    return sharedRoots.map((folder) => String(folder._id))
}

const expandFolderIdsWithDescendants = async (rootFolderIds) => {
    const visited = new Set((rootFolderIds || []).map((id) => String(id)).filter(Boolean))
    let frontier = [...visited]

    while (frontier.length) {
        const children = await Folder.find({
            isDeleted: false,
            parentId: { $in: frontier }
        }).select('_id')

        const nextFrontier = []
        for (const child of children) {
            const childId = String(child._id)
            if (!visited.has(childId)) {
                visited.add(childId)
                nextFrontier.push(childId)
            }
        }

        frontier = nextFrontier
    }

    return [...visited]
}

const sanitizeShareEntriesForResponse = (shares, currentUserId, ownerUserId) => {
    if (!Array.isArray(shares) || !shares.length) return []

    const now = Date.now()
    const activeShares = shares.filter((share) => isShareActive(share, now))
    if (!activeShares.length) return []

    const isOwnerView = String(currentUserId) === String(ownerUserId)
    if (isOwnerView) {
        return activeShares.map((share) => ({
            userId: String(share.userId),
            encryptedKey: share.encryptedKey,
            sharedBy: share.sharedBy ? String(share.sharedBy) : null,
            sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
            message: share.message || '',
            validityExpiresAt: share.validityExpiresAt || null,
            sharedAt: share.sharedAt || null
        }))
    }

    const recipientShare = getActiveShareForUser(activeShares, currentUserId, now)
    if (!recipientShare) return []

    return [{
        userId: String(recipientShare.userId),
        encryptedKey: recipientShare.encryptedKey,
        sharedBy: recipientShare.sharedBy ? String(recipientShare.sharedBy) : null,
        sourceTeamId: recipientShare.sourceTeamId ? String(recipientShare.sourceTeamId) : null,
        message: recipientShare.message || '',
        validityExpiresAt: recipientShare.validityExpiresAt || null,
        sharedAt: recipientShare.sharedAt || null
    }]
}

const checkViewOnlyAccess = async (passwordId, currentUserId) => {
    const doc = await Password.findById(passwordId).select('userId shares')
    if (doc && doc.userId !== currentUserId && getActiveShareForUser(doc.shares, currentUserId)) {
        return true
    }
    return false
}

/**
 * ⭐ ZERO-KNOWLEDGE ARCHITECTURE
 * 
 * All encryption happens CLIENT-SIDE using AES-256-GCM
 * Master password never leaves browser
 * Server stores only encrypted blobs (encryptedData, iv, authTag)
 * Server NEVER decrypts - it's mathematically unable to
 * 
 * Data flow:
 * Client → Derives key from Master Password (PBKDF2)
 *        → Encrypts password data (AES-256-GCM)
 *        → Sends encrypted blob to server
 * Server → Stores encrypted blob as-is
 *       → Returns encrypted blob to client
 * Client → Derives key from Master Password again
 *        → Decrypts using same key
 */

// formatResponse prepares password data for API response
// All sensitive data is already encrypted client-side
const formatResponse = (p, currentUserId = null) => {
    const pObj = p.toObject()
    
    return {
        _id: pObj._id,
        userId: pObj.userId,
        title: pObj.title,
        icon: pObj.icon,
        color: pObj.color,
        encryptedData: pObj.encryptedData,  // Encrypted JSON blob
        iv: pObj.iv,                        // Initialization vector
        authTag: pObj.authTag,              // Authentication tag
        encryptedKeyForUser: pObj.encryptedKeyForUser,
        encryptedKeyForEscrow: pObj.encryptedKeyForEscrow,
        escrowKeyId: pObj.escrowKeyId || null,
        attachments: Array.isArray(pObj.attachments)
            ? pObj.attachments.map((a) => ({
                _id: a?._id,
                filename: a?.filename,
                mimetype: a?.mimetype,
                size: a?.size,
                uploadedAt: a?.uploadedAt
            }))
            : [],
        folder: pObj.folder,
        tags: pObj.tags,
        isFavorite: pObj.isFavorite,
        isDeleted: pObj.isDeleted,
        syncRequired: pObj.syncRequired === true,
        syncFromEscrowAt: pObj.syncFromEscrowAt || null,
        shares: sanitizeShareEntriesForResponse(pObj.shares, currentUserId, pObj.userId),
        createdAt: pObj.createdAt,
        updatedAt: pObj.updatedAt
    }
}

const emitSocketEvent = async (userId, eventName, payload) => {
    try {
        const { io } = await import('../app.js')
        io.to(userId).emit(eventName, payload)
        if (String(eventName || '').startsWith('password')) {
            let adminPayload = payload
            if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
                adminPayload = { ...payload, userId: String(userId) }
            } else if (eventName === 'passwordDeleted' || eventName === 'passwordPermanentlyDeleted') {
                adminPayload = { id: payload, userId: String(userId) }
            }
            io.to('admins').emit(eventName, adminPayload)
        }
    } catch (e) {
        // Socket server may be unavailable in some execution contexts.
    }
}

const buildPasswordShareNotificationPayload = ({
    passwordDoc,
    actorUserId,
    actorEmail,
    recipientUserId,
    sourceTeamId = null,
    sourceTeamName = '',
    message = '',
    validityExpiresAt = null
}) => {
    const nowIso = new Date().toISOString()
    const notificationId = typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

    return {
        id: notificationId,
        type: 'password_shared',
        createdAt: nowIso,
        recipientUserId: String(recipientUserId),
        actor: {
            userId: String(actorUserId),
            email: String(actorEmail || '').trim()
        },
        password: {
            id: String(passwordDoc?._id || ''),
            title: String(passwordDoc?.title || '').trim()
        },
        share: {
            source: sourceTeamId ? 'team' : 'direct',
            sourceTeamId: sourceTeamId ? String(sourceTeamId) : null,
            sourceTeamName: String(sourceTeamName || '').trim(),
            message: String(message || '').trim(),
            validityExpiresAt: validityExpiresAt
                ? new Date(validityExpiresAt).toISOString()
                : null
        }
    }
}

const runAsyncSideEffect = (label, task) => {
    setImmediate(async () => {
        try {
            await task()
        } catch (error) {
            console.error(`Async side-effect failed (${label}):`, error)
        }
    })
}

const emitToActiveShareRecipients = async (passwordDoc, eventName, buildPayload) => {
    const shares = Array.isArray(passwordDoc?.shares) ? passwordDoc.shares : []
    const now = Date.now()

    const recipientIds = shares
        .filter((share) => isShareActive(share, now))
        .map((share) => String(share.userId))

    if (!recipientIds.length) return

    await Promise.all(
        recipientIds.map(async (recipientUserId) => {
            const payload = typeof buildPayload === 'function'
                ? buildPayload(recipientUserId)
                : buildPayload
            await emitSocketEvent(recipientUserId, eventName, payload)
        })
    )
}

// Create a new password entry
// Expected from client: { title, encryptedData, iv, authTag, folder, tags, etc. }
// encryptedData contains encrypted JSON of: username, password, url, remarks, customFields, totpSecret
// All encryption happens CLIENT-SIDE using PBKDF2 + AES-256-GCM
export const createPassword = async (req, res) => {
    try {
        const { title, encryptedData, iv, authTag, encryptedKeyForUser, encryptedKeyForEscrow, escrowKeyId, icon, color, folder, tags, folderMemberEncryptedKeys } = req.body
        const userId = req.userId

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        // Validate required fields - detailed error messages for client debugging
        if (!title || typeof title !== 'string' || title.trim() === '') {
            return res.status(400).json({ 
                success: false, 
                field: 'title',
                message: 'Title is required and must be a non-empty string' 
            })
        }

        if (!encryptedData || typeof encryptedData !== 'string' || encryptedData.trim() === '') {
            return res.status(400).json({ 
                success: false, 
                field: 'encryptedData',
                message: 'Encrypted password data is required. Must be a non-empty hex string generated by client-side AES-256-GCM encryption.' 
            })
        }

        if (!iv || typeof iv !== 'string' || iv.trim() === '') {
            return res.status(400).json({ 
                success: false, 
                field: 'iv',
                message: 'Initialization vector (iv) is required. Must be a 24-character hex string (12 bytes).' 
            })
        }

        if (!authTag || typeof authTag !== 'string' || authTag.trim() === '') {
            return res.status(400).json({ 
                success: false, 
                field: 'authTag',
                message: 'Authentication tag (authTag) is required. Must be a 32-character hex string (16 bytes) for AES-256-GCM integrity verification.' 
            })
        }

        // Validate hex format for encrypted fields
        const hexRegex = /^[a-f0-9]*$/i
        if (!hexRegex.test(encryptedData)) {
            return res.status(400).json({ 
                success: false, 
                field: 'encryptedData',
                message: `Invalid encryptedData format. Must be lowercase hex string (0-9, a-f). Length: ${encryptedData.length}` 
            })
        }

        if (!hexRegex.test(iv)) {
            return res.status(400).json({ 
                success: false, 
                field: 'iv',
                message: `Invalid iv format. Must be lowercase hex string (0-9, a-f). Expected 24 chars (12 bytes), got ${iv.length}` 
            })
        }

        if (!hexRegex.test(authTag)) {
            return res.status(400).json({ 
                success: false, 
                field: 'authTag',
                message: `Invalid authTag format. Must be lowercase hex string (0-9, a-f). Expected 32 chars (16 bytes), got ${authTag.length}` 
            })
        }

        if (!encryptedKeyForUser || typeof encryptedKeyForUser !== 'string') {
            return res.status(400).json({ 
                success: false, 
                field: 'encryptedKeyForUser',
                message: 'encryptedKeyForUser is required' 
            })
        }
            if (encryptedKeyForEscrow !== undefined && encryptedKeyForEscrow !== null && typeof encryptedKeyForEscrow !== 'string') {
                return res.status(400).json({ 
                    success: false, 
                    field: 'encryptedKeyForEscrow',
                    message: 'encryptedKeyForEscrow must be a string or null' 
                })
            }
            if (encryptedKeyForUser !== undefined && typeof encryptedKeyForUser !== 'string') {
                return res.status(400).json({ 
                    success: false, 
                    field: 'encryptedKeyForUser',
                    message: 'encryptedKeyForUser must be a string' 
                })
            }

        if (encryptedKeyForEscrow !== undefined && encryptedKeyForEscrow !== null && typeof encryptedKeyForEscrow !== 'string') {
            return res.status(400).json({ 
                success: false, 
                field: 'encryptedKeyForEscrow',
                message: 'encryptedKeyForEscrow must be a string or null' 
            })
        }

        if (ESCROW_ENABLED && (!encryptedKeyForEscrow || typeof encryptedKeyForEscrow !== 'string' || !encryptedKeyForEscrow.trim())) {
            return res.status(400).json({
                success: false,
                field: 'encryptedKeyForEscrow',
                message: 'Escrow is enabled. encryptedKeyForEscrow is required.'
            })
        }

        // Check for duplicate title (case-insensitive)
        const existingPassword = await Password.findOne({ 
            userId, 
            title: { $regex: new RegExp(`^${escapeRegExp(title.trim())}$`, 'i') }
        })
        if (existingPassword) {
            return res.status(409).json({ success: false, message: 'Password with this name already exists (including trash)' })
        }

        // Process tags
        let processedTags = []
        if (tags && Array.isArray(tags)) {
            for (const tagItem of tags) {
                if (mongoose.Types.ObjectId.isValid(tagItem)) {
                    processedTags.push(tagItem)
                } else {
                    let tag = await Tag.findOne({ userId, title: tagItem })
                    if (!tag) {
                        tag = new Tag({ userId, title: tagItem })
                        await tag.save()
                    }
                    processedTags.push(tag._id)
                }
            }
        }


        // Process folder
        let folderId = null
        let activeFolderShares = []
        if (folder) {
            if (mongoose.Types.ObjectId.isValid(folder)) {
                folderId = folder
            } else {
                const folderDoc = await Folder.findOne({ userId, title: folder })
                if (folderDoc) folderId = folderDoc._id
            }

            if (folderId) {
                const folderDoc = await Folder.findOne({
                    _id: folderId,
                    userId: String(userId),
                    isDeleted: false
                }).select('shares')

                if (!folderDoc) {
                    return res.status(400).json({
                        success: false,
                        field: 'folder',
                        message: 'Selected folder is invalid or unavailable'
                    })
                }

                const now = Date.now()
                activeFolderShares = Array.isArray(folderDoc.shares)
                    ? folderDoc.shares.filter((share) => isShareActive(share, now) && String(share?.userId || '') !== String(userId))
                    : []
            }
        }

        let inheritedPasswordShares = []
        if (activeFolderShares.length > 0) {
            let encryptedKeysByRecipient
            try {
                encryptedKeysByRecipient = parseFolderMemberEncryptedKeys(folderMemberEncryptedKeys)
            } catch (validationError) {
                return res.status(400).json({ success: false, message: validationError.message })
            }

            const now = new Date()
            const missingRecipientIds = []
            inheritedPasswordShares = activeFolderShares
                .map((share) => {
                    const recipientUserId = String(share?.userId || '').trim()
                    const encryptedKey = encryptedKeysByRecipient.get(recipientUserId)

                    if (!encryptedKey) {
                        missingRecipientIds.push(recipientUserId)
                        return null
                    }

                    return {
                        userId: recipientUserId,
                        encryptedKey,
                        sharedBy: String(share?.sharedBy || userId),
                        sourceTeamId: share?.sourceTeamId ? String(share.sourceTeamId) : null,
                        message: String(share?.message || '').trim(),
                        validityExpiresAt: share?.validityExpiresAt || null,
                        sharedAt: now,
                        revokedAt: null
                    }
                })
                .filter(Boolean)

            if (missingRecipientIds.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Missing encrypted keys for one or more shared-folder recipients',
                    data: { missingRecipientIds }
                })
            }
        }


        // Escrow: Only store encryptedKeyForUser and encryptedKeyForEscrow (provided by client)
        const newPassword = new Password({
            userId,
            title,
            encryptedData,
            iv,
            authTag,
            encryptedKeyForUser,
            encryptedKeyForEscrow,
            escrowKeyId: encryptedKeyForEscrow ? String(escrowKeyId || DEFAULT_ESCROW_KEY_ID) : null,
            icon: typeof icon === 'string' && icon.trim() ? icon.trim() : undefined,
            color: typeof color === 'string' && color.trim() ? color.trim() : undefined,
            folder: folderId,
            tags: processedTags,
            shares: inheritedPasswordShares,
            version: 1
        });

        await newPassword.save();
        await newPassword.populate('tags');
        await newPassword.populate('folder');

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: newPassword._id,
            action: 'create',
            ip: req.ip,
            metadata: {
                title: newPassword.title,
                folderId: newPassword.folder?._id || null,
                tagCount: Array.isArray(newPassword.tags) ? newPassword.tags.length : 0
            }
        });

        const responseData = formatResponse(newPassword, userId);
        await emitSocketEvent(userId, 'passwordCreated', responseData);
        await emitToActiveShareRecipients(newPassword, 'passwordCreated', (recipientUserId) => formatResponse(newPassword, recipientUserId));
        res.status(201).json({ success: true, data: responseData });
    } catch (error) {
        console.error('Error creating password:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
}

// Get an attachment
export const getAttachment = async (req, res) => {
    try {
        const { id, attachmentId } = req.params;
        const { inline } = req.query;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        let passwordEntry = await Password.findOne({ _id: id, userId });
        if (!passwordEntry) {
            if (await checkViewOnlyAccess(id, userId)) {
                passwordEntry = await Password.findById(id); // Allow read access for shared entries
            } else {
                await recordIdProbeAttempt({
                    userId,
                    actorEmail: req.userEmail,
                    entityType: 'password',
                    entityId: id,
                    requestPath: req.originalUrl,
                    ip: req.ip
                })
                return res.status(404).json({ success: false, message: 'Password entry not found' });
            }
        }

        const attachment = passwordEntry.attachments ? passwordEntry.attachments.find(a => a._id.toString() === attachmentId) : null;

        if (!attachment) {
            return res.status(404).json({ success: false, message: 'Attachment not found' });
        }

        const resolvedAttachmentPath = resolveStoredAttachmentPath(attachment.path)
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
        res.send(fileBuffer);
    } catch (error) {
        console.error("Error getting attachment:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Delete an attachment
export const deleteAttachment = async (req, res) => {
    try {
        const { id, attachmentId } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const passwordEntry = await Password.findOne({ _id: id, userId });
        if (!passwordEntry) {
            if (await checkViewOnlyAccess(id, userId)) {
                return res.status(403).json({ success: false, message: 'View-only access: you cannot delete attachments on this shared password.' })
            }
            await recordIdProbeAttempt({
                userId,
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: id,
                requestPath: req.originalUrl,
                ip: req.ip
            })
            return res.status(404).json({ success: false, message: 'Password entry not found' });
        }

        const attachment = passwordEntry.attachments ? passwordEntry.attachments.find(a => a._id.toString() === attachmentId) : null;

        if (!attachment) {
            return res.status(404).json({ success: false, message: 'Attachment not found' });
        }

        try {
            const resolvedAttachmentPath = resolveStoredAttachmentPath(attachment.path)
            if (resolvedAttachmentPath) {
                fs.unlinkSync(resolvedAttachmentPath);
            }
        } catch (err) {
            console.error("Error deleting file from disk:", err);
        }

        const updatedPassword = await Password.findOneAndUpdate(
            { _id: id, userId },
            { $pull: { attachments: { _id: attachmentId } }, $inc: { version: 1 } },
            { new: true }
        ).populate('tags').populate('folder');

        const responseData = formatResponse(updatedPassword, userId);

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: updatedPassword._id,
            action: 'update',
            ip: req.ip,
            metadata: {
                title: updatedPassword.title,
                attachmentId: String(attachmentId),
                filename: attachment.filename
            }
        })

        await emitSocketEvent(userId, 'passwordUpdated', responseData)

        res.status(200).json({ success: true, data: responseData });
    } catch (error) {
        console.error("Error deleting attachment:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Get all non-deleted passwords for the logged-in user
export const getPasswords = async (req, res) => {
    try {
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        console.log("getPasswords Controller reached. userId:", userId);
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const sharedRootIds = await getActiveSharedRootFolderIdsForUser(userId)
        const sharedFolderIds = await expandFolderIdsWithDescendants(sharedRootIds)

        const now = new Date();
        const queryConditions = [
            { userId },
            ...(sharedFolderIds.length ? [{ folder: { $in: sharedFolderIds } }] : []),
            {
                shares: {
                    $elemMatch: {
                        userId: String(userId),
                        revokedAt: null,
                        $or: [
                            { validityExpiresAt: null },
                            { validityExpiresAt: { $gt: now } }
                        ]
                    }
                }
            }
        ];

        // Find passwords owned by user or currently shared to user.
        const passwords = await Password.find({
            isDeleted: false,
            $or: queryConditions
        }).populate('tags').populate('folder');

        const decryptedPasswords = passwords.map(p => formatResponse(p, userId));

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.status(200).json({ success: true, data: decryptedPasswords });
    } catch (error) {
        console.error("Error fetching passwords:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Log a single password view event when user opens a password drawer.
export const logPasswordView = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        let passwordEntry = await Password.findOne({ _id: id, userId, isDeleted: false }).select('_id title userId folder');

        if (!passwordEntry) {
            const sharedRootIds = await getActiveSharedRootFolderIdsForUser(userId)
            const sharedFolderIds = await expandFolderIdsWithDescendants(sharedRootIds)

            if (sharedFolderIds.length > 0) {
                passwordEntry = await Password.findOne({ _id: id, isDeleted: false, folder: { $in: sharedFolderIds } }).select('_id title userId folder');
            }

            if (!passwordEntry && await checkViewOnlyAccess(id, userId)) {
                passwordEntry = await Password.findById(id).select('_id title userId folder isDeleted');
                if (passwordEntry?.isDeleted) {
                    passwordEntry = null;
                }
            }

            if (!passwordEntry) {
                await recordIdProbeAttempt({
                    userId,
                    actorEmail: req.userEmail,
                    entityType: 'password',
                    entityId: id,
                    requestPath: req.originalUrl,
                    ip: req.ip
                });
                return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' });
            }
        }

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: passwordEntry._id,
            action: 'view',
            ip: req.ip,
            metadata: {
                title: passwordEntry.title,
                source: 'drawer'
            }
        });

        return res.status(200).json({ success: true });
    } catch (error) {
        console.error('Error logging password view:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Update a password entry
// Client sends encryptedData, iv, authTag (already encrypted client-side)
// Server stores as-is without attempting to decrypt
export const updatePassword = async (req, res) => {
    try {
        const { id } = req.params
        const userId = req.userId

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        // Extract version for concurrency control
        const { version, ...bodyFields } = req.body
        const updateData = { ...bodyFields }

        const hasEncryptionFields = updateData.encryptedData || updateData.iv || updateData.authTag

        if (hasEncryptionFields) {
            // If any encryption field is provided, all three are required
            if (!updateData.encryptedData || typeof updateData.encryptedData !== 'string' || updateData.encryptedData.trim() === '') {
                return res.status(400).json({ 
                    success: false, 
                    field: 'encryptedData',
                    message: 'Encrypted password data is required when updating. Must be a non-empty hex string from client-side AES-256-GCM encryption.' 
                })
            }

            if (!updateData.iv || typeof updateData.iv !== 'string' || updateData.iv.trim() === '') {
                return res.status(400).json({ 
                    success: false, 
                    field: 'iv',
                    message: 'Initialization vector (iv) is required when updating. Must be a 24-character hex string (12 bytes).' 
                })
            }

            if (!updateData.authTag || typeof updateData.authTag !== 'string' || updateData.authTag.trim() === '') {
                return res.status(400).json({ 
                    success: false, 
                    field: 'authTag',
                    message: 'Authentication tag (authTag) is required when updating. Must be a 32-character hex string (16 bytes) for integrity verification.' 
                })
            }

            // Validate hex format
            const hexRegex = /^[a-f0-9]*$/i
            if (!hexRegex.test(updateData.encryptedData)) {
                return res.status(400).json({ 
                    success: false, 
                    field: 'encryptedData',
                    message: `Invalid encryptedData format. Must be lowercase hex (0-9, a-f). Received length: ${updateData.encryptedData.length}` 
                })
            }

            if (!hexRegex.test(updateData.iv)) {
                return res.status(400).json({ 
                    success: false, 
                    field: 'iv',
                    message: `Invalid iv format. Must be lowercase hex (0-9, a-f). Expected 24 chars (12 bytes), got ${updateData.iv.length}` 
                })
            }

            if (!hexRegex.test(updateData.authTag)) {
                return res.status(400).json({ 
                    success: false, 
                    field: 'authTag',
                    message: `Invalid authTag format. Must be lowercase hex (0-9, a-f). Expected 32 chars (16 bytes), got ${updateData.authTag.length}` 
                })
            }

            // Any successful user-side ciphertext update resolves pending escrow sync.
            updateData.syncRequired = false
            updateData.syncFromEscrowAt = null

            if (ESCROW_ENABLED) {
                const nextEscrowKey = req.body.encryptedKeyForEscrow
                if (!nextEscrowKey || typeof nextEscrowKey !== 'string' || !nextEscrowKey.trim()) {
                    return res.status(400).json({
                        success: false,
                        field: 'encryptedKeyForEscrow',
                        message: 'Escrow is enabled. encryptedKeyForEscrow is required when updating ciphertext.'
                    })
                }

                updateData.encryptedKeyForEscrow = nextEscrowKey
                updateData.escrowKeyId = String(req.body.escrowKeyId || DEFAULT_ESCROW_KEY_ID)
            }
        }

        // Validate title if updating it
        if (updateData.title !== undefined) {
            if (typeof updateData.title !== 'string' || updateData.title.trim() === '') {
                return res.status(400).json({ 
                    success: false, 
                    field: 'title',
                    message: 'Title must be a non-empty string' 
                })
            }
            
            // Check for duplicate title (case-insensitive) excluding the current password
            const existingPassword = await Password.findOne({
                _id: { $ne: id },
                userId,
                title: { $regex: new RegExp(`^${escapeRegExp(updateData.title.trim())}$`, 'i') }
            })
            if (existingPassword) {
                return res.status(409).json({ success: false, message: 'Password with this name already exists (including trash)' })
            }
        }

        // Process tags
        if (updateData.tags && Array.isArray(updateData.tags)) {
            const processedTags = []
            for (const tagItem of updateData.tags) {
                if (mongoose.Types.ObjectId.isValid(tagItem)) {
                    processedTags.push(tagItem)
                } else {
                    let tag = await Tag.findOne({ userId, title: tagItem })
                    if (!tag) {
                        tag = new Tag({ userId, title: tagItem })
                        await tag.save()
                    }
                    processedTags.push(tag._id)
                }
            }
            updateData.tags = processedTags
        }

        // Process folder
        if (updateData.folder !== undefined) {
            if (updateData.folder && mongoose.Types.ObjectId.isValid(updateData.folder)) {
                // Valid ID, keep it
            } else if (updateData.folder) {
                const folderDoc = await Folder.findOne({ userId, title: updateData.folder })
                updateData.folder = folderDoc ? folderDoc._id : null
            }
        }

        let updatedPassword

        if (version !== undefined) {
            // Optimistic locking: Only update if version matches
            const query = { _id: id, userId, version: Number(version) }
            const updateOp = { ...updateData, $inc: { version: 1 } }

            updatedPassword = await Password.findOneAndUpdate(query, updateOp, { new: true })
                .populate('tags')
                .populate('folder')

            if (!updatedPassword) {
                const currentDoc = await Password.findOne({ _id: id, userId }).populate('tags').populate('folder')
                if (!currentDoc) {
                    if (await checkViewOnlyAccess(id, userId)) {
                        return res.status(403).json({ success: false, message: 'View-only access: you cannot modify this shared password.' })
                    }
                    await recordIdProbeAttempt({
                        userId,
                        actorEmail: req.userEmail,
                        entityType: 'password',
                        entityId: id,
                        requestPath: req.originalUrl,
                        ip: req.ip
                    })
                    return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' })
                }
                
                return res.status(409).json({ 
                    success: false, 
                    message: 'Conflict: Entry modifi by another session',
                    serverData: formatResponse(currentDoc, userId)
                })
            }
        } else {
            // Last-write-wins fallback
            updatedPassword = await Password.findOneAndUpdate(
                { _id: id, userId }, 
                updateData, 
                { new: true }
            ).populate('tags').populate('folder')

            if (!updatedPassword) {
                if (await checkViewOnlyAccess(id, userId)) {
                    return res.status(403).json({ success: false, message: 'View-only access: you cannot modify this shared password.' })
                }
                await recordIdProbeAttempt({
                    userId,
                    actorEmail: req.userEmail,
                    entityType: 'password',
                    entityId: id,
                    requestPath: req.originalUrl,
                    ip: req.ip
                })
                return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' })
            }
        }
        
        const responseData = formatResponse(updatedPassword, userId)

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: updatedPassword._id,
            action: 'update',
            ip: req.ip,
            metadata: {
                title: updatedPassword.title,
                folderId: updatedPassword.folder?._id || null,
                usedVersionCheck: version !== undefined
            }
        })

        await emitSocketEvent(userId, 'passwordUpdated', responseData)
        await emitToActiveShareRecipients(updatedPassword, 'passwordUpdated', (recipientUserId) => formatResponse(updatedPassword, recipientUserId))

        res.status(200).json({ success: true, data: responseData })
    } catch (error) {
        console.error("Error updating password:", error)
        res.status(500).json({ success: false, message: 'Server Error' })
    }
}

// Soft delete a password entry (move to trash)
export const deletePassword = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const deletedPassword = await Password.findOneAndUpdate({ _id: id, userId }, { isDeleted: true, deletedAt: new Date(), $inc: { version: 1 } }, { new: true });

        if (!deletedPassword) {
            if (await checkViewOnlyAccess(id, userId)) {
                return res.status(403).json({ success: false, message: 'View-only access: you cannot delete this shared password.' })
            }
            await recordIdProbeAttempt({
                userId,
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: id,
                requestPath: req.originalUrl,
                ip: req.ip
            })
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' });
        }

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: deletedPassword._id,
            action: 'delete',
            ip: req.ip,
            metadata: {
                title: deletedPassword.title,
                softDelete: true
            }
        })

        await emitSocketEvent(userId, 'passwordDeleted', id)
        await emitToActiveShareRecipients(deletedPassword, 'passwordDeleted', String(id))

        res.status(200).json({ success: true, message: 'Password moved to trash.' });
    } catch (error) {
        console.error("Error deleting password:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Get all deleted passwords (Trash)
export const getTrash = async (req, res) => {
    try {
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }
        const passwords = await Password.find({ userId, isDeleted: true }).populate('tags').populate('folder');

        const decryptedPasswords = passwords.map(p => formatResponse(p, userId));
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.status(200).json({ success: true, data: decryptedPasswords });
    } catch (error) {
        console.error("Error fetching trash:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Restore a password from trash
export const restorePassword = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        const password = await Password.findOne({ _id: id, userId, isDeleted: true });
        if (!password) {
            if (await checkViewOnlyAccess(id, userId)) {
                return res.status(403).json({ success: false, message: 'View-only access: you cannot modify this shared password.' })
            }
            await recordIdProbeAttempt({
                userId,
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: id,
                requestPath: req.originalUrl,
                ip: req.ip
            })
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' });
        }

        let updateData = { isDeleted: false, $unset: { deletedAt: 1 } };

        if (password.folder) {
            const folder = await Folder.findOne({ _id: password.folder, userId });
            if (!folder || folder.isDeleted) {
                updateData.folder = null;
            }
        }

        await Password.updateOne({ _id: id }, updateData);

        const restoredPassword = await Password.findOne({ _id: id, userId }).populate('tags').populate('folder');
        if (restoredPassword) {
            const responseData = formatResponse(restoredPassword, userId);
            await logAuditEvent({
                userId,
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: restoredPassword._id,
                action: 'restore',
                ip: req.ip,
                metadata: {
                    title: restoredPassword.title,
                    folderId: restoredPassword.folder?._id || null
                }
            })
            await emitSocketEvent(userId, 'passwordRestored', responseData)
            await emitToActiveShareRecipients(restoredPassword, 'passwordRestored', (recipientUserId) => formatResponse(restoredPassword, recipientUserId))
        }

        res.status(200).json({ success: true, message: 'Password restored.' });
    } catch (error) {
        console.error("Error restoring password:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Permanently delete a password
export const permanentDeletePassword = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' });
        }

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, message: 'Invalid password id.' });
        }

        const deletedPassword = await Password.findOneAndDelete({ _id: id, userId, isDeleted: true });

        if (!deletedPassword) {
            const ownedPassword = await Password.findOne({ _id: id, userId }).select('_id isDeleted')
            if (ownedPassword && ownedPassword.isDeleted !== true) {
                return res.status(409).json({ success: false, message: 'Password must be moved to trash before permanent delete.' })
            }

            if (await checkViewOnlyAccess(id, userId)) {
                return res.status(403).json({ success: false, message: 'View-only access: you cannot delete this shared password.' })
            }
            await recordIdProbeAttempt({
                userId,
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: id,
                requestPath: req.originalUrl,
                ip: req.ip
            })
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' });
        }

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: deletedPassword._id,
            action: 'permanent_delete',
            ip: req.ip,
            metadata: {
                title: deletedPassword.title,
                softDelete: false
            }
        })

        await emitSocketEvent(userId, 'passwordPermanentlyDeleted', id)
        await emitToActiveShareRecipients(deletedPassword, 'passwordPermanentlyDeleted', String(id))

        res.status(200).json({ success: true, message: 'Password permanently deleted.' });
    } catch (error) {
        console.error("Error permanently deleting password:", error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Upload an attachment using base64 payload
export const uploadAttachment = async (req, res) => {
    try {
        const { id } = req.params
        const userId = req.userId

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        if (req.file?.buffer) {
            return res.status(400).json({ success: false, message: 'Only base64 uploads are supported. Use dataBase64 payload.' })
        }

        const { filename, mimetype, dataBase64 } = req.body || {}
        if (!dataBase64 || typeof dataBase64 !== 'string') {
            return res.status(400).json({ success: false, message: 'dataBase64 is required' })
        }

        const inputFilename = String(filename || '').trim()
        const inputMimeType = String(mimetype || 'application/octet-stream').trim().toLowerCase()
        const fileBuffer = parseBase64Payload(dataBase64)

        const safeFilename = inputFilename || 'attachment.bin'
        const safeMimetype = inputMimeType || 'application/octet-stream'
        const size = fileBuffer.length

        if (size > MAX_ATTACHMENT_FILE_BYTES) {
            return res.status(400).json({ success: false, message: 'Attachment exceeds maximum file size' })
        }

        ensureUploadsDir()

        // ZERO-KNOWLEDGE: The base64 payload is already an encrypted binary blob packed by the client.

        const storageName = crypto.randomBytes(16).toString('hex')
        const storagePath = path.join(UPLOADS_DIR, storageName)
        fs.writeFileSync(storagePath, fileBuffer)

        const attachmentId = new mongoose.Types.ObjectId()
        const attachment = {
            _id: attachmentId,
            filename: safeFilename,
            path: storagePath,
            mimetype: safeMimetype,
            size: size,
            uploadedAt: new Date()
        }

        const updatedPassword = await Password.findOneAndUpdate(
            { _id: id, userId },
            { $push: { attachments: attachment }, $inc: { version: 1 } },
            { new: true }
        ).populate('tags').populate('folder')

        if (!updatedPassword) {
            if (await checkViewOnlyAccess(id, userId)) {
                return res.status(403).json({ success: false, message: 'View-only access: you cannot add attachments to this shared password.' })
            }
            await recordIdProbeAttempt({
                userId,
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: id,
                requestPath: req.originalUrl,
                ip: req.ip
            })
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized.' })
        }

        const responseData = formatResponse(updatedPassword, userId)

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'password',
            entityId: updatedPassword._id,
            action: 'update',
            ip: req.ip,
            metadata: {
                title: updatedPassword.title,
                attachmentId: attachmentId.toString(),
                filename: safeFilename,
                size: size,
                mimetype: attachment.mimetype,
                transport: 'base64'
            }
        })

        await emitSocketEvent(userId, 'passwordUpdated', responseData)

        return res.status(200).json({ success: true, data: responseData, attachmentId })
    } catch (error) {
        console.error('Error uploading base64 attachment:', error)
        return res.status(500).json({ success: false, message: error.message || 'Server Error' })
    }
}

// Parse TOTP source from text or uploaded file/image and return normalized secret payload.
export const parseTotpSource = async (req, res) => {
    try {
        const userId = req.userId
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        let rawInput = ''
        let fileType = null

        if (typeof req.body?.totpInput === 'string' && req.body.totpInput.trim()) {
            rawInput = req.body.totpInput
            fileType = 'text'
        } else if (req.file?.buffer) {
            const validated = validateAttachmentInput({
                filename: req.file.originalname,
                mimetype: req.file.mimetype,
                fileBuffer: req.file.buffer,
                maxBytes: MAX_ATTACHMENT_FILE_BYTES
            })

            const normalizedMime = validated.safeMimetype
            const detectedMime = validated.detectedMime
            const isImage = normalizedMime.startsWith('image/') || (detectedMime && detectedMime.startsWith('image/'))

            if (isImage) {
                rawInput = await decodeQrFromImageBuffer(req.file.buffer)
                fileType = 'image-qr'
            } else if (normalizedMime.startsWith('text/') || normalizedMime === 'application/octet-stream') {
                rawInput = req.file.buffer.toString('utf8')
                if (/\u0000/.test(rawInput)) {
                    return res.status(400).json({ success: false, message: 'Uploaded file must be UTF-8 text or a supported image' })
                }
                fileType = 'text-file'
            } else {
                return res.status(400).json({ success: false, message: 'Unsupported TOTP upload file type' })
            }
        } else {
            return res.status(400).json({ success: false, message: 'Provide totpInput or upload a TOTP file/image' })
        }

        const parsed = parseTotpFromString(rawInput)

        return res.status(200).json({
            success: true,
            data: {
                ...parsed,
                detectedFrom: fileType
            }
        })
    } catch (error) {
        console.error('Error parsing TOTP source:', error)
        return res.status(400).json({ success: false, message: error.message || 'Failed to parse TOTP source' })
    }
}

// Share a password entry with another user (View-Only Zero-Knowledge)
export const sharePassword = async (req, res) => {
    try {
        const { id } = req.params
        const actorUserId = req.userId
        const actorRole = req.userRole || 'user'
        const actorEmail = req.userEmail
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || req.body?.ownerUserId || '').trim()
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId))
        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' })
        }
        if (!ensureAdminMonitoringEscrowVerification(req, res, isAdminMonitoring, 'share passwords as admin')) {
            return
        }
        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId)

        const { targetUserId, encryptedKeyForTarget, validityExpiresAt, message } = req.body || {}
        if (!targetUserId || typeof targetUserId !== 'string') {
            return res.status(400).json({ success: false, message: 'targetUserId is required' })
        }

        if (!encryptedKeyForTarget || typeof encryptedKeyForTarget !== 'string') {
            return res.status(400).json({ success: false, message: 'encryptedKeyForTarget is required' })
        }

        const encryptedKey = String(encryptedKeyForTarget).trim().toLowerCase()
        if (!/^[a-f0-9]+$/.test(encryptedKey) || encryptedKey.length < 128) {
            return res.status(400).json({ success: false, message: 'Invalid encryptedKeyForTarget format' })
        }

        const recipientUserId = String(targetUserId)
        if (recipientUserId === String(ownerUserId)) {
            return res.status(400).json({ success: false, message: 'You cannot share with the password owner' })
        }

        const shareMessage = typeof message === 'string' ? message.trim() : ''
        if (shareMessage.length > 500) {
            return res.status(400).json({ success: false, message: 'Share message exceeds 500 characters' })
        }

        let parsedExpiry = null
        try {
            parsedExpiry = parseShareValidity(validityExpiresAt)
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message })
        }

        const targetUser = await User.findById(recipientUserId).select('_id email isActive isDeleted')
        if (!targetUser || !targetUser.isActive || targetUser.isDeleted) {
            return res.status(404).json({ success: false, message: 'Target user not found or inactive' })
        }

        const passwordDoc = await Password.findOne({ _id: id, userId: String(ownerUserId), isDeleted: false })
        if (!passwordDoc) {
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized' })
        }

        const now = new Date()
        const existingShares = Array.isArray(passwordDoc.shares) ? passwordDoc.shares : []
        const nextShares = existingShares.filter((share) => {
            if (String(share?.userId) !== recipientUserId) return true
            if (share?.revokedAt) return false
            return false
        })

        nextShares.push({
            userId: recipientUserId,
            encryptedKey,
            sharedBy: String(actorUserId),
            message: shareMessage,
            validityExpiresAt: parsedExpiry,
            sharedAt: now,
            revokedAt: null
        })

        passwordDoc.shares = nextShares
        passwordDoc.version = Number(passwordDoc.version || 0) + 1
        await passwordDoc.save()

        const ownerPayload = formatResponse(passwordDoc, ownerUserId)
        const recipientPayload = formatResponse(passwordDoc, recipientUserId)

        const responsePayload = {
            success: true,
            message: 'Password shared successfully',
            data: {
                passwordId: String(passwordDoc._id),
                targetUserId: recipientUserId,
                validityExpiresAt: parsedExpiry || null
            }
        }

        res.status(200).json(responsePayload)

        runAsyncSideEffect('sharePassword:emit-and-audit', async () => {
            await logAuditEvent({
                userId: String(ownerUserId),
                actorEmail,
                entityType: 'password',
                entityId: passwordDoc._id,
                action: 'share',
                ip: req.ip,
                metadata: {
                    title: passwordDoc.title,
                    ownerUserId: String(ownerUserId),
                    actorUserId: String(actorUserId),
                    adminMonitored: isAdminMonitoring,
                    targetUserId: recipientUserId,
                    targetEmail: targetUser.email,
                    validityExpiresAt: parsedExpiry || null
                }
            })

            await emitSocketEvent(String(ownerUserId), 'passwordUpdated', ownerPayload)
            if (isAdminMonitoring) {
                await emitSocketEvent(String(actorUserId), 'passwordUpdated', ownerPayload)
            }
            await emitSocketEvent(recipientUserId, 'passwordUpdated', recipientPayload)
            await emitSocketEvent(recipientUserId, 'passwordShared', buildPasswordShareNotificationPayload({
                passwordDoc,
                actorUserId,
                actorEmail,
                recipientUserId,
                message: shareMessage,
                validityExpiresAt: parsedExpiry
            }))
        })

        return
    } catch (error) {
        console.error('Error sharing password:', error)
        return res.status(500).json({ success: false, message: 'Server Error' })
    }
};

// Share password to all active members of a team (zero-knowledge, per-member wrapped keys)
export const sharePasswordWithTeam = async (req, res) => {
    try {
        const { id } = req.params
        const actorUserId = req.userId
        const actorRole = req.userRole || 'user'
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || req.body?.ownerUserId || '').trim()
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId))
        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' })
        }
        if (!ensureAdminMonitoringEscrowVerification(req, res, isAdminMonitoring, 'share passwords with a team as admin')) {
            return
        }
        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId)

        const { teamId, memberEncryptedKeys, validityExpiresAt, message } = req.body || {}
        const targetTeamId = String(teamId || '').trim()
        if (!targetTeamId) {
            return res.status(400).json({ success: false, message: 'teamId is required' })
        }

        let parsedKeys
        try {
            parsedKeys = parseMemberEncryptedKeys(memberEncryptedKeys)
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message })
        }

        const shareMessage = typeof message === 'string' ? message.trim() : ''
        if (shareMessage.length > 500) {
            return res.status(400).json({ success: false, message: 'Share message exceeds 500 characters' })
        }

        let parsedExpiry = null
        try {
            parsedExpiry = parseShareValidity(validityExpiresAt)
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message })
        }

        const passwordDoc = await Password.findOne({ _id: id, userId: String(ownerUserId), isDeleted: false })
        if (!passwordDoc) {
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized' })
        }

        const team = await Team.findOne({ _id: targetTeamId, isDeleted: false }).select('_id name members')
        if (!team) {
            return res.status(404).json({ success: false, message: 'Team not found' })
        }

        const actorIsTeamMember = (team.members || []).some((member) => String(member.userId) === String(ownerUserId))
        if (!actorIsTeamMember) {
            return res.status(403).json({ success: false, message: 'Password owner is not a member of this team' })
        }

        const validTeamMemberIds = new Set((team.members || []).map((member) => String(member.userId)))
        const ownerId = String(ownerUserId)
        const acceptedShares = parsedKeys.filter((entry) => validTeamMemberIds.has(entry.userId) && entry.userId !== ownerId)

        if (!acceptedShares.length) {
            return res.status(400).json({ success: false, message: 'No valid team recipients found in memberEncryptedKeys' })
        }

        const recipientUsers = await User.find({
            _id: { $in: acceptedShares.map((entry) => entry.userId) },
            isActive: true,
            isDeleted: false
        }).select('_id')
        const activeRecipientIds = new Set(recipientUsers.map((user) => String(user._id)))

        const now = new Date()
        const nextShares = Array.isArray(passwordDoc.shares)
            ? passwordDoc.shares.filter((share) => {
                if (!share) return false
                const shareUserId = String(share.userId || '')
                if (!activeRecipientIds.has(shareUserId)) return true
                return Boolean(share.revokedAt)
            })
            : []

        acceptedShares.forEach((entry) => {
            if (!activeRecipientIds.has(entry.userId)) return
            nextShares.push({
                userId: entry.userId,
                encryptedKey: entry.encryptedKey,
                sharedBy: String(actorUserId),
                sourceTeamId: targetTeamId,
                message: shareMessage,
                validityExpiresAt: parsedExpiry,
                sharedAt: now,
                revokedAt: null
            })
        })

        passwordDoc.shares = nextShares
        passwordDoc.version = Number(passwordDoc.version || 0) + 1
        await passwordDoc.save()

        const ownerPayload = formatResponse(passwordDoc, ownerUserId)
        const responsePayload = {
            success: true,
            message: 'Password shared with team successfully',
            data: {
                passwordId: String(passwordDoc._id),
                teamId: targetTeamId,
                sharedCount: activeRecipientIds.size,
                validityExpiresAt: parsedExpiry || null
            }
        }

        res.status(200).json(responsePayload)

        runAsyncSideEffect('sharePasswordWithTeam:emit-and-audit', async () => {
            await logAuditEvent({
                userId: String(ownerUserId),
                actorEmail: req.userEmail,
                entityType: 'password',
                entityId: passwordDoc._id,
                action: 'share_team',
                ip: req.ip,
                metadata: {
                    title: passwordDoc.title,
                    ownerUserId: String(ownerUserId),
                    actorUserId: String(actorUserId),
                    adminMonitored: isAdminMonitoring,
                    teamId: targetTeamId,
                    teamName: team.name,
                    recipientCount: activeRecipientIds.size,
                    validityExpiresAt: parsedExpiry || null
                }
            })

            await emitSocketEvent(String(ownerUserId), 'passwordUpdated', ownerPayload)
            if (isAdminMonitoring) {
                await emitSocketEvent(String(actorUserId), 'passwordUpdated', ownerPayload)
            }

            await Promise.all(
                [...activeRecipientIds].map((recipientUserId) =>
                    Promise.all([
                        emitSocketEvent(recipientUserId, 'passwordUpdated', formatResponse(passwordDoc, recipientUserId)),
                        emitSocketEvent(recipientUserId, 'passwordShared', buildPasswordShareNotificationPayload({
                            passwordDoc,
                            actorUserId,
                            actorEmail: req.userEmail,
                            recipientUserId,
                            sourceTeamId: targetTeamId,
                            sourceTeamName: team.name,
                            message: shareMessage,
                            validityExpiresAt: parsedExpiry
                        }))
                    ])
                )
            )
        })

        return
    } catch (error) {
        console.error('Error sharing password with team:', error)
        return res.status(500).json({ success: false, message: 'Server Error' })
    }
}

// List active users who currently have access to an owned password
export const getPasswordAccessList = async (req, res) => {
    try {
        const { id } = req.params
        const actorUserId = req.userId
        const actorRole = req.userRole || 'user'
        const actorEmail = req.userEmail

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || '').trim()
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId))

        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' })
        }

        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId)

        const passwordDoc = await Password.findOne({ _id: id, userId: String(ownerUserId), isDeleted: false }).select('title userId shares')
        if (!passwordDoc) {
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized' })
        }

        const now = Date.now()
        const activeShares = Array.isArray(passwordDoc.shares)
            ? passwordDoc.shares.filter((share) => isShareActive(share, now))
            : []

        const recipientIds = [...new Set(activeShares.map((share) => String(share.userId)).filter(Boolean))]
        const sourceTeamIds = [...new Set(activeShares.map((share) => String(share.sourceTeamId || '')).filter(Boolean))]
        const recipients = recipientIds.length
            ? await User.find({ _id: { $in: recipientIds } }).select('_id firstname lastname email isActive isDeleted')
            : []
        const teams = sourceTeamIds.length
            ? await Team.find({ _id: { $in: sourceTeamIds }, isDeleted: false }).select('_id name')
            : []

        const userMap = new Map(
            recipients.map((user) => [
                String(user._id),
                {
                    userId: String(user._id),
                    name: `${String(user.firstname || '').trim()} ${String(user.lastname || '').trim()}`.trim(),
                    email: String(user.email || '').toLowerCase(),
                    isActive: Boolean(user.isActive),
                    isDeleted: Boolean(user.isDeleted)
                }
            ])
        )
        const teamMap = new Map(
            teams.map((team) => [String(team._id), String(team.name || '')])
        )

        const accessList = activeShares
            .map((share) => {
                const recipientUserId = String(share.userId)
                const recipient = userMap.get(recipientUserId)
                if (!recipient || !recipient.isActive || recipient.isDeleted) {
                    return null
                }

                return {
                    userId: recipientUserId,
                    name: recipient.name || recipient.email,
                    email: recipient.email,
                    sharedAt: share.sharedAt || null,
                    validityExpiresAt: share.validityExpiresAt || null,
                    message: share.message || '',
                    sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                    sourceTeamName: share.sourceTeamId ? (teamMap.get(String(share.sourceTeamId)) || '') : ''
                }
            })
            .filter(Boolean)
            .sort((a, b) => new Date(b.sharedAt || 0) - new Date(a.sharedAt || 0))

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail,
            entityType: 'password',
            entityId: passwordDoc._id,
            action: 'view_share_access',
            ip: req.ip,
            metadata: {
                title: passwordDoc.title,
                activeRecipientCount: accessList.length,
                monitoredOwnerUserId: String(ownerUserId),
                adminMonitored: isAdminMonitoring
            }
        })

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: {
                passwordId: String(passwordDoc._id),
                title: passwordDoc.title,
                recipients: accessList
            }
        })
    } catch (error) {
        console.error('Error fetching password access list:', error)
        return res.status(500).json({ success: false, message: 'Server Error' })
    }
}

// Revoke active shared access for a specific recipient on an owned password
export const revokePasswordAccess = async (req, res) => {
    try {
        const { id, targetUserId } = req.params
        const actorUserId = req.userId
        const actorRole = req.userRole || 'user'
        const actorEmail = req.userEmail

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Authentication required' })
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || '').trim()
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId))

        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' })
        }

        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId)

        const recipientUserId = String(targetUserId || '').trim()
        if (!recipientUserId) {
            return res.status(400).json({ success: false, message: 'targetUserId is required' })
        }

        const passwordDoc = await Password.findOne({ _id: id, userId: String(ownerUserId), isDeleted: false })
        if (!passwordDoc) {
            return res.status(404).json({ success: false, message: 'Password not found or unauthorized' })
        }

        const now = Date.now()
        const shareIndex = Array.isArray(passwordDoc.shares)
            ? passwordDoc.shares.findIndex((share) => String(share?.userId) === recipientUserId && isShareActive(share, now))
            : -1

        if (shareIndex === -1) {
            return res.status(404).json({ success: false, message: 'Active shared access not found for target user' })
        }

        const revokedAt = new Date()
        passwordDoc.shares[shareIndex].revokedAt = revokedAt
        passwordDoc.version = Number(passwordDoc.version || 0) + 1
        await passwordDoc.save()
        await passwordDoc.populate(['tags', 'folder'])

        const ownerPayload = formatResponse(passwordDoc, ownerUserId)

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail,
            entityType: 'password',
            entityId: passwordDoc._id,
            action: 'revoke_share_access',
            ip: req.ip,
            metadata: {
                title: passwordDoc.title,
                ownerUserId: String(ownerUserId),
                targetUserId: recipientUserId,
                revokedAt,
                adminMonitored: isAdminMonitoring
            }
        })

        await emitSocketEvent(String(ownerUserId), 'passwordUpdated', ownerPayload)
        await emitSocketEvent(recipientUserId, 'passwordDeleted', {
            id: String(passwordDoc._id),
            userId: recipientUserId,
            reason: 'shareRevoked'
        })

        return res.status(200).json({
            success: true,
            message: 'Access revoked successfully',
            data: {
                passwordId: String(passwordDoc._id),
                targetUserId: recipientUserId,
                revokedAt
            }
        })
    } catch (error) {
        console.error('Error revoking password access:', error)
        return res.status(500).json({ success: false, message: 'Server Error' })
    }
}

// Batch update encrypted keys for escrow after a key rotation
export const reEscrowPasswords = async (req, res) => {
    try {
        const { newEscrowKeyId, updates } = req.body; 
        
        // `updates` is expected to be an array of objects: { passwordId: '...', encryptedKeyForEscrow: '...' }
        if (!newEscrowKeyId || !Array.isArray(updates)) {
            return res.status(400).json({ success: false, message: 'Invalid re-escrow payload.' });
        }

        const User = (await import('../Models/Usermodel.js')).default;

        if (!String(newEscrowKeyId).trim()) {
            return res.status(400).json({ success: false, message: 'newEscrowKeyId must be a non-empty string.' });
        }

        const isHex = (value) => typeof value === 'string' && /^[a-f0-9]+$/i.test(value);

        for (const update of updates) {
            if (!mongoose.Types.ObjectId.isValid(update?.passwordId)) {
                return res.status(400).json({ success: false, message: 'Invalid passwordId in re-escrow updates.' });
            }
            if (!isHex(update?.encryptedKeyForEscrow) || update.encryptedKeyForEscrow.length < 32) {
                return res.status(400).json({ success: false, message: 'Invalid encryptedKeyForEscrow in re-escrow updates.' });
            }
        }

        const bulkOps = updates.map(update => ({
            updateOne: {
                filter: { _id: update.passwordId, userId: req.userId, isDeleted: false },
                update: { 
                    $set: { 
                        encryptedKeyForEscrow: update.encryptedKeyForEscrow,
                        escrowKeyId: newEscrowKeyId 
                    },
                    $inc: { version: 1 }
                }
            }
        }));

        if (bulkOps.length > 0) {
            await Password.bulkWrite(bulkOps);
        }

        // Update user's overall vault escrow state so they aren't asked to re-escrow again
        await User.findByIdAndUpdate(req.userId, {
            $set: { adminVaultKeyId: newEscrowKeyId }
        });

        res.status(200).json({ 
            success: true, 
            message: 'Vault securely re-escrowed.', 
            updatedCount: bulkOps.length 
        });
    } catch (error) {
        console.error('[/api/passwords/re-escrow] Error:', error);
        res.status(500).json({ success: false, message: 'Internal server error.' });
    }
};
