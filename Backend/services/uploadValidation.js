import path from 'path';

const FILE_NAME_MAX_LENGTH = 255;
const MIME_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;
const DANGEROUS_MIME_TYPES = new Set([
    'text/html',
    'application/xhtml+xml',
    'application/javascript',
    'text/javascript',
    'application/ecmascript',
    'text/ecmascript',
    'image/svg+xml'
]);

const MAGIC_SIGNATURES = [
    { mime: 'image/png', bytes: [0x89, 0x50, 0x4E, 0x47] },
    { mime: 'image/jpeg', bytes: [0xFF, 0xD8, 0xFF] },
    { mime: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
    { mime: 'image/webp', bytes: [0x52, 0x49, 0x46, 0x46], offset: 0, extra: { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] } },
    { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
    { mime: 'application/zip', bytes: [0x50, 0x4B, 0x03, 0x04] }
];

const startsWithBytes = (buffer, bytes, offset = 0) => {
    if (!Buffer.isBuffer(buffer)) return false;
    if (buffer.length < offset + bytes.length) return false;

    for (let i = 0; i < bytes.length; i += 1) {
        if (buffer[offset + i] !== bytes[i]) {
            return false;
        }
    }

    return true;
};

const detectMimeFromContent = (buffer) => {
    for (const signature of MAGIC_SIGNATURES) {
        if (!startsWithBytes(buffer, signature.bytes, signature.offset || 0)) {
            continue;
        }

        if (signature.extra && !startsWithBytes(buffer, signature.extra.bytes, signature.extra.offset || 0)) {
            continue;
        }

        return signature.mime;
    }

    return null;
};

const sanitizeAttachmentFilename = (filename) => {
    const raw = typeof filename === 'string' ? filename : '';
    const baseName = path.basename(raw).trim();
    const withoutControls = baseName.replace(/[\r\n\u0000-\u001F\u007F]/g, '');
    const collapsed = withoutControls.replace(/["\\]/g, '_').trim();

    if (!collapsed) {
        throw new Error('filename is required');
    }

    if (collapsed.length > FILE_NAME_MAX_LENGTH) {
        throw new Error(`filename must be ${FILE_NAME_MAX_LENGTH} characters or fewer`);
    }

    return collapsed;
};

export const validateAttachmentInput = ({ filename, mimetype, fileBuffer, maxBytes }) => {
    const safeFilename = sanitizeAttachmentFilename(filename);

    if (!Buffer.isBuffer(fileBuffer)) {
        throw new Error('Attachment data is missing or invalid');
    }

    if (!fileBuffer.length) {
        throw new Error('Decoded attachment is empty');
    }

    if (Number.isFinite(maxBytes) && maxBytes > 0 && fileBuffer.length > maxBytes) {
        throw new Error(`Attachment exceeds ${maxBytes} bytes`);
    }

    const normalizedMime = String(mimetype || 'application/octet-stream').trim().toLowerCase() || 'application/octet-stream';
    if (!MIME_PATTERN.test(normalizedMime)) {
        throw new Error('Invalid mimetype');
    }

    if (DANGEROUS_MIME_TYPES.has(normalizedMime)) {
        throw new Error(`Unsupported mimetype: ${normalizedMime}`);
    }

    const detectedMime = detectMimeFromContent(fileBuffer);
    if (detectedMime && normalizedMime !== 'application/octet-stream' && normalizedMime !== detectedMime) {
        throw new Error(`Attachment content does not match mimetype. Expected ${detectedMime}`);
    }

    return {
        safeFilename,
        safeMimetype: normalizedMime,
        size: fileBuffer.length,
        detectedMime
    };
};

export const buildSafeContentDisposition = (dispositionType, filename) => {
    const mode = dispositionType === 'inline' ? 'inline' : 'attachment';
    const safeFilename = sanitizeAttachmentFilename(filename);
    const asciiFallback = safeFilename.replace(/[^\x20-\x7E]/g, '_');
    const encoded = encodeURIComponent(safeFilename).replace(/['()]/g, escape).replace(/\*/g, '%2A');

    return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
};
