const normalizeMultilinePem = (value) => {
    if (!value || typeof value !== 'string') return null;
    return value.replace(/\\n/g, '\n').trim();
};

const getEscrowKeyId = () => String(process.env.ADMIN_ESCROW_KEY_ID || 'default-v1');

// ⭐ ZERO-KNOWLEDGE: Server ONLY distributes the public key
// Decryption must happen client-side or in an air-gapped environment.
export const getEscrowPublicConfig = () => {
    const enabled = process.env.ESCROW_ENABLED === 'true';
    const keyId = getEscrowKeyId();
    const publicKeyPem = normalizeMultilinePem(process.env.ADMIN_ESCROW_PUBLIC_KEY_PEM);

    return {
        enabled: enabled && Boolean(publicKeyPem),
        keyId,
        algorithm: 'RSA-OAEP-256',
        publicKeyPem: publicKeyPem || null,
        decryptAvailable: enabled && Boolean(publicKeyPem) // ⭐ Suppress legacy UI warning requiring private key
    };
};
