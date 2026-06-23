import bcrypt from 'bcrypt';
import crypto from 'crypto';
import User from '../Models/Usermodel.js';
import Session from '../Models/Sessionmodel.js';
import TwoFactorChallenge from '../Models/TwoFactorChallengemodel.js';
import SignupEmailVerification from '../Models/SignupEmailVerificationmodel.js';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken, verifyAccessToken } from '../Middleware/auth.js';
import { resolveVaultAccessPolicy } from '../Middleware/auth.js';
import { isAllowedEmailDomain, normalizeEmail } from '../services/emailPolicy.js';
import { sendTwoFactorCode } from '../services/twoFactorDelivery.js';
import { disconnectUserSockets } from '../app.js';

const BCRYPT_ROUNDS = 12;
const CSRF_COOKIE_NAME = process.env.CSRF_COOKIE_NAME || 'csrf-token';
const REFRESH_COOKIE_NAME = process.env.REFRESH_COOKIE_NAME || 'kw_refresh';
const ACCESS_COOKIE_NAME = process.env.ACCESS_COOKIE_NAME || 'kw_access';
const TWO_FACTOR_COOKIE_NAME = process.env.TWO_FACTOR_COOKIE_NAME || 'kw_2fa';
const SIGNUP_EMAIL_COOKIE_NAME = process.env.SIGNUP_EMAIL_COOKIE_NAME || 'kw_signup_otp';
const PASSWORD_RESET_COOKIE_NAME = process.env.PASSWORD_RESET_COOKIE_NAME || 'kw_pwd_reset';
const DEFAULT_REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_ACCESS_COOKIE_MAX_AGE_MS = 15 * 60 * 1000;
const LOGIN_LOCKOUT_WINDOW_MS = Math.max(60_000, Number(process.env.LOGIN_LOCKOUT_WINDOW_MS || 15 * 60 * 1000));
const LOGIN_BASE_LOCKOUT_MS = Math.max(30_000, Number(process.env.LOGIN_BASE_LOCKOUT_MS || 60_000));
const LOGIN_MAX_LOCKOUT_MS = Math.max(LOGIN_BASE_LOCKOUT_MS, Number(process.env.LOGIN_MAX_LOCKOUT_MS || 60 * 60 * 1000));
const LOGIN_LOCKOUT_THRESHOLD = Math.max(3, Number(process.env.LOGIN_LOCKOUT_THRESHOLD || 5));
const TWO_FACTOR_CODE_LENGTH = 6;
const TWO_FACTOR_CODE_TTL_MS = Math.min(
    15 * 60 * 1000,
    Math.max(60_000, Number(process.env.TWO_FACTOR_CODE_TTL_MS || 5 * 60 * 1000))
);
const TWO_FACTOR_MAX_ATTEMPTS = Math.min(10, Math.max(3, Number(process.env.TWO_FACTOR_MAX_ATTEMPTS || 5)));
const TWO_FACTOR_MAX_RESENDS = Math.min(10, Math.max(1, Number(process.env.TWO_FACTOR_MAX_RESENDS || 3)));
const TWO_FACTOR_RESEND_COOLDOWN_MS = Math.min(
    5 * 60 * 1000,
    Math.max(15_000, Number(process.env.TWO_FACTOR_RESEND_COOLDOWN_MS || 30_000))
);
const SIGNUP_EMAIL_CODE_TTL_MS = Math.min(
    15 * 60 * 1000,
    Math.max(60_000, Number(process.env.SIGNUP_EMAIL_CODE_TTL_MS || 10 * 60 * 1000))
);
const SIGNUP_EMAIL_MAX_ATTEMPTS = Math.min(10, Math.max(3, Number(process.env.SIGNUP_EMAIL_MAX_ATTEMPTS || 5)));
const SIGNUP_EMAIL_MAX_RESENDS = Math.min(10, Math.max(1, Number(process.env.SIGNUP_EMAIL_MAX_RESENDS || 3)));
const SIGNUP_EMAIL_RESEND_COOLDOWN_MS = Math.min(
    5 * 60 * 1000,
    Math.max(15_000, Number(process.env.SIGNUP_EMAIL_RESEND_COOLDOWN_MS || 30_000))
);
const PASSWORD_RESET_CODE_TTL_MS = Math.min(
    15 * 60 * 1000,
    Math.max(60_000, Number(process.env.PASSWORD_RESET_CODE_TTL_MS || 15 * 60 * 1000))
);
const TWO_FACTOR_CODE_SECRET = String(process.env.TWO_FACTOR_CODE_SECRET || process.env.JWT_ACCESS_SECRET || '').trim();

if (!TWO_FACTOR_CODE_SECRET || TWO_FACTOR_CODE_SECRET.length < 32) {
    if (process.env.NODE_ENV === 'production') {
        throw new Error('TWO_FACTOR_CODE_SECRET must be configured with at least 32 characters in production');
    }
    console.warn('[Security] TWO_FACTOR_CODE_SECRET is weak or missing; using fallback secret in non-production only');
}

const parseDurationToMs = (rawValue, fallbackMs) => {
    if (rawValue === undefined || rawValue === null || rawValue === '') return fallbackMs;
    if (typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue > 0) return rawValue;

    const normalized = String(rawValue).trim().toLowerCase();
    const match = normalized.match(/^(\d+)(ms|s|m|h|d)?$/);
    if (!match) return fallbackMs;

    const value = Number(match[1]);
    const unit = match[2] || 'ms';
    if (!Number.isFinite(value) || value <= 0) return fallbackMs;

    const multipliers = {
        ms: 1,
        s: 1000,
        m: 60 * 1000,
        h: 60 * 60 * 1000,
        d: 24 * 60 * 60 * 1000
    };

    return value * (multipliers[unit] || 1);
};

const parseBoolean = (value, fallback = false) => {
    if (value === undefined || value === null || value === '') return fallback;
    return String(value).trim().toLowerCase() === 'true';
};

const shouldUseSecureCsrfCookie = () => {
    if (process.env.CSRF_COOKIE_SECURE !== undefined) {
        return parseBoolean(process.env.CSRF_COOKIE_SECURE, false);
    }
    return process.env.NODE_ENV === 'production';
};

const shouldUseSecureAuthCookie = () => {
    if (process.env.AUTH_COOKIE_SECURE !== undefined) {
        return parseBoolean(process.env.AUTH_COOKIE_SECURE, false);
    }
    return process.env.NODE_ENV === 'production';
};

if (process.env.NODE_ENV === 'production' && !shouldUseSecureAuthCookie()) {
    throw new Error('AUTH_COOKIE_SECURE must be true in production');
}

const getRefreshCookieOptions = () => ({
    httpOnly: true,
    secure: shouldUseSecureAuthCookie(),
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: parseDurationToMs(process.env.JWT_REFRESH_EXPIRES_IN, DEFAULT_REFRESH_COOKIE_MAX_AGE_MS)
});

