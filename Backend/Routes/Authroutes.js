import express from 'express';
import { 
    getCsrfToken,
    requestSignupEmailVerificationCode,
    resendSignupEmailVerificationCode,
    register, 
    login, 
    verifyLoginTwoFactorCode,
    resendLoginTwoFactorCode,
    logout, 
    refreshAccessToken, 
    getMe, 
    updateProfile,
    changePassword,
    requestPasswordReset,
    resetPassword,
    checkAuthStatus
} from '../Controllers/Authcontroller.js';
import { requireAuth } from '../Middleware/auth.js';
import rateLimit from 'express-rate-limit';

const router = express.Router();

const normalizeLimiterEmail = (value) => String(value || '').trim().toLowerCase();

// Rate limiting for auth endpoints
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // Limit each IP to 5 requests per windowMs
    message: 'Too many login attempts, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
});

const loginAccountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 8,
    message: 'Too many login attempts for this account, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
        const emailKey = normalizeLimiterEmail(req.body?.email);
        return emailKey || req.ip;
    }
});

const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: process.env.NODE_ENV === 'production' ? 10 : 50,
    message: 'Too many registration attempts, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
});

const registerCodeRequestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'production' ? 8 : 25,
    message: 'Too many verification code requests, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const registerCodeResendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'production' ? 8 : 25,
    message: 'Too many verification code resend attempts, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const refreshLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20,
    message: 'Too many token refresh attempts, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
});

const twoFactorVerifyLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 12,
    message: 'Too many verification attempts, please sign in again',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const twoFactorResendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 8,
    message: 'Too many code resend attempts, please sign in again',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const passwordResetRequestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'production' ? 5 : 15,
    message: 'Too many password reset requests, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

const passwordResetSubmitLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many password reset attempts, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
});

// Public routes
router.get('/csrf-token', getCsrfToken);
router.post('/register/request-code', registerCodeRequestLimiter, requestSignupEmailVerificationCode);
router.post('/register/resend-code', registerCodeResendLimiter, resendSignupEmailVerificationCode);
router.post('/register', registerLimiter, register);
router.post('/login', loginLimiter, loginAccountLimiter, login);
router.post('/2fa/verify', twoFactorVerifyLimiter, verifyLoginTwoFactorCode);
router.post('/2fa/resend', twoFactorResendLimiter, resendLoginTwoFactorCode);
router.post('/refresh', refreshLimiter, refreshAccessToken);
router.post('/forgot-password', passwordResetRequestLimiter, requestPasswordReset);
router.post('/reset-password', passwordResetSubmitLimiter, resetPassword);
router.get('/session-status', checkAuthStatus);

// Protected routes (require authentication)
router.post('/logout', requireAuth, logout);
router.get('/me', requireAuth, getMe);
router.patch('/update-profile', requireAuth, updateProfile);
router.post('/change-password', requireAuth, changePassword);

export default router;
