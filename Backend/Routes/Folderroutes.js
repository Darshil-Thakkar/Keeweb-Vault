import express from 'express';
import rateLimit from 'express-rate-limit';
import { requireNotSharedOnlyRecipient } from '../Middleware/auth.js';
import {
	createFolder,
	getFolders,
	updateFolder,
	deleteFolder,
	shareFolder,
	shareFolderWithTeam,
	getFolderAccessList,
	revokeFolderAccess
} from '../Controllers/Foldercontroller.js';

const router = express.Router();

const sensitiveOpsLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	max: 500,
	standardHeaders: true,
	legacyHeaders: false,
	message: { success: false, message: 'Too many folder changes. Please try again shortly.' },
	keyGenerator: (req) => req.userId || req.ip
});

// Route to create a new folder
router.post('/create', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, createFolder);

// Route to get all folders for the user
router.get('/get', getFolders);

// Route to update a folder
router.patch('/update/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, updateFolder);

// Route to share folder with one user
router.post('/share/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, shareFolder);

// Route to share folder with a team
router.post('/share-team/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, shareFolderWithTeam);

// Route to list active shared access on owned folder
router.get('/access/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, getFolderAccessList);

// Route to revoke one recipient access
router.delete('/access/:id/:targetUserId', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, revokeFolderAccess);

// Route to delete a folder
router.delete('/delete/:id', sensitiveOpsLimiter, requireNotSharedOnlyRecipient, deleteFolder);

export default router;