const getAccessCookieOptions = () => ({
    httpOnly: true,
    secure: shouldUseSecureAuthCookie(),
    sameSite: 'strict',
    path: '/',
    maxAge: parseDurationToMs(process.env.JWT_ACCESS_EXPIRES_IN, DEFAULT_ACCESS_COOKIE_MAX_AGE_MS)
});

const setAccessTokenCookie = (res, token) => {
    res.cookie(ACCESS_COOKIE_NAME, token, getAccessCookieOptions());
};

const clearAccessTokenCookie = (res) => {
    res.clearCookie(ACCESS_COOKIE_NAME, {
        httpOnly: true,
        secure: shouldUseSecureAuthCookie(),
        sameSite: 'strict',
        path: '/'
    });
};

const setRefreshTokenCookie = (res, token) => {
    res.cookie(REFRESH_COOKIE_NAME, token, getRefreshCookieOptions());
};

const clearRefreshTokenCookie = (res) => {
    res.clearCookie(REFRESH_COOKIE_NAME, {
        httpOnly: true,
        secure: shouldUseSecureAuthCookie(),
        sameSite: 'strict',
        path: '/api/auth'
    });
};

const getTwoFactorCookieOptions = () => ({
    httpOnly: true,
    secure: shouldUseSecureAuthCookie(),
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: TWO_FACTOR_CODE_TTL_MS + (60 * 1000)
});

const setTwoFactorChallengeCookie = (res, challengeToken) => {
    res.cookie(TWO_FACTOR_COOKIE_NAME, challengeToken, getTwoFactorCookieOptions());
};

const clearTwoFactorChallengeCookie = (res) => {
    res.clearCookie(TWO_FACTOR_COOKIE_NAME, {
        httpOnly: true,
        secure: shouldUseSecureAuthCookie(),
        sameSite: 'strict',
        path: '/api/auth'
    });
};

const getSignupEmailCookieOptions = () => ({
    httpOnly: true,
    secure: shouldUseSecureAuthCookie(),
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: SIGNUP_EMAIL_CODE_TTL_MS + (60 * 1000)
});

const setSignupEmailChallengeCookie = (res, challengeToken) => {
    res.cookie(SIGNUP_EMAIL_COOKIE_NAME, challengeToken, getSignupEmailCookieOptions());
};

const clearSignupEmailChallengeCookie = (res) => {
    res.clearCookie(SIGNUP_EMAIL_COOKIE_NAME, {
        httpOnly: true,
        secure: shouldUseSecureAuthCookie(),
        sameSite: 'strict',
        path: '/api/auth'
    });
};

const getPasswordResetCookieOptions = () => ({
    httpOnly: true,
    secure: shouldUseSecureAuthCookie(),
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: PASSWORD_RESET_CODE_TTL_MS + (60 * 1000)
});

const setPasswordResetChallengeCookie = (res, challengeToken) => {
    res.cookie(PASSWORD_RESET_COOKIE_NAME, challengeToken, getPasswordResetCookieOptions());
};

const clearPasswordResetChallengeCookie = (res) => {
    res.clearCookie(PASSWORD_RESET_COOKIE_NAME, {
        httpOnly: true,
        secure: shouldUseSecureAuthCookie(),
        sameSite: 'strict',
        path: '/api/auth'
    });
};

const computeLockoutMs = (failedAttempts) => {
    if (failedAttempts < LOGIN_LOCKOUT_THRESHOLD) return 0;
    const exponent = Math.max(0, failedAttempts - LOGIN_LOCKOUT_THRESHOLD);
    return Math.min(LOGIN_MAX_LOCKOUT_MS, LOGIN_BASE_LOCKOUT_MS * (2 ** exponent));
};

const trackFailedLoginAttempt = async (user, req) => {
    const now = Date.now();
    const lastFailedAt = user.lastFailedLoginAt ? new Date(user.lastFailedLoginAt).getTime() : 0;
    const withinWindow = lastFailedAt > 0 && (now - lastFailedAt) <= LOGIN_LOCKOUT_WINDOW_MS;
    const attempts = withinWindow ? Number(user.failedLoginAttempts || 0) + 1 : 1;
    const lockoutMs = computeLockoutMs(attempts);

    user.failedLoginAttempts = attempts;
    user.lastFailedLoginAt = new Date(now);
    user.lockUntil = lockoutMs > 0 ? new Date(now + lockoutMs) : null;
    await user.save();

    if (attempts >= LOGIN_LOCKOUT_THRESHOLD) {
        console.warn('[Security] Suspicious login attempts detected', {
            email: user.email,
            attempts,
            ipAddress: getClientIp(req),
            userAgent: getClientUserAgent(req),
            lockUntil: user.lockUntil
        });
    }
};

const clearFailedLoginState = async (user) => {
    if (!user.failedLoginAttempts && !user.lockUntil && !user.lastFailedLoginAt) return;
    user.failedLoginAttempts = 0;
    user.lastFailedLoginAt = null;
    user.lockUntil = null;
    await user.save();
};

const hashRefreshToken = (token) => {
    return crypto.createHash('sha256').update(token).digest('hex');
};

const hashTwoFactorValue = (value) => {
    return crypto
        .createHmac('sha256', TWO_FACTOR_CODE_SECRET || 'dev-only-two-factor-secret')
        .update(String(value || ''), 'utf8')
        .digest('hex');
};

const generateTwoFactorCode = () => {
    return crypto.randomInt(0, 10 ** TWO_FACTOR_CODE_LENGTH).toString().padStart(TWO_FACTOR_CODE_LENGTH, '0');
};

const getTwoFactorTokenFromRequest = (req) => {
    const cookieToken = req.cookies?.[TWO_FACTOR_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.trim()) {
        return cookieToken.trim();
    }
    return null;
};

const getSignupEmailTokenFromRequest = (req) => {
    const cookieToken = req.cookies?.[SIGNUP_EMAIL_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.trim()) {
        return cookieToken.trim();
    }
    return null;
};

const getPasswordResetTokenFromRequest = (req) => {
    const cookieToken = req.cookies?.[PASSWORD_RESET_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.trim()) {
        return cookieToken.trim();
    }
    return null;
};

const isTwoFactorCodeMatch = (incomingCode, storedHash) => {
    if (!incomingCode || !storedHash) return false;
    const incomingHash = hashTwoFactorValue(incomingCode);
    const incomingBuffer = Buffer.from(incomingHash, 'utf8');
    const storedBuffer = Buffer.from(storedHash, 'utf8');
    if (incomingBuffer.length !== storedBuffer.length) return false;
    return crypto.timingSafeEqual(incomingBuffer, storedBuffer);
};

