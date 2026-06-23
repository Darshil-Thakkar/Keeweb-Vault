import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true,
        index: true
    },
    actorEmail: {
        type: String,
        default: null,
        index: true
    },
    entityType: {
        type: String,
        enum: ['password', 'folder', 'tag', 'user', 'system'],
        required: true,
        index: true
    },
    entityId: {
        type: String,
        required: true,
        index: true
    },
    action: {
        type: String,
        required: true,
        index: true
    },
    ip: {
        type: String,
        default: null,
        index: true
    },
    occurredAt: {
        type: Date,
        default: Date.now,
        index: true
    },
    metadata: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    
    // ⭐ TAMPER-EVIDENT LOGGING: Cryptographic HMAC Chain
    hash: {
        type: String,
        default: null,
        index: true
    },
    previousHash: {
        type: String,
        default: null
    }
}, { timestamps: true });

auditLogSchema.index({ userId: 1, occurredAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1, occurredAt: -1 });

export default mongoose.model('AuditLog', auditLogSchema);
