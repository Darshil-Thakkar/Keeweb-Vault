import mongoose from 'mongoose';

const folderSchema = new mongoose.Schema({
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
    parentId: { 
        type: mongoose.Schema.Types.ObjectId, 
        ref: 'Folder', 
        default: null 
    },
    isDeleted: { 
        type: Boolean, 
        default: false 
    },
    deletedAt: { 
        type: Date 
    },
    
    // ⭐ HYBRID ESCROW ARCHITECTURE: Wrapped Folder Data Key
    wrappedAdminKey: { type: String, default: null }, // RSA-OAEP wrapped Folder Key with Admin HSM public key
    adminKeyId: { type: String, default: null },      // Tracks which HSM key version wrapped the folder key
    
    // Stores which users have access and their specific encrypted version of the folder key
    shares: [{
        userId: { type: String, required: true, index: true },
        encryptedFolderKey: { type: String, required: true }, // Encrypted with the user's Public Key
        role: { type: String, enum: ['owner', 'editor', 'viewer'], default: 'viewer' },
        sharedBy: { type: String, required: true },
        sourceTeamId: { type: String, default: null },
        message: { type: String, default: '' },
        validityExpiresAt: { type: Date, default: null },
        sharedAt: { type: Date, default: Date.now },
        revokedAt: { type: Date, default: null }
    }],
    version: { type: Number, default: 1 }
}, { timestamps: true });

// Ensure a user cannot have two folders with the same name at the same level (optional)
folderSchema.index({ userId: 1, title: 1, parentId: 1 }, { unique: true });
folderSchema.index({ userId: 1, parentId: 1, isDeleted: 1 });
folderSchema.index({ 'shares.userId': 1, isDeleted: 1 });

export default mongoose.model('Folder', folderSchema);