const isRefreshTokenMatch = (incomingToken, storedValue) => {
    if (!incomingToken || !storedValue) return false;

    const incomingHash = hashRefreshToken(incomingToken);

    const incomingBuffer = Buffer.from(incomingHash, 'utf8');
    const storedBuffer = Buffer.from(storedValue, 'utf8');
    if (incomingBuffer.length !== storedBuffer.length) return false;

    return crypto.timingSafeEqual(incomingBuffer, storedBuffer);
};

const getRefreshTokenFromRequest = (req) => {
    const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.trim()) {
        return cookieToken.trim();
    }
    return null;
};

const getActiveBrowserSessionUser = async (req) => {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!refreshToken) return null;

    try {
        const decoded = verifyRefreshToken(refreshToken);
        const user = await User.findById(decoded.userId).select('+refreshToken sessionVersion isActive isDeleted email');
        if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) return null;

        const tokenSessionVersion = Number(decoded.sv ?? 0);
        const currentSessionVersion = Number(user.sessionVersion ?? 0);
        if (!Number.isFinite(tokenSessionVersion) || tokenSessionVersion !== currentSessionVersion) {
            return null;
        }

        if (!isRefreshTokenMatch(refreshToken, user.refreshToken)) {
            return null;
        }

        return user;
    } catch {
        return null;
    }
};

/**
 * Request password reset code (Anti-Enumeration Enforced)
 * POST /api/auth/forgot-password
 * Body: { email }
 */
