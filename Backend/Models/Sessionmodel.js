import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'users',
        required: true,
        index: true
    },
    refreshTokenHash: {
        type: String,
        required: true,
        index: true
    },
    userAgent: {
        type: String,
        default: null,
        trim: true
    },
    ipAddress: {
        type: String,
        default: null,
        trim: true
    },
    isRevoked: {
        type: Boolean,
        default: false,
        index: true
    },
    revokedAt: {
        type: Date,
        default: null
    },
    lastUsedAt: {
        type: Date,
        default: Date.now
    }
}, {
    timestamps: true
});

sessionSchema.index({ userId: 1, isRevoked: 1, createdAt: -1 });

const Session = mongoose.model('sessions', sessionSchema);

export default Session;
