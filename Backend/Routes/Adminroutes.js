import express from 'express';
import rateLimit from 'express-rate-limit';
import {
    createUserAdmin,
    listUsersAdmin,
    getUserInfoAdmin,
    updateUserAdmin,
    updateUserStatusAdmin,
    resetMasterPasswordStateAdmin,
    recoverUserPasswordKeysAdmin,
    softDeleteUserAdmin,
    listUserPasswordsAdmin,
    getUserPasswordAdmin,
    logUserPasswordViewAdmin,
    createUserPasswordAdmin,
    createUserPasswordDecryptedAdmin,
    listUserTrashAdmin,
    updateUserPasswordAdmin,
    deleteUserPasswordAdmin,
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
    getGlobalAuditLogsAdmin,
    exportGlobalAuditLogsAdmin,
    getAnalyticsAdmin
} from '../Controllers/Admincontroller.js';
import { requireAuth, requireRole } from '../Middleware/auth.js';

const router = express.Router();

const adminGeneralLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    message: 'Too many admin requests, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
});

const adminStrictLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: 'Too many highly sensitive admin requests, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
});

router.use(requireAuth, requireRole('admin'));
router.use(adminGeneralLimiter);

router.get('/escrow-status', getEscrowStatusAdmin);

router.post('/users', createUserAdmin);
router.get('/users', listUsersAdmin);
router.get('/users/:userId', getUserInfoAdmin);
router.patch('/users/:userId', updateUserAdmin);
router.patch('/users/:userId/status', updateUserStatusAdmin);
router.post('/users/:userId/reset-master-password-state', resetMasterPasswordStateAdmin);
router.post('/users/:userId/recover-password-keys', recoverUserPasswordKeysAdmin);
router.delete('/users/:userId', softDeleteUserAdmin);

router.get('/users/:userId/passwords', listUserPasswordsAdmin);
router.post('/users/:userId/passwords', createUserPasswordAdmin);
router.post('/users/:userId/passwords/decrypted', createUserPasswordDecryptedAdmin);
router.get('/users/:userId/passwords/trash', listUserTrashAdmin);
router.get('/users/:userId/passwords/:passwordId', getUserPasswordAdmin);
router.post('/users/:userId/passwords/:passwordId/view', logUserPasswordViewAdmin);
router.patch('/users/:userId/passwords/:passwordId', updateUserPasswordAdmin);
router.delete('/users/:userId/passwords/:passwordId', deleteUserPasswordAdmin);
router.post('/users/:userId/passwords/:passwordId/share', shareUserPasswordAdmin);
router.patch('/users/:userId/passwords/:passwordId/restore', restoreUserPasswordAdmin);
router.delete('/users/:userId/passwords/:passwordId/permanent-delete', permanentDeleteUserPasswordAdmin);
router.post('/users/:userId/passwords/:passwordId/decrypt', adminStrictLimiter, decryptUserPasswordAdmin);
router.patch('/users/:userId/passwords/:passwordId/decrypted', updateUserPasswordDecryptedAdmin);
router.post('/users/:userId/passwords/:passwordId/attachments/upload-base64', uploadUserPasswordAttachmentBase64Admin);
router.get('/users/:userId/passwords/:passwordId/attachments/:attachmentId', getUserPasswordAttachmentAdmin);
router.delete('/users/:userId/passwords/:passwordId/attachments/:attachmentId', deleteUserPasswordAttachmentAdmin);

router.get('/users/:userId/folders', listUserFoldersAdmin);
router.post('/users/:userId/folders', createUserFolderAdmin);
router.get('/users/:userId/folders/:folderId', getUserFolderAdmin);
router.patch('/users/:userId/folders/:folderId', updateUserFolderAdmin);
router.delete('/users/:userId/folders/:folderId', deleteUserFolderAdmin);

// Tag routes (RESTful — canonical set only)
router.get('/users/:userId/tags', listUserTagsAdmin);
router.get('/users/:userId/tags/:tagId', getUserTagAdmin);
router.post('/users/:userId/tags', createUserTagAdmin);
router.patch('/users/:userId/tags/:tagId', updateUserTagAdmin);
router.delete('/users/:userId/tags/:tagId', deleteUserTagAdmin);


router.get('/audit-logs', getGlobalAuditLogsAdmin);
router.get('/audit-logs/export', adminStrictLimiter, exportGlobalAuditLogsAdmin);
router.get('/analytics', getAnalyticsAdmin);

export default router;
