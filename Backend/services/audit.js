import crypto from 'crypto';
import AuditLog from '../Models/Auditlogmodel.js';

const probeState = new Map();
const PROBE_WINDOW_MS = 10 * 60 * 1000;
const PROBE_THRESHOLD = 5;
const AUDIT_LOG_SECRET = process.env.AUDIT_LOG_SECRET;

if (!AUDIT_LOG_SECRET || String(AUDIT_LOG_SECRET).trim().length < 32) {
    throw new Error('AUDIT_LOG_SECRET must be set and at least 32 characters long');
}

const normalizeIp = (value) => {
    if (!value || typeof value !== 'string') return null;

    // x-forwarded-for can contain multiple IPs. Keep the first client hop.
    const firstValue = value.split(',')[0]?.trim();
    if (!firstValue) return null;

    if (firstValue === '::1') return '127.0.0.1';
    if (firstValue.startsWith('::ffff:')) return firstValue.slice(7);

    return firstValue;
};

export const logAuditEvent = async ({
    userId,
    actorEmail = null,
    entityType,
    entityId,
    action,
    ip = null,
    metadata = {}
}) => {
    if (!userId || !entityType || !entityId || !action) {
        return;
    }

    try {
        const normalizedIp = normalizeIp(ip || metadata?.ip || null);
        const occurredAt = new Date();

        // 1. Fetch the most recent log to maintain the cryptographic chain
        const lastLog = await AuditLog.findOne().sort({ _id: -1 }).lean();
        const previousHash = lastLog && lastLog.hash ? lastLog.hash : 'GENESIS_BLOCK';

        // 2. Construct a deterministic payload for hashing
        const logPayload = JSON.stringify({
            userId,
            actorEmail: actorEmail || metadata?.actorEmail || null,
            entityType,
            entityId: String(entityId),
            action,
            ip: normalizedIp,
            occurredAt: occurredAt.toISOString(),
            metadata,
            previousHash
        });

        // 3. Generate HMAC-SHA256 hash using configured environment secret.
        const hash = crypto.createHmac('sha256', AUDIT_LOG_SECRET).update(logPayload).digest('hex');

        await AuditLog.create({
            userId,
            actorEmail: actorEmail || metadata?.actorEmail || null,
            entityType,
            entityId: String(entityId),
            action,
            ip: normalizedIp,
            occurredAt,
            metadata,
            hash,
            previousHash
        });
    } catch (error) {
        // Audit logging must never block business flows.
        console.error('[AuditLog] Failed to persist audit event:', error.message);
    }
};

export const recordIdProbeAttempt = async ({
    userId,
    actorEmail = null,
    entityType,
    entityId,
    requestPath,
    ip
}) => {
    if (!userId || !entityType || !entityId) return;

    const now = Date.now();
    const key = `${userId}:${entityType}:${requestPath || 'unknown'}:${ip || 'unknown'}`;
    const current = probeState.get(key);

    if (!current || now - current.firstSeenAt > PROBE_WINDOW_MS) {
        probeState.set(key, { count: 1, firstSeenAt: now, sampleEntityId: String(entityId) });
        return;
    }

    current.count += 1;
    current.sampleEntityId = String(entityId);

    if (current.count >= PROBE_THRESHOLD) {
        await logAuditEvent({
            userId,
            actorEmail,
            entityType,
            entityId: current.sampleEntityId,
            action: 'probe_suspected',
            ip: ip || 'unknown',
            metadata: {
                requestPath: requestPath || 'unknown',
                ip: ip || 'unknown',
                attemptsInWindow: current.count,
                windowMs: PROBE_WINDOW_MS
            }
        });

        probeState.delete(key);
        return;
    }

    probeState.set(key, current);
};
