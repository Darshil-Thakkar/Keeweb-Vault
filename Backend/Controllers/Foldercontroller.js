import Folder from '../Models/Foldermodel.js';
import Password from '../Models/Passwordmodel.js';
import Team from '../Models/Teammodel.js';
import User from '../Models/Usermodel.js';
import mongoose from 'mongoose';
import { io } from '../app.js';
import { logAuditEvent, recordIdProbeAttempt } from '../services/audit.js';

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


const parseMemberEncryptedKeys = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('memberEncryptedFolderKeys must be an object keyed by userId');
    }

    const normalizedEntries = [];
    for (const [rawUserId, rawEncryptedKey] of Object.entries(value)) {
        const recipientUserId = String(rawUserId || '').trim();
        const encryptedFolderKey = String(rawEncryptedKey || '').trim().toLowerCase();
        if (!recipientUserId) {
            throw new Error('memberEncryptedFolderKeys contains an invalid userId key');
        }
        if (!/^[a-f0-9]+$/.test(encryptedFolderKey) || encryptedFolderKey.length < 128) {
            throw new Error(`Invalid encrypted folder key for user ${recipientUserId}`);
        }

        normalizedEntries.push({ userId: recipientUserId, encryptedFolderKey });
    }

    if (!normalizedEntries.length) {
        throw new Error('memberEncryptedFolderKeys must include at least one recipient');
    }

    return normalizedEntries;
};

const getDescendantFolderIds = async (ownerUserId, rootFolderId) => {
    const normalizedOwnerId = String(ownerUserId || '').trim();
    const normalizedRootId = String(rootFolderId || '').trim();

    if (!normalizedOwnerId || !normalizedRootId || !mongoose.Types.ObjectId.isValid(normalizedRootId)) {
        return [];
    }

    const rootObjectId = new mongoose.Types.ObjectId(normalizedRootId);
    const [result] = await Folder.aggregate([
        {
            $match: {
                _id: rootObjectId,
                userId: normalizedOwnerId,
                isDeleted: false
            }
        },
        {
            $graphLookup: {
                from: Folder.collection.name,
                startWith: '$_id',
                connectFromField: '_id',
                connectToField: 'parentId',
                as: 'descendants',
                restrictSearchWithMatch: {
                    userId: normalizedOwnerId,
                    isDeleted: false
                }
            }
        },
        {
            $project: {
                allFolderIds: {
                    $concatArrays: [
                        ['$_id'],
                        '$descendants._id'
                    ]
                }
            }
        }
    ]);

    if (!result || !Array.isArray(result.allFolderIds)) {
        return [];
    }

    return result.allFolderIds.map((folderId) => String(folderId));
};

