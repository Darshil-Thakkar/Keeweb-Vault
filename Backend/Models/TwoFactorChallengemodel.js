import mongoose from 'mongoose';

const twoFactorChallengeSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'users',
        required: true,
        index: true
    },
    purpose: {
        type: String,
        enum: ['login', 'password_reset'],
        default: 'login',
        index: true
    },
    challengeTokenHash: {
        type: String,
        required: true,
        unique: true,
        select: false
    },
    codeHash: {
        type: String,
        required: true,
        select: false
    },
    delivery: {
        email: {
            target: { type: String, default: null, trim: true },
            sent: { type: Boolean, default: false }
        },
        sms: {
            target: { type: String, default: null, trim: true },
            sent: { type: Boolean, default: false }
        }
    },
    maxAttempts: {
        type: Number,
        default: 5,
        min: 1,
        max: 10
    },
    attemptsUsed: {
        type: Number,
        default: 0,
        min: 0
    },
    maxResends: {
        type: Number,
        default: 3,
        min: 0,
        max: 10
    },
    resendCount: {
        type: Number,
        default: 0,
        min: 0
    },
    lastSentAt: {
        type: Date,
        default: Date.now
    },
    expiresAt: {
        type: Date,
        required: true,
        index: true
    },
    consumedAt: {
        type: Date,
        default: null
    },
    isConsumed: {
        type: Boolean,
        default: false,
        index: true
    },
    ipAddress: {
        type: String,
        default: null,
        trim: true
    },
    userAgent: {
        type: String,
        default: null,
        trim: true
    }
}, {
    timestamps: true
});

twoFactorChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
twoFactorChallengeSchema.index({ userId: 1, purpose: 1, isConsumed: 1, createdAt: -1 });

const TwoFactorChallenge = mongoose.model('twoFactorChallenges', twoFactorChallengeSchema);

export default TwoFactorChallenge;
