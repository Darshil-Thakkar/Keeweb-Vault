import express from 'express';
import { requireNotSharedOnlyRecipient } from '../Middleware/auth.js';
import { createTag, getTags, updateTag, deleteTag } from '../Controllers/Tagcontroller.js';
import rateLimit from 'express-rate-limit';

const router = express.Router();

const tagLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	max: 250,
	message: 'Too many tag requests, please try again later',
	standardHeaders: true,
	legacyHeaders: false,
});

router.use(tagLimiter);

// Route to create a new tag
router.post('/create', requireNotSharedOnlyRecipient, createTag);

// Route to get all tags for the user
router.get('/get', getTags);

// Route to update a tag
router.patch('/update/:id', requireNotSharedOnlyRecipient, updateTag);

// Route to delete a tag
router.delete('/delete/:id', requireNotSharedOnlyRecipient, deleteTag);

export default router;