const upsertFolderShareEntry = (shares, recipientUserId, nextShareEntry) => {
    const nextShares = Array.isArray(shares)
        ? shares.filter((share) => {
            if (String(share?.userId || '') !== String(recipientUserId)) return true;
            return Boolean(share?.revokedAt);
        })
        : [];

    nextShares.push(nextShareEntry);
    return nextShares;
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

const hasAdminEscrowVerification = (req) => {
    const headerValue = String(req.headers?.['x-admin-escrow-verified'] || '').trim().toLowerCase();
    if (headerValue === 'true') return true;
    if (req.body?.adminEscrowVerified === true || req.body?.escrowVerified === true) return true;
    const queryValue = String(req.query?.adminEscrowVerified || '').trim().toLowerCase();
    return queryValue === 'true';
};

const ensureAdminMonitoringEscrowVerification = (req, res, isAdminMonitoring, actionLabel) => {
    if (!isAdminMonitoring) return true;
    if (hasAdminEscrowVerification(req)) return true;

    res.status(403).json({
        success: false,
        message: `Escrow verification is required to ${actionLabel}.`
    });
    return false;
};

const runAsyncSideEffect = (label, task) => {
    setImmediate(async () => {
        try {
            await task();
        } catch (error) {
            console.error(`Async side-effect failed (${label}):`, error);
        }
    });
};

export const createFolder = async (req, res) => {
    try {
        const { title, parentId } = req.body;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        let inheritedShares = [];
        const normalizedParentId = parentId || null;

        if (normalizedParentId) {
            const parentFolder = await Folder.findOne({
                _id: normalizedParentId,
                userId,
                isDeleted: false
            }).select('shares');

            if (!parentFolder) {
                return res.status(400).json({ success: false, message: 'Invalid parent folder' });
            }

            const nowMs = Date.now();
            const now = new Date();
            inheritedShares = Array.isArray(parentFolder.shares)
                ? parentFolder.shares
                    .filter((share) => isShareActive(share, nowMs) && String(share?.userId || '') !== String(userId))
                    .map((share) => ({
                        userId: String(share.userId),
                        encryptedFolderKey: String(share.encryptedFolderKey || '').trim().toLowerCase(),
                        role: String(share.role || 'viewer').trim().toLowerCase() === 'editor' ? 'editor' : 'viewer',
                        sharedBy: String(share.sharedBy || userId),
                        sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                        message: String(share.message || '').trim(),
                        validityExpiresAt: share.validityExpiresAt || null,
                        sharedAt: now,
                        revokedAt: null
                    }))
                : [];
        }

        const newFolder = new Folder({
            userId,
            title,
            parentId: normalizedParentId,
            shares: inheritedShares,
            version: 1 // Initialize version for concurrency control
        });

        await newFolder.save();

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'folder',
            entityId: newFolder._id,
            action: 'create',
            ip: req.ip,
            metadata: {
                title: newFolder.title,
                parentId: newFolder.parentId || null
            }
        });

        io.to(userId).emit('folderCreated', newFolder);
        io.to('admins').emit('folderCreated', newFolder);
        const activeRecipientIds = getActiveRecipientUserIdsFromShares(newFolder.shares);
        activeRecipientIds.forEach((recipientUserId) => {
            if (String(recipientUserId) === String(userId)) return;
            io.to(recipientUserId).emit('folderCreated', newFolder);
        });

        res.status(201).json({ success: true, data: newFolder });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: "Folder with this name already exists in this location" });
        }
        res.status(500).json({ success: false, message: error.message });
    }
};

export const getFolders = async (req, res) => {
    try {
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }
        const now = new Date();
        // Find folders owned by user OR actively shared with user
        const folders = await Folder.find({
            $or: [
                { userId },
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
            ]
        }).sort({ title: 1 });
        
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.status(200).json({ success: true, data: folders });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateFolder = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }
        
        const { version, ...updateData } = req.body || {};

        let updatedFolder;

        if (version !== undefined) {
            // Optimistic Locking: Only update if version matches
            const query = { _id: id, userId, version: Number(version) };
            const updateOp = { ...updateData, $inc: { version: 1 } };

            updatedFolder = await Folder.findOneAndUpdate(query, updateOp, { new: true });

            if (!updatedFolder) {
                // Check if document exists to distinguish between 404 and 409
                const currentDoc = await Folder.findOne({ _id: id, userId });
                if (!currentDoc) {
                    await recordIdProbeAttempt({
                        userId,
                        actorEmail: req.userEmail,
                        entityType: 'folder',
                        entityId: id,
                        requestPath: req.originalUrl,
                        ip: req.ip
                    });
                    return res.status(404).json({ success: false, message: 'Folder not found or unauthorized.' });
                }
                
                // Document exists but version didn't match
                return res.status(409).json({ 
                    success: false, 
                    message: 'Conflict detected. The folder has been modified by another session.',
                    serverData: currentDoc // Send current server state for client-side merge
                });
            }
        } else {
            // Fallback: Last-Write-Wins if no version provided (Legacy support)
            updatedFolder = await Folder.findOneAndUpdate({ _id: id, userId }, updateData, { new: true });
            if (!updatedFolder) {
                await recordIdProbeAttempt({
                    userId,
                    actorEmail: req.userEmail,
                    entityType: 'folder',
                    entityId: id,
                    requestPath: req.originalUrl,
                    ip: req.ip
                });
                return res.status(404).json({ success: false, message: 'Folder not found or unauthorized.' });
            }
        }

        io.to(userId).emit('folderUpdated', updatedFolder);
        io.to('admins').emit('folderUpdated', updatedFolder);
        const activeRecipientIds = getActiveRecipientUserIdsFromShares(updatedFolder.shares);
        activeRecipientIds.forEach((recipientUserId) => {
            if (String(recipientUserId) === String(userId)) return;
            io.to(recipientUserId).emit('folderUpdated', updatedFolder);
        });

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'folder',
            entityId: updatedFolder._id,
            action: 'update',
            ip: req.ip,
            metadata: {
                title: updatedFolder.title,
                parentId: updatedFolder.parentId || null,
                usedVersionCheck: version !== undefined
            }
        });

        res.status(200).json({ success: true, data: updatedFolder });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: "Folder with this name already exists in this location" });
        }
        res.status(500).json({ success: false, message: error.message });
    }
};

