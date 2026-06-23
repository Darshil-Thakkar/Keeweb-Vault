import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { requireNotSharedOnlyRecipient } from '../Middleware/auth.js';
import {
	createPassword,
	getPasswords,
	logPasswordView,
	updatePassword,
	deletePassword,
	getTrash,
	restorePassword,
	permanentDeletePassword,
	uploadAttachment,
	getAttachment,
	deleteAttachment,
	parseTotpSource,
	sharePassword,
	sharePasswordWithTeam,
	getPasswordAccessList,
	revokePasswordAccess,
	reEscrowPasswords
} from '../Controllers/Passwordcontroller.js';

const router = express.Router();
const MAX_ATTACHMENT_FILE_BYTES = Number(process.env.MAX_ATTACHMENT_FILE_BYTES || 1048576);
const totpUpload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: MAX_ATTACHMENT_FILE_BYTES }
});

const sensitiveOpsLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	max: 500,
	standardHeaders: true,
	legacyHeaders: false,
	message: { success: false, message: 'Too many sensitive requests. Please try again shortly.' },
	keyGenerator: (req) => req.userId || req.ip
});

// Route to create a new password
router.post('/create', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, createPassword);

// Route to get all passwords for the user
router.get('/get', getPasswords);

// Route to log a single password view event (drawer open)
router.post('/view/:id', sensitiveOpsLimiter, logPasswordView);

// Route to update a password
router.patch('/update/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, updatePassword);

// Route to share a password with another user
router.post('/share/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, sharePassword);

// Route to share a password with a team (per-member wrapped keys)
router.post('/share-team/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, sharePasswordWithTeam);

// Route to list active recipients who currently have access to a password
router.get('/access/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, getPasswordAccessList);

// Route to revoke access for a specific recipient
router.delete('/access/:id/:targetUserId', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, revokePasswordAccess);

// Route to delete a password
router.delete('/delete/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, deletePassword);

// Route to get trash items
router.get('/trash', getTrash);

// Route to restore a password
router.patch('/restore/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, restorePassword);

// Route to permanently delete a password
router.delete('/permanent-delete/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, permanentDeletePassword);

// Route to upload an attachment via base64 payload
router.post('/upload-base64/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, uploadAttachment);

// Route to get an attachment
router.get('/attachment/:id/:attachmentId', getAttachment);

// Route to delete an attachment
router.delete('/attachment/:id/:attachmentId', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, deleteAttachment);

// Parse TOTP from pasted input or uploaded file/image (QR).
router.post('/totp/parse', sensitiveOpsLimiter, totpUpload.single('file'), parseTotpSource);

// Route to batch update encrypted keys for escrow after a key rotation
router.post('/re-escrow', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, reEscrowPasswords);

export default router;