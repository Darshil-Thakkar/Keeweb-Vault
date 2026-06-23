import Tag from '../Models/Tagmodel.js';
import Password from '../Models/Passwordmodel.js';
import { io } from '../app.js';
import { logAuditEvent } from '../services/audit.js';

export const createTag = async (req, res) => {
    try {
        const { title } = req.body;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        if (!title) {
            return res.status(400).json({ success: false, message: 'Title is required' });
        }

        const newTag = new Tag({
            userId,
            title,
            version: 1 // Initialize version for concurrency control
        });

        await newTag.save();

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'tag',
            entityId: newTag._id,
            action: 'create',
            ip: req.ip,
            metadata: {
                title: newTag.title
            }
        });

        io.to(userId).emit('tagCreated', newTag);
        io.to('admins').emit('tagCreated', newTag);

        res.status(201).json({ success: true, data: newTag });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: "Tag with this name already exists" });
        }
        res.status(500).json({ success: false, message: error.message });
    }
};

export const getTags = async (req, res) => {
    try {
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }
        const tags = await Tag.find({ userId }).sort({ title: 1 });
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.status(200).json({ success: true, data: tags });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

export const updateTag = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const { version, title } = req.body;

        if (title !== undefined && !title.trim()) {
            return res.status(400).json({ success: false, message: 'Title cannot be empty' });
        }

        const updateData = {};
        if (title) updateData.title = title;

        let updatedTag;

        if (version !== undefined) {
            // Optimistic Locking: Only update if version matches
            const query = { _id: id, userId, version: Number(version) };
            const updateOp = { ...updateData, $inc: { version: 1 } };

            updatedTag = await Tag.findOneAndUpdate(query, updateOp, { new: true });

            if (!updatedTag) {
                // Check if document exists to distinguish between 404 and 409
                const currentDoc = await Tag.findOne({ _id: id, userId });
                if (!currentDoc) return res.status(404).json({ success: false, message: "Tag not found" });
                
                return res.status(409).json({ success: false, message: 'Conflict detected. The tag has been modified by another session.', serverData: currentDoc });
            }
        } else {
            // Fallback: Last-Write-Wins if no version provided
            updatedTag = await Tag.findOneAndUpdate({ _id: id, userId }, updateData, { new: true });
            if (!updatedTag) return res.status(404).json({ success: false, message: "Tag not found" });
        }

        io.to(userId).emit('tagUpdated', updatedTag);
        io.to('admins').emit('tagUpdated', updatedTag);

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'tag',
            entityId: updatedTag._id,
            action: 'update',
            ip: req.ip,
            metadata: {
                title: updatedTag.title,
                usedVersionCheck: version !== undefined
            }
        });

        res.status(200).json({ success: true, data: updatedTag });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: "Tag with this name already exists" });
        }
        res.status(500).json({ success: false, message: error.message });
    }
};

export const deleteTag = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId; // Placeholder: Replace with your authentication logic
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const tag = await Tag.findOneAndDelete({ _id: id, userId });

        if (!tag) {
            return res.status(404).json({ success: false, message: "Tag not found" });
        }

        await Password.updateMany(
            { userId, tags: tag._id },
            { $pull: { tags: tag._id }, $inc: { version: 1 } }
        );

        await logAuditEvent({
            userId,
            actorEmail: req.userEmail,
            entityType: 'tag',
            entityId: tag._id,
            action: 'delete',
            ip: req.ip,
            metadata: {
                title: tag.title
            }
        });

        io.to(userId).emit('tagDeleted', id);
        io.to('admins').emit('tagDeleted', id);

        res.status(200).json({ success: true, message: "Tag deleted successfully" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};