export const deleteFolder = async (req, res) => {
    try {
        const { id } = req.params;
        const { keepContents } = req.query;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const folder = await Folder.findOne({ _id: id, userId });

        if (!folder) {
            await recordIdProbeAttempt({
                userId,
                actorEmail: req.userEmail,
                entityType: 'folder',
                entityId: id,
                requestPath: req.originalUrl,
                ip: req.ip
            });
            return res.status(404).json({ success: false, message: "Folder not found" });
        }

        if (keepContents === 'true') {
            const parentId = folder.parentId || null;
            
            // Move subfolders to parent
            await Folder.updateMany({ userId, parentId: id }, { parentId });
            
            // Move passwords to parent
            await Password.updateMany({ userId, folder: id }, { folder: parentId });
            
            await Folder.deleteOne({ _id: id, userId });

            await logAuditEvent({
                userId,
                actorEmail: req.userEmail,
                entityType: 'folder',
                entityId: id,
                action: 'delete',
                ip: req.ip,
                metadata: {
                    keepContents: true,
                    movedToParentId: parentId,
                    movedSubfolders: true,
                    movedPasswords: true
                }
            });

            io.to(userId).emit('folderDeleted', id);
            io.to('admins').emit('folderDeleted', id);
            const activeRecipientIds = getActiveRecipientUserIdsFromShares(folder.shares);
            activeRecipientIds.forEach((recipientUserId) => {
                if (String(recipientUserId) === String(userId)) return;
                io.to(recipientUserId).emit('folderDeleted', String(id));
            });
            
            return res.status(200).json({ success: true, message: "Folder deleted, contents moved" });
        }

        // Find all descendant folder IDs
        let folderIdsToDelete = [folder._id];
        let queue = [folder._id];

        while (queue.length > 0) {
            const currentId = queue.shift();
            const children = await Folder.find({ userId, parentId: currentId });
            const childIds = children.map(c => c._id);
            if (childIds.length > 0) {
                folderIdsToDelete = [...folderIdsToDelete, ...childIds];
                queue = [...queue, ...childIds];
            }
        }

        // Move passwords to trash instead of hard deleting
        const passwordsToTrash = await Password.find({ folder: { $in: folderIdsToDelete }, userId, isDeleted: false }).select('_id');
        const passwordIds = passwordsToTrash.map(p => p._id);

        if (passwordIds.length > 0) {
            await Password.updateMany(
                { _id: { $in: passwordIds } },
                { isDeleted: true, deletedAt: new Date(), $inc: { version: 1 } }
            );
            passwordIds.forEach(pid => {
                io.to(userId).emit('passwordDeleted', pid.toString());
            });
        }

        const foldersToDelete = await Folder.find({ _id: { $in: folderIdsToDelete }, userId }).select('_id shares');
        await Folder.deleteMany({ _id: { $in: folderIdsToDelete }, userId });

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'folder',
            entityId: id,
            action: 'delete',
            ip: req.ip,
            metadata: {
                keepContents: false,
                deletedFolderIds: folderIdsToDelete.map((folderId) => folderId.toString()),
                deletedFolderCount: folderIdsToDelete.length,
                movedPasswordIdsToTrash: passwordIds.map((passwordId) => passwordId.toString()),
                movedPasswordCount: passwordIds.length
            }
        });
        
        folderIdsToDelete.forEach(deletedId => {
            io.to(userId).emit('folderDeleted', deletedId);
            io.to('admins').emit('folderDeleted', deletedId);
        });
        foldersToDelete.forEach((deletedFolder) => {
            const activeRecipientIds = getActiveRecipientUserIdsFromShares(deletedFolder.shares);
            activeRecipientIds.forEach((recipientUserId) => {
                if (String(recipientUserId) === String(userId)) return;
                io.to(recipientUserId).emit('folderDeleted', String(deletedFolder._id));
            });
        });

        res.status(200).json({ success: true, message: "Folder deleted, contents moved to trash" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const shareFolder = async (req, res) => {
    try {
        const { id } = req.params;
        const actorUserId = req.userId;
        const actorRole = req.userRole || 'user';
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || req.body?.ownerUserId || '').trim();
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId));
        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' });
        }
        if (!ensureAdminMonitoringEscrowVerification(req, res, isAdminMonitoring, 'share folders as admin')) {
            return;
        }

        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId);

        const { targetUserId, encryptedFolderKey, role = 'viewer', validityExpiresAt, message } = req.body || {};
        const recipientUserId = String(targetUserId || '').trim();
        const wrappedFolderKey = String(encryptedFolderKey || '').trim().toLowerCase();
        const normalizedRole = String(role || 'viewer').trim().toLowerCase();
        const shareMessage = String(message || '').trim();

        if (!recipientUserId) {
            return res.status(400).json({ success: false, message: 'targetUserId is required' });
        }

        if (!/^[a-f0-9]+$/.test(wrappedFolderKey) || wrappedFolderKey.length < 128) {
            return res.status(400).json({ success: false, message: 'Invalid encryptedFolderKey format' });
        }

        if (normalizedRole !== 'viewer' && normalizedRole !== 'editor') {
            return res.status(400).json({ success: false, message: 'role must be viewer or editor' });
        }

        if (shareMessage.length > 500) {
            return res.status(400).json({ success: false, message: 'Share message exceeds 500 characters' });
        }

        if (String(recipientUserId) === String(ownerUserId)) {
            return res.status(400).json({ success: false, message: 'You cannot share with the folder owner' });
        }

        let parsedExpiry = null;
        try {
            parsedExpiry = parseShareValidity(validityExpiresAt);
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message });
        }

        const rootFolder = await Folder.findOne({ _id: id, userId: ownerUserId, isDeleted: false });
        if (!rootFolder) {
            return res.status(404).json({ success: false, message: 'Folder not found or unauthorized' });
        }

        const targetUser = await User.findById(recipientUserId).select('_id email isActive isDeleted publicKey');
        if (!targetUser || !targetUser.isActive || targetUser.isDeleted) {
            return res.status(404).json({ success: false, message: 'Target user not found or inactive' });
        }

        if (!targetUser.publicKey) {
            return res.status(409).json({ success: false, message: 'Target user has not initialized vault keys yet' });
        }

        const descendantFolderIds = await getDescendantFolderIds(ownerUserId, id);
        const foldersToShare = await Folder.find({
            _id: { $in: descendantFolderIds },
            userId: ownerUserId,
            isDeleted: false
        }).select('_id shares version');

        const now = new Date();
        const sharedFolderIds = [];
        const bulkOps = [];

        for (const folder of foldersToShare) {
            const nextShares = upsertFolderShareEntry(folder.shares, recipientUserId, {
                userId: recipientUserId,
                encryptedFolderKey: wrappedFolderKey,
                role: normalizedRole,
                sharedBy: String(actorUserId),
                sourceTeamId: null,
                message: shareMessage,
                validityExpiresAt: parsedExpiry,
                sharedAt: now,
                revokedAt: null
            });
            const nextVersion = Number(folder.version || 0) + 1;

            bulkOps.push({
                updateOne: {
                    filter: { _id: folder._id, userId: ownerUserId, isDeleted: false },
                    update: {
                        $set: { shares: nextShares, version: nextVersion }
                    }
                }
            });

            sharedFolderIds.push(String(folder._id));
        }

        if (bulkOps.length > 0) {
            await Folder.bulkWrite(bulkOps, { ordered: false });
        }

        const responsePayload = {
            success: true,
            message: 'Folder shared successfully',
            data: {
                folderId: String(rootFolder._id),
                targetUserId: recipientUserId,
                role: normalizedRole,
                validityExpiresAt: parsedExpiry || null,
                sharedFolderCount: sharedFolderIds.length,
                sharedFolderIds
            }
        };

        res.status(200).json(responsePayload);

        runAsyncSideEffect('shareFolder:emit-and-audit', async () => {
            const updatedFolders = sharedFolderIds.length
                ? await Folder.find({
                    _id: { $in: sharedFolderIds },
                    userId: ownerUserId,
                    isDeleted: false
                })
                : [];

            for (const folder of updatedFolders) {
                const folderPayload = folder.toObject();

                io.to(ownerUserId).emit('folderUpdated', folderPayload);
                if (isAdminMonitoring) {
                    io.to(String(actorUserId)).emit('folderUpdated', folderPayload);
                }
                io.to(recipientUserId).emit('folderUpdated', folderPayload);
            }

            await logAuditEvent({
                userId: ownerUserId,
                actorEmail: req.userEmail,
                entityType: 'folder',
                entityId: String(rootFolder._id),
                action: 'share',
                ip: req.ip,
                metadata: {
                    title: rootFolder.title,
                    ownerUserId,
                    actorUserId: String(actorUserId),
                    adminMonitored: isAdminMonitoring,
                    targetUserId: recipientUserId,
                    role: normalizedRole,
                    validityExpiresAt: parsedExpiry || null,
                    sharedFolderCount: sharedFolderIds.length,
                    sharedFolderIds
                }
            });
        });

        return;
    } catch (error) {
        console.error('Error sharing folder:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const shareFolderWithTeam = async (req, res) => {
    try {
        const { id } = req.params;
        const actorUserId = req.userId;
        const actorRole = req.userRole || 'user';
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || req.body?.ownerUserId || '').trim();
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId));
        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' });
        }
        if (!ensureAdminMonitoringEscrowVerification(req, res, isAdminMonitoring, 'share folders with a team as admin')) {
            return;
        }

        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId);

        const { teamId, memberEncryptedFolderKeys, role = 'viewer', validityExpiresAt, message } = req.body || {};
        const targetTeamId = String(teamId || '').trim();
        const normalizedRole = String(role || 'viewer').trim().toLowerCase();
        const shareMessage = String(message || '').trim();

        if (!targetTeamId) {
            return res.status(400).json({ success: false, message: 'teamId is required' });
        }

        if (normalizedRole !== 'viewer' && normalizedRole !== 'editor') {
            return res.status(400).json({ success: false, message: 'role must be viewer or editor' });
        }

        if (shareMessage.length > 500) {
            return res.status(400).json({ success: false, message: 'Share message exceeds 500 characters' });
        }

        let parsedKeys;
        try {
            parsedKeys = parseMemberEncryptedKeys(memberEncryptedFolderKeys);
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message });
        }

        let parsedExpiry = null;
        try {
            parsedExpiry = parseShareValidity(validityExpiresAt);
        } catch (validationError) {
            return res.status(400).json({ success: false, message: validationError.message });
        }

        const rootFolder = await Folder.findOne({ _id: id, userId: ownerUserId, isDeleted: false });
        if (!rootFolder) {
            return res.status(404).json({ success: false, message: 'Folder not found or unauthorized' });
        }

        const team = await Team.findOne({ _id: targetTeamId, isDeleted: false }).select('_id name members');
        if (!team) {
            return res.status(404).json({ success: false, message: 'Team not found' });
        }

        const membershipUserId = ownerUserId;
        const actorIsMember = (team.members || []).some((member) => String(member.userId) === String(membershipUserId));
        if (!actorIsMember) {
            return res.status(403).json({ success: false, message: 'Folder owner is not a member of this team' });
        }

        const teamMemberIds = new Set((team.members || []).map((member) => String(member.userId)));
        const ownerId = String(ownerUserId);
        const acceptedShares = parsedKeys.filter((entry) => teamMemberIds.has(entry.userId) && entry.userId !== ownerId);
        if (!acceptedShares.length) {
            return res.status(400).json({ success: false, message: 'No valid team recipients found in memberEncryptedFolderKeys' });
        }

        const activeUsers = await User.find({
            _id: { $in: acceptedShares.map((entry) => entry.userId) },
            isDeleted: false,
            isActive: true
        }).select('_id');
        const activeRecipientIds = new Set(activeUsers.map((user) => String(user._id)));

        const descendantFolderIds = await getDescendantFolderIds(ownerUserId, id);
        const foldersToShare = await Folder.find({
            _id: { $in: descendantFolderIds },
            userId: ownerUserId,
            isDeleted: false
        }).select('_id shares version');

        const now = new Date();
        const recipientIds = [...activeRecipientIds];
        const sharedFolderIds = [];
        const bulkOps = [];

        for (const folder of foldersToShare) {
            let nextShares = Array.isArray(folder.shares)
                ? folder.shares.filter((share) => {
                    const shareUserId = String(share?.userId || '');
                    if (!activeRecipientIds.has(shareUserId)) return true;
                    return Boolean(share?.revokedAt);
                })
                : [];

            acceptedShares.forEach((entry) => {
                if (!activeRecipientIds.has(entry.userId)) return;
                nextShares.push({
                    userId: entry.userId,
                    encryptedFolderKey: entry.encryptedFolderKey,
                    role: normalizedRole,
                    sharedBy: String(actorUserId),
                    sourceTeamId: targetTeamId,
                    message: shareMessage,
                    validityExpiresAt: parsedExpiry,
                    sharedAt: now,
                    revokedAt: null
                });
            });

            const nextVersion = Number(folder.version || 0) + 1;
            bulkOps.push({
                updateOne: {
                    filter: { _id: folder._id, userId: ownerUserId, isDeleted: false },
                    update: {
                        $set: { shares: nextShares, version: nextVersion }
                    }
                }
            });

            sharedFolderIds.push(String(folder._id));
        }

        if (bulkOps.length > 0) {
            await Folder.bulkWrite(bulkOps, { ordered: false });
        }

        const responsePayload = {
            success: true,
            message: 'Folder shared with team successfully',
            data: {
                folderId: String(rootFolder._id),
                teamId: targetTeamId,
                role: normalizedRole,
                sharedCount: activeRecipientIds.size,
                validityExpiresAt: parsedExpiry || null,
                sharedFolderCount: sharedFolderIds.length,
                sharedFolderIds
            }
        };

        res.status(200).json(responsePayload);

        runAsyncSideEffect('shareFolderWithTeam:emit-and-audit', async () => {
            const updatedFolders = sharedFolderIds.length
                ? await Folder.find({
                    _id: { $in: sharedFolderIds },
                    userId: ownerUserId,
                    isDeleted: false
                })
                : [];

            for (const folder of updatedFolders) {
                const folderPayload = folder.toObject();

                io.to(ownerUserId).emit('folderUpdated', folderPayload);
                if (isAdminMonitoring) {
                    io.to(String(actorUserId)).emit('folderUpdated', folderPayload);
                }
                recipientIds.forEach((recipientUserId) => {
                    io.to(recipientUserId).emit('folderUpdated', folderPayload);
                });
            }

            await logAuditEvent({
                userId: ownerUserId,
                actorEmail: req.userEmail,
                entityType: 'folder',
                entityId: String(rootFolder._id),
                action: 'share_team',
                ip: req.ip,
                metadata: {
                    title: rootFolder.title,
                    ownerUserId,
                    actorUserId: String(actorUserId),
                    adminMonitored: isAdminMonitoring,
                    teamId: targetTeamId,
                    teamName: team.name,
                    role: normalizedRole,
                    recipientCount: activeRecipientIds.size,
                    validityExpiresAt: parsedExpiry || null,
                    sharedFolderCount: sharedFolderIds.length,
                    sharedFolderIds
                }
            });
        });

        return;
    } catch (error) {
        console.error('Error sharing folder with team:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const getFolderAccessList = async (req, res) => {
    try {
        const { id } = req.params;
        const actorUserId = req.userId;
        const actorRole = req.userRole || 'user';
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || '').trim();
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId));

        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' });
        }
        if (!ensureAdminMonitoringEscrowVerification(req, res, isAdminMonitoring, 'view folder access as admin')) {
            return;
        }

        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId);

        const folder = await Folder.findOne({ _id: id, userId: ownerUserId, isDeleted: false }).select('title shares');
        if (!folder) {
            return res.status(404).json({ success: false, message: 'Folder not found or unauthorized' });
        }

        const now = Date.now();
        const activeShares = Array.isArray(folder.shares)
            ? folder.shares.filter((share) => isShareActive(share, now))
            : [];

        const recipientIds = [...new Set(activeShares.map((share) => String(share.userId)).filter(Boolean))];
        const sourceTeamIds = [...new Set(activeShares.map((share) => String(share.sourceTeamId || '')).filter(Boolean))];

        const recipients = recipientIds.length
            ? await User.find({ _id: { $in: recipientIds } }).select('_id firstname lastname email isActive isDeleted')
            : [];
        const teams = sourceTeamIds.length
            ? await Team.find({ _id: { $in: sourceTeamIds }, isDeleted: false }).select('_id name')
            : [];

        const userMap = new Map(recipients.map((user) => [String(user._id), user]));
        const teamMap = new Map(teams.map((team) => [String(team._id), String(team.name || '')]));

        const accessList = activeShares
            .map((share) => {
                const recipient = userMap.get(String(share.userId));
                if (!recipient || !recipient.isActive || recipient.isDeleted) {
                    return null;
                }

                return {
                    userId: String(share.userId),
                    role: String(share.role || 'viewer'),
                    name: `${String(recipient.firstname || '').trim()} ${String(recipient.lastname || '').trim()}`.trim() || String(recipient.email || '').toLowerCase(),
                    email: String(recipient.email || '').toLowerCase(),
                    sharedAt: share.sharedAt || null,
                    validityExpiresAt: share.validityExpiresAt || null,
                    message: share.message || '',
                    sourceTeamId: share.sourceTeamId ? String(share.sourceTeamId) : null,
                    sourceTeamName: share.sourceTeamId ? (teamMap.get(String(share.sourceTeamId)) || '') : ''
                };
            })
            .filter(Boolean)
            .sort((a, b) => new Date(b.sharedAt || 0) - new Date(a.sharedAt || 0));

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: {
                folderId: String(id),
                title: folder.title,
                recipients: accessList
            }
        });
    } catch (error) {
        console.error('Error loading folder access list:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const revokeFolderAccess = async (req, res) => {
    try {
        const { id, targetUserId } = req.params;
        const actorUserId = req.userId;
        const actorRole = req.userRole || 'user';
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const requestedOwnerUserId = String(req.query?.ownerUserId || '').trim();
        const isAdminMonitoring = Boolean(requestedOwnerUserId && requestedOwnerUserId !== String(actorUserId));

        if (isAdminMonitoring && actorRole !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden: Admin access required' });
        }
        if (!ensureAdminMonitoringEscrowVerification(req, res, isAdminMonitoring, 'revoke folder access as admin')) {
            return;
        }

        const ownerUserId = isAdminMonitoring ? requestedOwnerUserId : String(actorUserId);

        const rootFolder = await Folder.findOne({ _id: id, userId: ownerUserId, isDeleted: false });
        if (!rootFolder) {
            return res.status(404).json({ success: false, message: 'Folder not found or unauthorized' });
        }

        const recipientUserId = String(targetUserId || '').trim();
        if (!recipientUserId) {
            return res.status(400).json({ success: false, message: 'targetUserId is required' });
        }

        const descendantFolderIds = await getDescendantFolderIds(ownerUserId, id);
        if (!descendantFolderIds.length) {
            return res.status(404).json({ success: false, message: 'Folder not found or unauthorized' });
        }

        const nowMs = Date.now();
        const nowDate = new Date();

        const foldersWithActiveShare = await Folder.find({
            _id: { $in: descendantFolderIds },
            userId: ownerUserId,
            isDeleted: false,
            shares: {
                $elemMatch: {
                    userId: recipientUserId,
                    revokedAt: null,
                    $or: [
                        { validityExpiresAt: null },
                        { validityExpiresAt: { $gt: nowDate } }
                    ]
                }
            }
        }).select('_id shares version');

        if (!foldersWithActiveShare.length) {
            return res.status(404).json({ success: false, message: 'Active shared access not found for target user' });
        }

        const revokedAt = new Date();

        const folderBulkOps = [];
        const affectedFolderIds = [];
        for (const folder of foldersWithActiveShare) {
            const nextShares = Array.isArray(folder.shares)
                ? folder.shares.map((share) => {
                    if (String(share?.userId || '') === recipientUserId && isShareActive(share, nowMs)) {
                        return {
                            ...share.toObject(),
                            revokedAt
                        };
                    }
                    return share;
                })
                : [];

            folderBulkOps.push({
                updateOne: {
                    filter: { _id: folder._id, userId: ownerUserId, isDeleted: false },
                    update: {
                        $set: {
                            shares: nextShares,
                            version: Number(folder.version || 0) + 1
                        }
                    }
                }
            });
            affectedFolderIds.push(String(folder._id));
        }

        if (folderBulkOps.length > 0) {
            await Folder.bulkWrite(folderBulkOps, { ordered: false });
        }

        const passwordsWithActiveShare = await Password.find({
            userId: ownerUserId,
            isDeleted: false,
            folder: { $in: descendantFolderIds },
            shares: {
                $elemMatch: {
                    userId: recipientUserId,
                    revokedAt: null,
                    $or: [
                        { validityExpiresAt: null },
                        { validityExpiresAt: { $gt: nowDate } }
                    ]
                }
            }
        }).select('_id shares version');

        const passwordBulkOps = [];
        const affectedPasswordIds = [];
        for (const passwordDoc of passwordsWithActiveShare) {
            const nextShares = Array.isArray(passwordDoc.shares)
                ? passwordDoc.shares.map((share) => {
                    if (String(share?.userId || '') === recipientUserId && isShareActive(share, nowMs)) {
                        return {
                            ...share.toObject(),
                            revokedAt
                        };
                    }
                    return share;
                })
                : [];

            passwordBulkOps.push({
                updateOne: {
                    filter: { _id: passwordDoc._id, userId: ownerUserId, isDeleted: false },
                    update: {
                        $set: {
                            shares: nextShares,
                            version: Number(passwordDoc.version || 0) + 1
                        }
                    }
                }
            });
            affectedPasswordIds.push(String(passwordDoc._id));
        }

        if (passwordBulkOps.length > 0) {
            await Password.bulkWrite(passwordBulkOps, { ordered: false });
        }

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail: req.userEmail,
            entityType: 'folder',
            entityId: String(rootFolder._id),
            action: 'revoke_share_access',
            ip: req.ip,
            metadata: {
                title: rootFolder.title,
                ownerUserId: String(ownerUserId),
                targetUserId: recipientUserId,
                revokedAt,
                adminMonitored: isAdminMonitoring,
                revokedFolderCount: affectedFolderIds.length,
                revokedPasswordCount: affectedPasswordIds.length
            }
        });

        affectedFolderIds.forEach((folderId) => {
            io.to(String(ownerUserId)).emit('folderUpdated', { _id: folderId });
            io.to(recipientUserId).emit('folderDeleted', folderId);
        });

        affectedPasswordIds.forEach((passwordId) => {
            io.to(recipientUserId).emit('passwordDeleted', { id: passwordId, userId: recipientUserId });
        });

        return res.status(200).json({
            success: true,
            message: 'Folder access revoked successfully',
            data: {
                folderId: String(rootFolder._id),
                targetUserId: recipientUserId,
                revokedAt,
                revokedFolderCount: affectedFolderIds.length,
                revokedPasswordCount: affectedPasswordIds.length
            }
        });
    } catch (error) {
        console.error('Error revoking folder access:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};
