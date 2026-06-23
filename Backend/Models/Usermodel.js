import mongoose from 'mongoose';

const getTrimmedOrEmpty = (value) => (typeof value === 'string' ? value.trim() : '');

const assertVaultKeyMaterialInvariant = (candidate) => {
    const publicKey = getTrimmedOrEmpty(candidate?.publicKey);
    const encryptedPrivateKey = getTrimmedOrEmpty(candidate?.encryptedPrivateKey);
    const hasPublicKey = Boolean(publicKey);
    const hasEncryptedPrivateKey = Boolean(encryptedPrivateKey);

    if (hasPublicKey !== hasEncryptedPrivateKey) {
        throw new Error('publicKey and encryptedPrivateKey must be provided together');
    }

    const isDeleted = Boolean(candidate?.isDeleted);
    const masterPasswordHash = getTrimmedOrEmpty(candidate?.masterPasswordHash);
    const requiresVaultKeyPair = !isDeleted && masterPasswordHash && masterPasswordHash !== 'PENDING_SETUP';

    if (requiresVaultKeyPair && (!hasPublicKey || !hasEncryptedPrivateKey)) {
        throw new Error('publicKey and encryptedPrivateKey are required once master password is set');
    }
};

const userSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true,
        match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    },
    passwordHash: {
        type: String,
        required: true,
        select: false,
        minlength: 60 // bcrypt hash length
    },
    refreshToken: {
        type: String,
        // Stores SHA-256 hash of refresh token, not plaintext token
        select: false,
        default: null
    },
    sessionVersion: {
        type: Number,
        default: 0,
        min: 0
    },
    isEmailVerified: {
        type: Boolean,
        default: false
    },
    firstname: {
        type: String,
        required: true,
        trim: true
    },
    lastname: {
        type: String,
        required: true,
        trim: true
    },
    gender: {
        type: String,
        required: false,
        trim: true
    },
    mobile: {
        type: String,
        required: false,
        trim: true
    },
    imageUrl: {
        type: String,
        required: false,
        trim: true
    },
    profileImageFile: {
        type: String,
        required: false,
        trim: true,
        default: null
    },
    masterPasswordHash: {
        type: String,
        select: false,
        default: 'PENDING_SETUP',
        trim: true
    },
    masterPasswordSalt: {
        type: String,
        default: null,
        trim: true
    },
    publicKey: {
        type: String,
        default: null,
        // RSA Public Key used for peer-to-peer sharing
    },
    encryptedPrivateKey: {
        type: String,
        default: null,
        // RSA Private Key wrapped with User's Master Password Symmetric Key
    },
    adminVaultKeyId: {
        type: String,
        default: null,
        // Tracks the last HSM Admin Key ID this user's vault was fully synced against
    },
    inactivityTimeout: {
        type: Number,
        default: 5,
        min: 1
    },
    lastLogin: {
        type: Date,
        default: null
    },
    failedLoginAttempts: {
        type: Number,
        default: 0,
        min: 0
    },
    lastFailedLoginAt: {
        type: Date,
        default: null
    },
    lockUntil: {
        type: Date,
        default: null
    },
    isActive: {
        type: Boolean,
        default: true
    },
    role: {
        type: String,
        enum: ['user', 'admin'],
        default: 'user',
        index: true
    },
    isDeleted: {
        type: Boolean,
        default: false,
        index: true
    },
    deletedAt: {
        type: Date,
        default: null
    },
    deletedBy: {
        type: String,
        default: null
    },
    version: {
        type: Number,
        default: 1
    }
}, {
    timestamps: true
});

// Index for email for faster lookups
userSchema.index({ email: 1 });

// Index for refresh token for token validation
userSchema.index({ refreshToken: 1 }, { sparse: true });

// Enforce a single non-deleted admin account at any time.
userSchema.index(
    { role: 1 },
    {
        unique: true,
        partialFilterExpression: { role: 'admin', isDeleted: false },
        name: 'single_active_admin_role'
    }
);

userSchema.pre('save', function (next) {
    try {
        assertVaultKeyMaterialInvariant(this);
        next();
    } catch (error) {
        next(error);
    }
});

userSchema.pre('findOneAndUpdate', async function (next) {
    try {
        const update = this.getUpdate() || {};
        const current = await this.model.findOne(this.getQuery()).select('publicKey encryptedPrivateKey +masterPasswordHash isDeleted');
        if (!current) {
            return next();
        }

        const candidate = {
            publicKey: current.publicKey,
            encryptedPrivateKey: current.encryptedPrivateKey,
            masterPasswordHash: current.masterPasswordHash,
            isDeleted: current.isDeleted
        };

        const setOps = update.$set || {};
        if (Object.prototype.hasOwnProperty.call(setOps, 'publicKey')) candidate.publicKey = setOps.publicKey;
        if (Object.prototype.hasOwnProperty.call(setOps, 'encryptedPrivateKey')) candidate.encryptedPrivateKey = setOps.encryptedPrivateKey;
        if (Object.prototype.hasOwnProperty.call(setOps, 'masterPasswordHash')) candidate.masterPasswordHash = setOps.masterPasswordHash;
        if (Object.prototype.hasOwnProperty.call(setOps, 'isDeleted')) candidate.isDeleted = setOps.isDeleted;

        if (Object.prototype.hasOwnProperty.call(update, 'publicKey')) candidate.publicKey = update.publicKey;
        if (Object.prototype.hasOwnProperty.call(update, 'encryptedPrivateKey')) candidate.encryptedPrivateKey = update.encryptedPrivateKey;
        if (Object.prototype.hasOwnProperty.call(update, 'masterPasswordHash')) candidate.masterPasswordHash = update.masterPasswordHash;
        if (Object.prototype.hasOwnProperty.call(update, 'isDeleted')) candidate.isDeleted = update.isDeleted;

        const unsetOps = update.$unset || {};
        if (Object.prototype.hasOwnProperty.call(unsetOps, 'publicKey')) candidate.publicKey = null;
        if (Object.prototype.hasOwnProperty.call(unsetOps, 'encryptedPrivateKey')) candidate.encryptedPrivateKey = null;

        assertVaultKeyMaterialInvariant(candidate);
        next();
    } catch (error) {
        next(error);
    }
});

const User = mongoose.model("users", userSchema);

// Clean up old indexes from previous versions (migration)
const cleanupOldIndexes = async () => {
    try {
        const indexes = await User.collection.getIndexes();
        if (indexes.userId_1) {
            console.log('Dropping old userId index...');
            await User.collection.dropIndex('userId_1');
            console.log('Old userId index dropped successfully');
        }
    } catch (error) {
        // Index might not exist, which is fine
        if (error.message && (error.message.includes('index not found') || error.message.includes('ns does not exist'))) {
            console.log('Old userId index not found (already dropped)');
        } else {
            console.error('Error cleaning up old indexes:', error.message);
        }
    }
};

// Run cleanup on model load
cleanupOldIndexes();

export default User;