import mongoose from "mongoose";

const tagSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true,
        index: true
    },
    title: {
        type: String,
        required: true,
        trim: true
    },
    deletedAt: {
        type: Date,
        default: null
    },
    isDeleted: {
        type: Boolean,
        default: false,
        index: true
    },
    version: { type: Number, default: 1 }
}, { timestamps: true });

// Ensure unique tag names per user for non-deleted tags
tagSchema.index({ userId: 1, title: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

const Tag = mongoose.model("Tag", tagSchema);

export default Tag;