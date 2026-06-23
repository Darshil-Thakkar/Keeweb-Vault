import mongoose from 'mongoose';

const signupEmailVerificationSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true,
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

signupEmailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
signupEmailVerificationSchema.index({ email: 1, isConsumed: 1, createdAt: -1 });

const SignupEmailVerification = mongoose.model('signupEmailVerifications', signupEmailVerificationSchema);

export default SignupEmailVerification;
