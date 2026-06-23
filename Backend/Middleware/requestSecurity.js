import mongoose from 'mongoose';
import crypto from 'crypto';

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const parseBoolean = (value, fallback = false) => {
    if (value === undefined || value === null || value === '') return fallback;
    const normalized = String(value).trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
    if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
    return fallback;
};

const isHttpsRequired = () => parseBoolean(process.env.REQUIRE_HTTPS, process.env.NODE_ENV === 'production');
const isCsrfProtectionEnabled = () => parseBoolean(process.env.CSRF_ENABLED, true);

const getCsrfCookieName = () => process.env.CSRF_COOKIE_NAME || 'csrf-token';
const getCsrfHeaderName = () => String(process.env.CSRF_HEADER_NAME || 'x-csrf-token').toLowerCase();

const hasSecureProtocol = (req) => {
    if (req.secure) return true;
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto !== 'string') return false;
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
};

const timingSafeEqualText = (left, right) => {
    if (typeof left !== 'string' || typeof right !== 'string') return false;
    const leftBuffer = Buffer.from(left, 'utf8');
    const rightBuffer = Buffer.from(right, 'utf8');
    if (leftBuffer.length !== rightBuffer.length) return false;
    return crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

const shouldEnforceCsrf = (req) => {
    const hasOrigin = Boolean(req.get('origin'));
    const hasCookie = Boolean(req.get('cookie'));
    const hasSecFetchSite = Boolean(req.get('sec-fetch-site'));
    return hasOrigin || hasCookie || hasSecFetchSite;
};

const isPlainObject = (value) => {
    return Object.prototype.toString.call(value) === '[object Object]';
};

const sanitizeStringValue = (value) => {
    // Strip null bytes and non-printable control chars to reduce parser tricks.
    return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
};

const assertSafeObjectKey = (key, path) => {
    if (BLOCKED_KEYS.has(key)) {
        throw new Error(`Unsafe key "${path}" is not allowed`);
    }

    if (key.startsWith('$') || key.includes('.')) {
        throw new Error(`Unsafe key "${path}" is not allowed`);
    }
};

const sanitizeInputValue = (value, path) => {
    if (value === null || value === undefined) {
        return value;
    }

    if (Array.isArray(value)) {
        return value.map((item, index) => sanitizeInputValue(item, `${path}[${index}]`));
    }

    if (isPlainObject(value)) {
        const sanitized = {};
        for (const [key, nestedValue] of Object.entries(value)) {
            const nestedPath = `${path}.${key}`;
            assertSafeObjectKey(key, nestedPath);
            sanitized[key] = sanitizeInputValue(nestedValue, nestedPath);
        }
        return sanitized;
    }

    if (typeof value === 'string') {
        return sanitizeStringValue(value);
    }

    return value;
};

const shouldValidateObjectIdParam = (paramName) => /id$/i.test(String(paramName || ''));

const validateObjectIdParams = (params = {}) => {
    for (const [key, rawValue] of Object.entries(params)) {
        if (!shouldValidateObjectIdParam(key)) continue;
        if (typeof rawValue !== 'string') continue;
        if (!mongoose.Types.ObjectId.isValid(rawValue)) {
            throw new Error(`Invalid "${key}" parameter`);
        }
    }
};

export const applyRequestSecurity = (req, res, next) => {
    try {
        if (req.body && (isPlainObject(req.body) || Array.isArray(req.body))) {
            req.body = sanitizeInputValue(req.body, 'body');
        }

        if (req.query && (isPlainObject(req.query) || Array.isArray(req.query))) {
            req.query = sanitizeInputValue(req.query, 'query');
        }

        if (req.params && isPlainObject(req.params)) {
            req.params = sanitizeInputValue(req.params, 'params');
            validateObjectIdParams(req.params);
        }

        next();
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message || 'Invalid request payload'
        });
    }
};

export const enforceHttps = (req, res, next) => {
    if (!isHttpsRequired()) {
        return next();
    }

    if (hasSecureProtocol(req)) {
        return next();
    }

    return res.status(403).json({
        success: false,
        message: 'HTTPS is required for this API'
    });
};

export const protectAgainstCsrf = (req, res, next) => {
    if (!isCsrfProtectionEnabled()) {
        return next();
    }

    const method = String(req.method || '').toUpperCase();
    if (SAFE_HTTP_METHODS.has(method)) {
        return next();
    }

    if (!shouldEnforceCsrf(req)) {
        return next();
    }

    const csrfCookieName = getCsrfCookieName();
    const csrfHeaderName = getCsrfHeaderName();
    const csrfCookieToken = req.cookies?.[csrfCookieName];
    const csrfHeaderToken = req.get(csrfHeaderName);

    if (!csrfCookieToken || !csrfHeaderToken) {
        return res.status(403).json({
            success: false,
            message: 'CSRF validation failed'
        });
    }

    if (!timingSafeEqualText(csrfCookieToken, csrfHeaderToken)) {
        return res.status(403).json({
            success: false,
            message: 'CSRF token mismatch'
        });
    }

    return next();
};

export const setApiSecurityHeaders = (req, res, next) => {
    // Prevent MIME-type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Deny framing of API responses
    res.setHeader('X-Frame-Options', 'DENY');
    // No referrer information on API calls
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Restrict browser features
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // Disable the legacy XSS auditor (it can cause more harm than good in modern browsers)
    res.setHeader('X-XSS-Protection', '0');
    // API responses should not be loadable cross-origin
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // Isolate browsing context
    res.setHeader('Origin-Agent-Cluster', '?1');
    // API responses are never sensitive HTML — restrict to bare minimum
    res.setHeader('Content-Security-Policy', "default-src 'none'");

    if (isHttpsRequired() || hasSecureProtocol(req)) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
};
