import express from 'express';
import rateLimit from 'express-rate-limit';
import { requireNotSharedOnlyRecipient } from '../Middleware/auth.js';
import {
    createTeam,
    getTeams,
    getTeamMembers,
    addTeamMember,
    validateTeamMemberEmail,
    removeTeamMember,
    updateTeam,
    deleteTeam
} from '../Controllers/Teamcontroller.js';

const router = express.Router();

const teamOpsLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 250,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many team operations. Please try again shortly.' },
    keyGenerator: (req) => req.userId || req.ip
});

router.post('/create', teamOpsLimiter, requireNotSharedOnlyRecipient, createTeam);
router.get('/get', getTeams);
router.get('/members/:id', getTeamMembers);
router.get('/member-lookup', teamOpsLimiter, validateTeamMemberEmail);
router.patch('/update/:id', teamOpsLimiter, requireNotSharedOnlyRecipient, updateTeam);
router.delete('/delete/:id', teamOpsLimiter, requireNotSharedOnlyRecipient, deleteTeam);
router.post('/member/:id', teamOpsLimiter, requireNotSharedOnlyRecipient, addTeamMember);
router.delete('/member/:id/:memberUserId', teamOpsLimiter, requireNotSharedOnlyRecipient, removeTeamMember);

export default router;
