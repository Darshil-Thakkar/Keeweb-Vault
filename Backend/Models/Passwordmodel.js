import mongoose from 'mongoose';

const customFieldSchema = new mongoose.Schema({
    label: { type: String },
    value: { type: mongoose.Schema.Types.Mixed },
    type: { type: String, default: 'text' } // text, totp, file
}, { _id: false });

const attachmentSchema = new mongoose.Schema({
    filename: { type: String, required: true },
    path: { type: String, required: true },
    mimetype: String,
    size: Number,
    uploadedAt: { type: Date, default: Date.now }
});

const shareSchema = new mongoose.Schema({
    userId: { type: String, required: true, index: true },
    encryptedKey: { type: String, required: true },
    sharedBy: { type: String, required: true },
    sourceTeamId: { type: String, default: null },
    message: { type: String, default: '' },
    validityExpiresAt: { type: Date, default: null },
    sharedAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null }
}, { _id: false });

const passwordSchema = new mongoose.Schema({
    userId: { 
        type: String, 
        required: true, 
        index: true 
    },
    title: { 
        type: String, 
        required: true,
        trim: true,
        // Title is indexed for searching but stored plaintext
        // Password data is encrypted client-side
    },
    // ⭐ ZERO-KNOWLEDGE: These are encrypted by client before sending to server
    //    Server stores gibberish - cannot be decrypted on server
    encryptedData: {
        type: String,
        required: true,
        // Format: Contains encrypted JSON with username, password, url, remarks, customFields, totpSecret
    },
    iv: {
        type: String,
        required: true,
        // Initialization Vector for AES-256-GCM encryption (hex encoded)
    },
    authTag: {
        type: String,
        required: true,
        // Authentication tag for GCM mode (prevents tampering)
    },
    // Escrow architecture: Encrypted data key for user and for escrow admin
    encryptedKeyForUser: {
        type: String,
        required: true
    },
    encryptedKeyForEscrow: {
        type: String,
        required: false
    },
    escrowKeyId: {
        type: String,
        default: null
    },
    // Indicates user-encrypted payload is stale and should be re-synced from admin edit.
    syncRequired: {
        type: Boolean,
        default: false
    },
    syncFromEscrowAt: {
        type: Date,
        default: null
    },
    folder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Folder'
    },
    tags: [{ 
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Tag'
    }],
    icon: { 
        type: String, 
        default: 'lock' 
    },
    color: { 
        type: String, 
        default: '#2196f3' 
    },
    customFields: [customFieldSchema],
    attachments: [attachmentSchema],
    shares: [shareSchema],
    isFavorite: { 
        type: Boolean, 
        default: false 
    },
    isDeleted: { 
        type: Boolean, 
        default: false 
    },
    deletedAt: { 
        type: Date 
    },
    // (Escrow) No shares array needed
    version: { type: Number, default: 1 }
}, { timestamps: true });

passwordSchema.index({ 'shares.userId': 1, isDeleted: 1 });

export default mongoose.model('Password', passwordSchema);