export const requestPasswordReset = async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email);
        if (!email) {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        // Generic response to prevent email enumeration (Industry Standard)
        const successResponse = {
            success: true,
            message: 'If an active account exists with this email, a verification code has been sent.'
        };

        const user = await User.findOne({ email, isActive: true, isDeleted: false });
        if (!user) {
            return res.status(200).json(successResponse);
        }

        const now = Date.now();
        const challengeToken = crypto.randomBytes(32).toString('hex');
        const code = generateTwoFactorCode();
        const expiresAt = new Date(now + PASSWORD_RESET_CODE_TTL_MS);
        const expiresMinutes = Math.max(1, Math.ceil(PASSWORD_RESET_CODE_TTL_MS / (60 * 1000)));

        const deliveryResult = await sendTwoFactorCode({
            email: user.email,
            mobile: null,
            code,
            expiresMinutes
        });

        await TwoFactorChallenge.updateMany(
            { userId: user._id, purpose: 'password_reset', isConsumed: false },
            { $set: { isConsumed: true, consumedAt: new Date(), expiresAt: new Date() } }
        );

        await TwoFactorChallenge.create({
            userId: user._id,
            purpose: 'password_reset',
            challengeTokenHash: hashTwoFactorValue(challengeToken),
            codeHash: hashTwoFactorValue(code),
            delivery: {
                email: {
                    target: user.email,
                    sent: Boolean(deliveryResult?.delivery?.email)
                },
                sms: {
                    target: null,
                    sent: Boolean(deliveryResult?.delivery?.sms)
                }
            },
            maxAttempts: TWO_FACTOR_MAX_ATTEMPTS,
            maxResends: TWO_FACTOR_MAX_RESENDS,
            resendCount: 0,
            attemptsUsed: 0,
            lastSentAt: new Date(),
            expiresAt,
            ipAddress: getClientIp(req),
            userAgent: getClientUserAgent(req)
        });

        setPasswordResetChallengeCookie(res, challengeToken);

        return res.status(200).json(successResponse);
    } catch (error) {
        console.error('Request password reset error:', error);
        return res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

/**
 * Reset password using verification code
 * POST /api/auth/reset-password
 * Body: { email, code, newPassword }
 */
export const resetPassword = async (req, res) => {
    try {
        const { email, code, newPassword } = req.body;
        const normalizedEmail = normalizeEmail(email);

        if (!normalizedEmail || !code || !newPassword) {
            return res.status(400).json({ success: false, message: 'Email, code, and new password are required' });
        }

        if (newPassword.length < 12) {
            return res.status(400).json({ success: false, message: 'Password must be at least 12 characters long' });
        }

        const challengeToken = getPasswordResetTokenFromRequest(req);
        if (!challengeToken) {
            return res.status(401).json({ success: false, message: 'Password reset session expired. Please request a new code.' });
        }

        const challengeTokenHash = hashTwoFactorValue(challengeToken);
        const challenge = await TwoFactorChallenge.findOne({
            challengeTokenHash,
            purpose: 'password_reset'
        }).select('+codeHash +challengeTokenHash');

        if (!challenge || challenge.isConsumed) {
            clearPasswordResetChallengeCookie(res);
            return res.status(401).json({ success: false, message: 'Password reset session is no longer valid.' });
        }

        const now = Date.now();
        if (new Date(challenge.expiresAt).getTime() <= now) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearPasswordResetChallengeCookie(res);
            return res.status(401).json({ success: false, message: 'Verification code expired.' });
        }

        if (Number(challenge.attemptsUsed || 0) >= Number(challenge.maxAttempts || TWO_FACTOR_MAX_ATTEMPTS)) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearPasswordResetChallengeCookie(res);
            return res.status(429).json({ success: false, message: 'Too many invalid verification attempts.' });
        }

        const isValidCode = isTwoFactorCodeMatch(String(code).trim(), challenge.codeHash);
        if (!isValidCode) {
            challenge.attemptsUsed = Number(challenge.attemptsUsed || 0) + 1;
            const attemptsRemaining = Math.max(0, Number(challenge.maxAttempts || TWO_FACTOR_MAX_ATTEMPTS) - Number(challenge.attemptsUsed || 0));
            
            if (attemptsRemaining === 0) {
                challenge.isConsumed = true;
                challenge.consumedAt = new Date();
                clearPasswordResetChallengeCookie(res);
            }
            await challenge.save();

            return res.status(attemptsRemaining === 0 ? 429 : 401).json({
                success: false,
                message: attemptsRemaining === 0 ? 'Too many invalid attempts.' : 'Invalid verification code',
                attemptsRemaining
            });
        }

        const user = await User.findOne({ _id: challenge.userId, email: normalizedEmail, isActive: true, isDeleted: false });
        if (!user) {
            clearPasswordResetChallengeCookie(res);
            return res.status(400).json({ success: false, message: 'Invalid user or account disabled.' });
        }

        challenge.attemptsUsed = Number(challenge.attemptsUsed || 0) + 1;
        challenge.isConsumed = true;
        challenge.consumedAt = new Date();
        await challenge.save();
        clearPasswordResetChallengeCookie(res);

        // Hash new password and update user
        const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
        user.passwordHash = passwordHash;
        user.refreshToken = null;
        user.sessionVersion = Number(user.sessionVersion || 0) + 1;
        await user.save();

        // Security: Revoke all active sessions and WebSockets instantly
        await Session.updateMany(
            { userId: user._id, isRevoked: false },
            { $set: { isRevoked: true, revokedAt: new Date() } }
        );
        disconnectUserSockets(user._id.toString(), 'password_reset');

        console.log(`Account password reset for user: ${user.email}`);

        return res.status(200).json({
            success: true,
            message: 'Password reset successfully. You can now log in.'
        });
    } catch (error) {
        console.error('Reset password error:', error);
        clearPasswordResetChallengeCookie(res);
        return res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const revokeUserSessions = async (userId, reason = 'session_revoked') => {
    const normalizedUserId = String(userId || '').trim();
    if (!normalizedUserId) return;

    await User.findByIdAndUpdate(normalizedUserId, {
        $set: { refreshToken: null },
        $inc: { sessionVersion: 1 }
    });
    await Session.updateMany(
        { userId: normalizedUserId, isRevoked: false },
        { $set: { isRevoked: true, revokedAt: new Date() } }
    );
    disconnectUserSockets(normalizedUserId, reason);
};

// Hash master password using SHA-256 (matches frontend)
const hashMasterPassword = (masterPassword) => {
    return crypto.createHash('sha256').update(masterPassword).digest('hex');
};

const getClientIp = (req) => {
    // Rely on Express's req.ip which is correctly normalised by the
    // 'trust proxy' setting in app.js. Avoid reading x-forwarded-for
    // directly — that header is user-controlled and can be spoofed,
    // which would corrupt audit logs.
    return req.ip || req.socket?.remoteAddress || null;
};

const getClientUserAgent = (req) => {
    const userAgent = req.get('user-agent');
    return typeof userAgent === 'string' && userAgent.trim() ? userAgent.trim().slice(0, 512) : null;
};

const issueAuthenticatedSession = async ({ req, res, user, requestedEmail }) => {
    const activeBrowserUser = await getActiveBrowserSessionUser(req);
    if (activeBrowserUser && String(activeBrowserUser._id) !== String(user._id)) {
        await revokeUserSessions(activeBrowserUser._id, 'account_switched');
        console.warn('[Auth] Switched active browser account after authentication', {
            fromUserId: String(activeBrowserUser._id),
            toUserId: String(user._id),
            ipAddress: getClientIp(req),
            userAgent: getClientUserAgent(req)
        });
    }

    const accessToken = generateAccessToken(user._id.toString(), user.email, user.role, user.sessionVersion);
    const refreshToken = generateRefreshToken(user._id.toString(), user.email, user.role, user.sessionVersion);

    user.refreshToken = hashRefreshToken(refreshToken);
    user.lastLogin = new Date();
    await user.save();

    await Session.updateMany(
        { userId: user._id, isRevoked: false },
        { $set: { isRevoked: true, revokedAt: new Date() } }
    );
    await Session.create({
        userId: user._id,
        refreshTokenHash: user.refreshToken,
        userAgent: getClientUserAgent(req),
        ipAddress: getClientIp(req),
        isRevoked: false,
        lastUsedAt: new Date()
    });

    setAccessTokenCookie(res, accessToken);
    setRefreshTokenCookie(res, refreshToken);
    clearTwoFactorChallengeCookie(res);

    console.log(`User logged in: ${requestedEmail || user.email}`);

    return {
        _id: user._id,
        email: user.email,
        firstname: user.firstname,
        lastname: user.lastname,
        role: user.role,
        gender: user.gender,
        mobile: user.mobile,
        imageUrl: user.imageUrl,
        inactivityTimeout: user.inactivityTimeout,
        masterPasswordSalt: user.masterPasswordSalt
    };
};

const createLoginTwoFactorChallenge = async ({ req, res, user }) => {
    const now = Date.now();
    const challengeToken = crypto.randomBytes(32).toString('hex');
    const code = generateTwoFactorCode();
    const expiresAt = new Date(now + TWO_FACTOR_CODE_TTL_MS);
    const codeHash = hashTwoFactorValue(code);
    const challengeTokenHash = hashTwoFactorValue(challengeToken);
    const expiresMinutes = Math.max(1, Math.ceil(TWO_FACTOR_CODE_TTL_MS / (60 * 1000)));

    const deliveryResult = await sendTwoFactorCode({
        email: user.email,
        mobile: user.mobile,
        code,
        expiresMinutes
    });

    await TwoFactorChallenge.updateMany(
        { userId: user._id, purpose: 'login', isConsumed: false },
        { $set: { isConsumed: true, consumedAt: new Date(), expiresAt: new Date() } }
    );

    const challenge = await TwoFactorChallenge.create({
        userId: user._id,
        purpose: 'login',
        challengeTokenHash,
        codeHash,
        delivery: {
            email: {
                target: user.email,
                sent: Boolean(deliveryResult?.delivery?.email)
            },
            sms: {
                target: user.mobile || null,
                sent: Boolean(deliveryResult?.delivery?.sms)
            }
        },
        maxAttempts: TWO_FACTOR_MAX_ATTEMPTS,
        maxResends: TWO_FACTOR_MAX_RESENDS,
        resendCount: 0,
        attemptsUsed: 0,
        lastSentAt: new Date(),
        expiresAt,
        ipAddress: getClientIp(req),
        userAgent: getClientUserAgent(req)
    });

    setTwoFactorChallengeCookie(res, challengeToken);

    return {
        challengeId: String(challenge._id),
        expiresAt,
        expiresInSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
        resendAfterSeconds: Math.max(1, Math.ceil(TWO_FACTOR_RESEND_COOLDOWN_MS / 1000)),
        channels: deliveryResult.channels
    };
};

const createSignupEmailChallenge = async ({ req, res, email }) => {
    const now = Date.now();
    const challengeToken = crypto.randomBytes(32).toString('hex');
    const code = generateTwoFactorCode();
    const expiresAt = new Date(now + SIGNUP_EMAIL_CODE_TTL_MS);
    const codeHash = hashTwoFactorValue(code);
    const challengeTokenHash = hashTwoFactorValue(challengeToken);
    const expiresMinutes = Math.max(1, Math.ceil(SIGNUP_EMAIL_CODE_TTL_MS / (60 * 1000)));

    const deliveryResult = await sendTwoFactorCode({
        email,
        mobile: null,
        code,
        expiresMinutes
    });

    await SignupEmailVerification.updateMany(
        { email, isConsumed: false },
        { $set: { isConsumed: true, consumedAt: new Date(), expiresAt: new Date() } }
    );

    const challenge = await SignupEmailVerification.create({
        email,
        challengeTokenHash,
        codeHash,
        maxAttempts: SIGNUP_EMAIL_MAX_ATTEMPTS,
        maxResends: SIGNUP_EMAIL_MAX_RESENDS,
        resendCount: 0,
        attemptsUsed: 0,
        lastSentAt: new Date(),
        expiresAt,
        ipAddress: getClientIp(req),
        userAgent: getClientUserAgent(req)
    });

    setSignupEmailChallengeCookie(res, challengeToken);

    return {
        challengeId: String(challenge._id),
        expiresAt,
        expiresInSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
        resendAfterSeconds: Math.max(1, Math.ceil(SIGNUP_EMAIL_RESEND_COOLDOWN_MS / 1000)),
        channels: deliveryResult.channels
    };
};

const resolveSignupEmailChallenge = async ({ req, res, expectedEmail }) => {
    const challengeToken = getSignupEmailTokenFromRequest(req);
    if (!challengeToken) {
        return { error: 'Email verification session expired. Request a new code.' };
    }

    const challengeTokenHash = hashTwoFactorValue(challengeToken);
    const challenge = await SignupEmailVerification.findOne({
        challengeTokenHash,
        email: expectedEmail
    }).select('+codeHash +challengeTokenHash');

    if (!challenge || challenge.isConsumed) {
        clearSignupEmailChallengeCookie(res);
        return { error: 'Email verification session is no longer valid. Request a new code.' };
    }

    const now = Date.now();
    if (new Date(challenge.expiresAt).getTime() <= now) {
        challenge.isConsumed = true;
        challenge.consumedAt = new Date();
        await challenge.save();
        clearSignupEmailChallengeCookie(res);
        return { error: 'Email verification code expired. Request a new code.' };
    }

    return { challenge };
};

/**
 * Request signup email verification code.
 * POST /api/auth/register/request-code
 * Body: { email }
 */
export const requestSignupEmailVerificationCode = async (req, res) => {
    try {
        const normalizedEmail = normalizeEmail(req.body?.email);
        if (!normalizedEmail) {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        if (!isAllowedEmailDomain(normalizedEmail)) {
            return res.status(403).json({ success: false, message: 'Registration is restricted to approved email domains' });
        }

        const existingUser = await User.findOne({ email: normalizedEmail }).select('_id');
        if (existingUser) {
            return res.status(409).json({ success: false, message: 'Email already registered' });
        }

        const challenge = await createSignupEmailChallenge({ req, res, email: normalizedEmail });
        return res.status(200).json({
            success: true,
            message: 'Verification code sent to your email',
            data: {
                challengeId: challenge.challengeId,
                expiresAt: challenge.expiresAt,
                expiresInSeconds: challenge.expiresInSeconds,
                resendAfterSeconds: challenge.resendAfterSeconds,
                channels: challenge.channels
            }
        });
    } catch (error) {
        console.error('Signup email verification request error:', error);
        return res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

/**
 * Resend signup email verification code.
 * POST /api/auth/register/resend-code
 * Body: { email }
 */
export const resendSignupEmailVerificationCode = async (req, res) => {
    try {
        const activeChallengeToken = getSignupEmailTokenFromRequest(req);
        const normalizedEmail = normalizeEmail(req.body?.email);
        if (!normalizedEmail) {
            return res.status(400).json({ success: false, message: 'Email is required' });
        }

        const existingUser = await User.findOne({ email: normalizedEmail }).select('_id');
        if (existingUser) {
            clearSignupEmailChallengeCookie(res);
            return res.status(409).json({ success: false, message: 'Email already registered' });
        }

        const resolved = await resolveSignupEmailChallenge({ req, res, expectedEmail: normalizedEmail });
        if (resolved.error) {
            return res.status(401).json({ success: false, message: resolved.error });
        }

        const { challenge } = resolved;
        const now = Date.now();

        if (Number(challenge.resendCount || 0) >= Number(challenge.maxResends || SIGNUP_EMAIL_MAX_RESENDS)) {
            return res.status(429).json({ success: false, message: 'Maximum resend attempts reached. Request a new code.' });
        }

        const lastSentAtMs = new Date(challenge.lastSentAt || challenge.createdAt).getTime();
        const resendAvailableAtMs = lastSentAtMs + SIGNUP_EMAIL_RESEND_COOLDOWN_MS;
        if (resendAvailableAtMs > now) {
            return res.status(429).json({
                success: false,
                message: 'Please wait before requesting another verification code',
                retryAfterSeconds: Math.max(1, Math.ceil((resendAvailableAtMs - now) / 1000))
            });
        }

        const newCode = generateTwoFactorCode();
        const expiresAt = new Date(now + SIGNUP_EMAIL_CODE_TTL_MS);
        const expiresMinutes = Math.max(1, Math.ceil(SIGNUP_EMAIL_CODE_TTL_MS / (60 * 1000)));
        const deliveryResult = await sendTwoFactorCode({
            email: normalizedEmail,
            mobile: null,
            code: newCode,
            expiresMinutes
        });

        challenge.codeHash = hashTwoFactorValue(newCode);
        challenge.lastSentAt = new Date(now);
        challenge.resendCount = Number(challenge.resendCount || 0) + 1;
        challenge.expiresAt = expiresAt;
        await challenge.save();

        if (activeChallengeToken) {
            setSignupEmailChallengeCookie(res, activeChallengeToken);
        }

        return res.status(200).json({
            success: true,
            message: 'Verification code resent to your email',
            data: {
                expiresAt,
                expiresInSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
                resendAfterSeconds: Math.max(1, Math.ceil(SIGNUP_EMAIL_RESEND_COOLDOWN_MS / 1000)),
                channels: deliveryResult.channels,
                resendCount: challenge.resendCount,
                maxResends: challenge.maxResends
            }
        });
    } catch (error) {
        console.error('Signup email verification resend error:', error);
        return res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

/**
 * Issue CSRF token for browser clients.
 * GET /api/auth/csrf-token
 */
export const getCsrfToken = async (req, res) => {
    try {
        const existingToken = req.cookies?.[CSRF_COOKIE_NAME];
        const csrfToken = (typeof existingToken === 'string' && existingToken.trim())
            ? existingToken
            : crypto.randomBytes(32).toString('hex');

        if (!existingToken) {
            // httpOnly MUST be false — the double-submit CSRF pattern requires
            // JavaScript to read this cookie and inject it as the x-csrf-token header.
            // The auth cookies (access/refresh) remain httpOnly for XSS protection.
            res.cookie(CSRF_COOKIE_NAME, csrfToken, {
                httpOnly: false,
                secure: shouldUseSecureCsrfCookie(),
                sameSite: 'strict',
                path: '/',
                maxAge: 2 * 60 * 60 * 1000
            });
        }

        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({
            success: true,
            csrfToken
        });
    } catch (error) {
        console.error('CSRF token issue error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/*
 * Register a new user
 * POST /api/auth/register
 * Body: { firstname, lastname, email, password }
 */
export const register = async (req, res) => {
    try {
        const { firstname, lastname, email, password, emailVerificationCode } = req.body;
        const normalizedEmail = normalizeEmail(email);

        // Validation
        if (!firstname || !lastname || !email || !password) {
            return res.status(400).json({
                success: false,
                message: 'All fields (firstname, lastname, email, password) are required'
            });
        }

        if (password.length < 12) {
            return res.status(400).json({
                success: false,
                message: 'Password must be at least 12 characters long'
            });
        }

        if (!/^\d{6}$/.test(String(emailVerificationCode || '').trim())) {
            return res.status(400).json({
                success: false,
                message: 'A valid email verification code is required'
            });
        }

        if (!isAllowedEmailDomain(normalizedEmail)) {
            return res.status(403).json({
                success: false,
                message: 'Registration is restricted to approved email domains'
            });
        }

        // Check if user already exists
        const existingUser = await User.findOne({ email: normalizedEmail });
        if (existingUser) {
            clearSignupEmailChallengeCookie(res);
            return res.status(409).json({
                success: false,
                message: 'Email already registered'
            });
        }

        const resolved = await resolveSignupEmailChallenge({ req, res, expectedEmail: normalizedEmail });
        if (resolved.error) {
            return res.status(401).json({
                success: false,
                message: resolved.error
            });
        }

        const { challenge } = resolved;
        if (Number(challenge.attemptsUsed || 0) >= Number(challenge.maxAttempts || SIGNUP_EMAIL_MAX_ATTEMPTS)) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearSignupEmailChallengeCookie(res);
            return res.status(429).json({
                success: false,
                message: 'Too many invalid verification attempts. Request a new code.'
            });
        }

        const isValidCode = isTwoFactorCodeMatch(String(emailVerificationCode).trim(), challenge.codeHash);
        if (!isValidCode) {
            challenge.attemptsUsed = Number(challenge.attemptsUsed || 0) + 1;
            const attemptsRemaining = Math.max(0, Number(challenge.maxAttempts || SIGNUP_EMAIL_MAX_ATTEMPTS) - Number(challenge.attemptsUsed || 0));
            if (attemptsRemaining === 0) {
                challenge.isConsumed = true;
                challenge.consumedAt = new Date();
                clearSignupEmailChallengeCookie(res);
            }
            await challenge.save();

            return res.status(attemptsRemaining === 0 ? 429 : 401).json({
                success: false,
                message: attemptsRemaining === 0
                    ? 'Too many invalid verification attempts. Request a new code.'
                    : 'Invalid email verification code',
                attemptsRemaining
            });
        }

        // Hash password
        const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

        // Create new user with PENDING_SETUP master password (will be set later)
        const newUser = new User({
            email: normalizedEmail,
            passwordHash,
            firstname,
            lastname,
            isEmailVerified: true,
            masterPasswordHash: 'PENDING_SETUP' // User will set this during first login
        });

        await newUser.save();

        challenge.attemptsUsed = Number(challenge.attemptsUsed || 0) + 1;
        challenge.isConsumed = true;
        challenge.consumedAt = new Date();
        await challenge.save();
        clearSignupEmailChallengeCookie(res);

        console.log(`User registered: ${email}`);

        return res.status(201).json({
            success: true,
            message: 'User registered successfully',
            data: {
                _id: newUser._id,
                email: newUser.email,
                firstname: newUser.firstname,
                lastname: newUser.lastname,
                role: newUser.role,
                masterPasswordSalt: newUser.masterPasswordSalt
            }
        });
    } catch (error) {
        console.error('Registration error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Login user
 * POST /api/auth/login
 * Body: { email, password }
 */
export const login = async (req, res) => {
    try {
        const { email, password } = req.body;
        const normalizedEmail = normalizeEmail(email);

        // Validation
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Email and password are required'
            });
        }

        if (!isAllowedEmailDomain(normalizedEmail)) {
            return res.status(403).json({
                success: false,
                message: 'Email domain is not allowed for this workspace'
            });
        }

        // Find user by email
        const user = await User.findOne({ email: normalizedEmail }).select('email mobile isActive isDeleted failedLoginAttempts lockUntil lastFailedLoginAt +passwordHash');
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password'
            });
        }

        if (!user.isActive || user.isDeleted) {
            return res.status(403).json({
                success: false,
                message: 'Account is disabled. Please contact an administrator.'
            });
        }

        if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
            const retryAfterSeconds = Math.ceil((new Date(user.lockUntil).getTime() - Date.now()) / 1000);
            return res.status(429).json({
                success: false,
                message: 'Account temporarily locked due to repeated failed login attempts',
                retryAfterSeconds
            });
        }

        // Verify password
        const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
        if (!isPasswordValid) {
            await trackFailedLoginAttempt(user, req);
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password'
            });
        }

        await clearFailedLoginState(user);

        const challenge = await createLoginTwoFactorChallenge({ req, res, user });

        return res.status(202).json({
            success: true,
            requiresTwoFactor: true,
            message: 'Verification code sent. Complete two-factor authentication to continue.',
            data: {
                challengeId: challenge.challengeId,
                expiresAt: challenge.expiresAt,
                expiresInSeconds: challenge.expiresInSeconds,
                resendAfterSeconds: challenge.resendAfterSeconds,
                channels: challenge.channels
            }
        });
    } catch (error) {
        console.error('Login error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Verify login 2FA code and issue authenticated session.
 * POST /api/auth/2fa/verify
 * Body: { code }
 */
export const verifyLoginTwoFactorCode = async (req, res) => {
    try {
        const code = String(req.body?.code || '').trim();
        if (!/^\d{6}$/.test(code)) {
            return res.status(400).json({
                success: false,
                message: 'A valid 6-digit code is required'
            });
        }

        const challengeToken = getTwoFactorTokenFromRequest(req);
        if (!challengeToken) {
            return res.status(401).json({
                success: false,
                message: 'Two-factor authentication session expired. Please sign in again.'
            });
        }

        const challengeTokenHash = hashTwoFactorValue(challengeToken);
        const challenge = await TwoFactorChallenge.findOne({
            challengeTokenHash,
            purpose: 'login'
        }).select('+codeHash +challengeTokenHash');

        if (!challenge || challenge.isConsumed) {
            clearTwoFactorChallengeCookie(res);
            return res.status(401).json({
                success: false,
                message: 'Two-factor authentication session is no longer valid. Please sign in again.'
            });
        }

        const now = Date.now();
        const isExpired = new Date(challenge.expiresAt).getTime() <= now;
        if (isExpired) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearTwoFactorChallengeCookie(res);
            return res.status(401).json({
                success: false,
                message: 'Verification code expired. Please sign in again.'
            });
        }

        if (Number(challenge.attemptsUsed || 0) >= Number(challenge.maxAttempts || TWO_FACTOR_MAX_ATTEMPTS)) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearTwoFactorChallengeCookie(res);
            return res.status(429).json({
                success: false,
                message: 'Too many invalid verification attempts. Please sign in again.'
            });
        }

        const isValidCode = isTwoFactorCodeMatch(code, challenge.codeHash);
        if (!isValidCode) {
            challenge.attemptsUsed = Number(challenge.attemptsUsed || 0) + 1;

            const attemptsRemaining = Math.max(0, Number(challenge.maxAttempts || TWO_FACTOR_MAX_ATTEMPTS) - Number(challenge.attemptsUsed || 0));
            if (attemptsRemaining === 0) {
                challenge.isConsumed = true;
                challenge.consumedAt = new Date();
                clearTwoFactorChallengeCookie(res);
            }

            await challenge.save();

            if (attemptsRemaining === 0) {
                return res.status(429).json({
                    success: false,
                    message: 'Too many invalid verification attempts. Please sign in again.'
                });
            }

            return res.status(401).json({
                success: false,
                message: 'Invalid verification code',
                attemptsRemaining
            });
        }

        challenge.attemptsUsed = Number(challenge.attemptsUsed || 0) + 1;
        challenge.isConsumed = true;
        challenge.consumedAt = new Date();
        await challenge.save();

        const user = await User.findById(challenge.userId).select('email role firstname lastname gender mobile imageUrl inactivityTimeout masterPasswordSalt sessionVersion lastLogin isActive isDeleted +refreshToken');
        if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
            clearTwoFactorChallengeCookie(res);
            return res.status(401).json({
                success: false,
                message: 'Authentication failed. Please sign in again.'
            });
        }

        const userData = await issueAuthenticatedSession({
            req,
            res,
            user,
            requestedEmail: user.email
        });

        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({
            success: true,
            message: 'Two-factor verification successful',
            data: userData
        });
    } catch (error) {
        console.error('2FA verification error:', error);
        clearTwoFactorChallengeCookie(res);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Resend login 2FA code for the active challenge cookie.
 * POST /api/auth/2fa/resend
 */
export const resendLoginTwoFactorCode = async (req, res) => {
    try {
        const challengeToken = getTwoFactorTokenFromRequest(req);
        if (!challengeToken) {
            return res.status(401).json({
                success: false,
                message: 'Two-factor authentication session expired. Please sign in again.'
            });
        }

        const challengeTokenHash = hashTwoFactorValue(challengeToken);
        const challenge = await TwoFactorChallenge.findOne({
            challengeTokenHash,
            purpose: 'login'
        });

        if (!challenge || challenge.isConsumed) {
            clearTwoFactorChallengeCookie(res);
            return res.status(401).json({
                success: false,
                message: 'Two-factor authentication session is no longer valid. Please sign in again.'
            });
        }

        const now = Date.now();
        if (new Date(challenge.expiresAt).getTime() <= now) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearTwoFactorChallengeCookie(res);
            return res.status(401).json({
                success: false,
                message: 'Verification code expired. Please sign in again.'
            });
        }

        if (Number(challenge.resendCount || 0) >= Number(challenge.maxResends || TWO_FACTOR_MAX_RESENDS)) {
            return res.status(429).json({
                success: false,
                message: 'Maximum resend attempts reached. Please sign in again.'
            });
        }

        const lastSentAtMs = new Date(challenge.lastSentAt || challenge.createdAt).getTime();
        const resendAvailableAtMs = lastSentAtMs + TWO_FACTOR_RESEND_COOLDOWN_MS;
        if (resendAvailableAtMs > now) {
            return res.status(429).json({
                success: false,
                message: 'Please wait before requesting another verification code',
                retryAfterSeconds: Math.max(1, Math.ceil((resendAvailableAtMs - now) / 1000))
            });
        }

        const user = await User.findById(challenge.userId).select('email mobile isActive isDeleted');
        if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
            challenge.isConsumed = true;
            challenge.consumedAt = new Date();
            await challenge.save();
            clearTwoFactorChallengeCookie(res);
            return res.status(401).json({
                success: false,
                message: 'Authentication failed. Please sign in again.'
            });
        }

        const newCode = generateTwoFactorCode();
        const expiresAt = new Date(now + TWO_FACTOR_CODE_TTL_MS);
        const expiresMinutes = Math.max(1, Math.ceil(TWO_FACTOR_CODE_TTL_MS / (60 * 1000)));
        const deliveryResult = await sendTwoFactorCode({
            email: user.email,
            mobile: user.mobile,
            code: newCode,
            expiresMinutes
        });

        challenge.codeHash = hashTwoFactorValue(newCode);
        challenge.lastSentAt = new Date(now);
        challenge.resendCount = Number(challenge.resendCount || 0) + 1;
        challenge.expiresAt = expiresAt;
        challenge.delivery = {
            email: {
                target: user.email,
                sent: Boolean(deliveryResult?.delivery?.email)
            },
            sms: {
                target: user.mobile || null,
                sent: Boolean(deliveryResult?.delivery?.sms)
            }
        };
        await challenge.save();

        setTwoFactorChallengeCookie(res, challengeToken);

        return res.status(200).json({
            success: true,
            message: 'Verification code resent',
            data: {
                expiresAt,
                expiresInSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
                resendAfterSeconds: Math.max(1, Math.ceil(TWO_FACTOR_RESEND_COOLDOWN_MS / 1000)),
                channels: deliveryResult.channels,
                resendCount: challenge.resendCount,
                maxResends: challenge.maxResends
            }
        });
    } catch (error) {
        console.error('2FA resend error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Refresh access token
 * POST /api/auth/refresh
 * Uses HttpOnly refresh token cookie
 */
export const refreshAccessToken = async (req, res) => {
    try {
        const refreshToken = getRefreshTokenFromRequest(req);

        if (!refreshToken) {
            return res.status(400).json({
                success: false,
                message: 'Refresh token is required'
            });
        }

        // Verify refresh token
        const decoded = verifyRefreshToken(refreshToken);

        // Find user and verify refresh token matches
        const user = await User.findById(decoded.userId).select('email role isActive isDeleted sessionVersion +refreshToken');
        if (!user || !isRefreshTokenMatch(refreshToken, user.refreshToken) || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
            return res.status(401).json({
                success: false,
                message: 'Invalid refresh token'
            });
        }

        if (Number(decoded.sv ?? 0) !== Number(user.sessionVersion ?? 0)) {
            return res.status(401).json({
                success: false,
                message: 'Session is no longer valid. Please login again.'
            });
        }

        // Generate new tokens
        const newAccessToken = generateAccessToken(user._id.toString(), user.email, user.role, user.sessionVersion);
        const newRefreshToken = generateRefreshToken(user._id.toString(), user.email, user.role, user.sessionVersion);

        // Update refresh token in database (token rotation for security)
        user.refreshToken = hashRefreshToken(newRefreshToken);
        await user.save();

        await Session.updateMany(
            {
                userId: user._id,
                refreshTokenHash: hashRefreshToken(refreshToken),
                isRevoked: false
            },
            {
                $set: {
                    refreshTokenHash: user.refreshToken,
                    lastUsedAt: new Date(),
                    userAgent: getClientUserAgent(req),
                    ipAddress: getClientIp(req)
                }
            }
        );

        setAccessTokenCookie(res, newAccessToken);
        setRefreshTokenCookie(res, newRefreshToken);

        if (process.env.NODE_ENV !== 'production') {
            console.log(`Token refreshed for user: ${user.email}`);
        }

        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({
            success: true,
            message: 'Token refreshed successfully',
            data: {
                _id: user._id,
                email: user.email,
                firstname: user.firstname,
                lastname: user.lastname,
                role: user.role,
                gender: user.gender,
                mobile: user.mobile,
                imageUrl: user.imageUrl,
                inactivityTimeout: user.inactivityTimeout,
                masterPasswordSalt: user.masterPasswordSalt
            }
        });
    } catch (error) {
        console.error('Token refresh error:', error);
        clearAccessTokenCookie(res);
        clearRefreshTokenCookie(res);
        clearTwoFactorChallengeCookie(res);
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired refresh token'
        });
    }
};

/**
 * Logout user
 * POST /api/auth/logout
 * Headers: { Authorization: Bearer <accessToken> }
 */
export const logout = async (req, res) => {
    try {
        const userId = req.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        // Invalidate refresh token and all currently issued access tokens.
        await User.findByIdAndUpdate(userId, {
            $set: { refreshToken: null },
            $inc: { sessionVersion: 1 }
        });
        await Session.updateMany(
            { userId, isRevoked: false },
            { $set: { isRevoked: true, revokedAt: new Date() } }
        );
        disconnectUserSockets(userId, 'logout');
        clearAccessTokenCookie(res);
        clearRefreshTokenCookie(res);
        clearTwoFactorChallengeCookie(res);

        console.log(`User logged out: ${userId}`);

        return res.status(200).json({
            success: true,
            message: 'Logged out successfully'
        });
    } catch (error) {
        console.error('Logout error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Get current user profile
 * GET /api/auth/me
 * Headers: { Authorization: Bearer <accessToken> }
 */
export const getMe = async (req, res) => {
    try {
        const userId = req.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const user = await User.findById(userId).select('-passwordHash -refreshToken');

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        const accessPolicy = await resolveVaultAccessPolicy(userId);

        return res.status(200).json({
            success: true,
            data: {
                ...user.toObject(),
                accessPolicy
            }
        });
    } catch (error) {
        console.error('Get user error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Update user profile
 * PATCH /api/auth/update-profile
 * Headers: { Authorization: Bearer <accessToken> }
 */
export const updateProfile = async (req, res) => {
    try {
        const userId = req.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const { firstname, lastname, gender, mobile, imageUrl, inactivityTimeout } = req.body;

        if (imageUrl !== undefined) {
            return res.status(400).json({
                success: false,
                message: 'Use /api/user/profile-image endpoint to update profile pictures'
            });
        }

        // Build update object with only provided fields
        const updateData = {};
        if (firstname !== undefined) updateData.firstname = firstname;
        if (lastname !== undefined) updateData.lastname = lastname;
        if (gender !== undefined) updateData.gender = gender;
        if (mobile !== undefined) updateData.mobile = mobile;
        if (inactivityTimeout !== undefined) updateData.inactivityTimeout = inactivityTimeout;

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({
                success: false,
                message: 'No fields to update'
            });
        }

        const user = await User.findByIdAndUpdate(
            userId,
            updateData,
            { new: true, runValidators: true }
        ).select('-passwordHash -refreshToken');

        return res.status(200).json({
            success: true,
            message: 'Profile updated successfully',
            data: user
        });
    } catch (error) {
        console.error('Update profile error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Change password
 * POST /api/auth/change-password
 * Headers: { Authorization: Bearer <accessToken> }
 * Body: { currentPassword, newPassword }
 */
export const changePassword = async (req, res) => {
    try {
        const userId = req.userId;
        const { currentPassword, newPassword } = req.body;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        if (!currentPassword || !newPassword) {
            return res.status(400).json({
                success: false,
                message: 'Current and new passwords are required'
            });
        }

        if (newPassword.length < 12) {
            return res.status(400).json({
                success: false,
                message: 'New password must be at least 12 characters long'
            });
        }

        const user = await User.findById(userId).select('+passwordHash');
        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Verify current password
        const isPasswordValid = await bcrypt.compare(currentPassword, user.passwordHash);
        if (!isPasswordValid) {
            return res.status(401).json({
                success: false,
                message: 'Current password is incorrect'
            });
        }

        // Hash new password
        const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

        // Update password and invalidate all active sessions.
        user.passwordHash = newPasswordHash;
        user.refreshToken = null;
        user.sessionVersion = Number(user.sessionVersion || 0) + 1;
        await user.save();
        await Session.updateMany(
            { userId: user._id, isRevoked: false },
            { $set: { isRevoked: true, revokedAt: new Date() } }
        );
        disconnectUserSockets(userId, 'password_changed');
        clearAccessTokenCookie(res);
        clearRefreshTokenCookie(res);

        console.log(`Password changed for user: ${user.email}`);

        return res.status(200).json({
            success: true,
            message: 'Password changed successfully'
        });
    } catch (error) {
        console.error('Change password error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
};

/**
 * Check authentication status silently (prevents 401/400 console errors on initial load)
 * GET /api/auth/session-status
 */
export const checkAuthStatus = async (req, res) => {
    try {
        // Verify the access token cookie (read-only - no token rotation).
        // Using the access token here avoids the race condition that occurred when
        // multiple concurrent rapid-refresh requests all tried to rotate the same
        // refresh token, causing hash mismatches and false isAuthenticated:false responses.
        const accessToken = req.cookies?.[ACCESS_COOKIE_NAME];

        if (!accessToken) {
            return res.status(200).json({
                success: true,
                isAuthenticated: false,
                data: null
            });
        }

        // Verify access token (throws if expired or invalid)
        const decoded = verifyAccessToken(accessToken);

        // Minimal DB fetch - just confirm the user is still active
        const user = await User.findById(decoded.userId).select(
            'email role firstname lastname gender mobile imageUrl inactivityTimeout masterPasswordSalt isActive isDeleted sessionVersion'
        );

        if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
            return res.status(200).json({
                success: true,
                isAuthenticated: false,
                data: null
            });
        }

        // Reject if the token was issued for a superseded session version
        if (Number(decoded.sv ?? 0) !== Number(user.sessionVersion ?? 0)) {
            return res.status(200).json({
                success: true,
                isAuthenticated: false,
                data: null
            });
        }

        const accessPolicy = await resolveVaultAccessPolicy(user._id);

        return res.status(200).json({
            success: true,
            isAuthenticated: true,
            data: {
                _id: user._id,
                email: user.email,
                firstname: user.firstname,
                lastname: user.lastname,
                role: user.role,
                gender: user.gender,
                mobile: user.mobile,
                imageUrl: user.imageUrl,
                inactivityTimeout: user.inactivityTimeout,
                masterPasswordSalt: user.masterPasswordSalt,
                accessPolicy
            }
        });
    } catch (error) {
        // Access token expired or invalid — not an error, just not authenticated.
        return res.status(200).json({
            success: true,
            isAuthenticated: false,
            data: null
        });
    }
};

