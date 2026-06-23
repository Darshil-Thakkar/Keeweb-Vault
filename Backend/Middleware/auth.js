import jwt from 'jsonwebtoken';
import User from '../Models/Usermodel.js';
import Password from '../Models/Passwordmodel.js';
import Folder from '../Models/Foldermodel.js';
import { isAllowedEmailDomain } from '../services/emailPolicy.js';

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
const ACCESS_COOKIE_NAME = process.env.ACCESS_COOKIE_NAME || 'kw_access';
const ALLOW_BEARER_TOKENS = String(process.env.ALLOW_BEARER_TOKENS || '').trim().toLowerCase() === 'true';
const ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_ACCESS_EXPIRES_IN || '15m';
const REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
const VAULT_STEPUP_TTL_SECONDS = Math.max(60, Number(process.env.VAULT_STEPUP_TTL_SECONDS || 600));

if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
}

if (!JWT_REFRESH_SECRET || JWT_REFRESH_SECRET.length < 32) {
    throw new Error('JWT_REFRESH_SECRET must be set and at least 32 characters long');
}

/**
 * Middleware to verify JWT access token
 * Extracts userId from verified token and attaches to req.userId
 */
export const requireAuth = (req, res, next) => {
    const authHeader = req.headers.authorization;
    const hasBearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ');
    const bearerToken = hasBearer ? authHeader.slice(7) : null;
    const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
    const hasBrowserOrigin = Boolean(req.get('origin') || req.get('sec-fetch-site'));
    const scopedBearerToken = (!hasBrowserOrigin && ALLOW_BEARER_TOKENS) ? bearerToken : null;
    const token = (typeof cookieToken === 'string' && cookieToken.trim())
        ? cookieToken.trim()
        : scopedBearerToken;
    
    if (!token) {
        return res.status(401).json({ 
            error: 'Unauthorized',
            message: 'No authentication token provided' 
        });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });

        if (decoded.type !== 'access') {
            return res.status(401).json({
                error: 'Unauthorized',
                message: 'Invalid access token type'
            });
        }
        
        const attachAndContinue = async () => {
            const user = await User.findById(decoded.userId).select('email role isActive isDeleted sessionVersion');
            if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
                return res.status(401).json({
                    error: 'Unauthorized',
                    message: 'User account is not active'
                });
            }

            const tokenSessionVersion = Number(decoded.sv ?? 0);
            const currentSessionVersion = Number(user.sessionVersion ?? 0);
            if (!Number.isFinite(tokenSessionVersion) || tokenSessionVersion !== currentSessionVersion) {
                return res.status(401).json({
                    error: 'Unauthorized',
                    message: 'Session is no longer valid. Please login again.'
                });
            }

            req.userId = decoded.userId;
            req.userEmail = user.email;
            req.userRole = user.role || decoded.role || 'user';
            req.sessionVersion = currentSessionVersion;
            return next();
        };

        attachAndContinue().catch((dbError) => {
            console.error('Token user lookup failed:', dbError.message);
            return res.status(401).json({
                error: 'Unauthorized',
                message: 'Invalid authentication token'
            });
        });
    } catch (error) {
        console.error("Token verification failed:", error.message);
        
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ 
                error: 'Token Expired',
                message: 'Your session has expired. Please login again.' 
            });
        }
        
        return res.status(401).json({ 
            error: 'Unauthorized',
            message: 'Invalid authentication token' 
        });
    }
};

/**
 * Generate JWT access token
 */
export const generateAccessToken = (userId, email, role = 'user', sessionVersion = 0) => {
    return jwt.sign(
        { 
            userId, 
            email,
            role,
            sv: Number(sessionVersion ?? 0),
            type: 'access'
        },
        JWT_SECRET,
        {
            expiresIn: ACCESS_TOKEN_EXPIRES_IN,
            algorithm: 'HS256'
        } // Short-lived access token
    );
};

/**
 * Generate JWT refresh token
 */
export const generateRefreshToken = (userId, email, role = 'user', sessionVersion = 0) => {
    return jwt.sign(
        { 
            userId, 
            email,
            role,
            sv: Number(sessionVersion ?? 0),
            type: 'refresh'
        },
        JWT_REFRESH_SECRET,
        {
            expiresIn: REFRESH_TOKEN_EXPIRES_IN,
            algorithm: 'HS256'
        } // Long-lived refresh token
    );
};

/**
 * Verify and decode refresh token
 */
export const verifyRefreshToken = (token) => {
    try {
        const decoded = jwt.verify(token, JWT_REFRESH_SECRET, { algorithms: ['HS256'] });
        if (decoded.type !== 'refresh') {
            throw new Error('Invalid token type');
        }
        return decoded;
    } catch (error) {
        throw new Error('Invalid refresh token');
    }
};

/**
 * Verify and decode an access token.
 * Used by session-status endpoint for read-only auth checks (no DB writes).
 */
export const verifyAccessToken = (token) => {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (decoded.type !== 'access') {
        throw new Error('Invalid access token type');
    }
    return decoded;
};


/**
 * WebSocket token verification for Socket.IO connections
 */
export const verifyWebSocketToken = async (token) => {
    if (!token) {
        throw new Error('Authentication failed: No token provided');
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
        if (decoded.type !== 'access') {
            throw new Error('Invalid token type');
        }

        const user = await User.findById(decoded.userId).select('email role isActive isDeleted sessionVersion');
        if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
            throw new Error('User account is not active');
        }

        const tokenSessionVersion = Number(decoded.sv ?? 0);
        const currentSessionVersion = Number(user.sessionVersion ?? 0);
        if (!Number.isFinite(tokenSessionVersion) || tokenSessionVersion !== currentSessionVersion) {
            throw new Error('Session is no longer valid');
        }

        return {
            sub: decoded.userId,
            userId: decoded.userId,
            role: user.role || decoded.role || 'user',
            sessionVersion: currentSessionVersion
        };
    } catch (error) {
        console.error("Socket Auth: Verification failed", error.message);
        throw new Error('Authentication failed: Invalid token');
    }
};

/**
 * Authorization middleware for role-gated routes.
 */
export const requireRole = (requiredRole) => (req, res, next) => {
    const userRole = req.userRole || 'user';
    if (userRole !== requiredRole) {
        if (requiredRole === 'admin') {
            return res.status(404).json({
                error: 'Not Found',
                message: 'The requested resource was not found'
            });
        }
        return res.status(403).json({
            error: 'Forbidden',
            message: 'You do not have permission to perform this action'
        });
    }
    return next();
};

/**
 * Authorization middleware allowing any role in the provided list.
 */
export const requireAnyRole = (roles) => (req, res, next) => {
    const allowedRoles = Array.isArray(roles) ? roles : [];
    const userRole = req.userRole || 'user';

    if (!allowedRoles.includes(userRole)) {
        if (allowedRoles.includes('admin') && allowedRoles.length === 1) {
            return res.status(404).json({
                error: 'Not Found',
                message: 'The requested resource was not found'
            });
        }
        return res.status(403).json({
            error: 'Forbidden',
            message: 'You do not have permission to perform this action'
        });
    }

    return next();
};

const buildActiveShareFilter = (userId, now = new Date()) => ({
    shares: {
        $elemMatch: {
            userId: String(userId),
            revokedAt: null,
            $or: [
                { validityExpiresAt: null },
                { validityExpiresAt: { $gt: now } }
            ]
        }
    }
});

export const resolveVaultAccessPolicy = async (userId) => {
    const normalizedUserId = String(userId || '').trim();
    if (!normalizedUserId) {
        return {
            hasOwnedVaultData: false,
            hasSharedVaultAccess: false,
            isSharedOnlyRecipient: false
        };
    }

    const now = new Date();
    const [hasOwnedPassword, hasOwnedFolder, hasSharedPassword, hasSharedFolder] = await Promise.all([
        Password.exists({ userId: normalizedUserId, isDeleted: false }),
        Folder.exists({ userId: normalizedUserId, isDeleted: false }),
        Password.exists({ isDeleted: false, ...buildActiveShareFilter(normalizedUserId, now) }),
        Folder.exists({ isDeleted: false, ...buildActiveShareFilter(normalizedUserId, now) })
    ]);

    const hasOwnedVaultData = Boolean(hasOwnedPassword || hasOwnedFolder);
    const hasSharedVaultAccess = Boolean(hasSharedPassword || hasSharedFolder);

    return {
        hasOwnedVaultData,
        hasSharedVaultAccess,
        isSharedOnlyRecipient: !hasOwnedVaultData && hasSharedVaultAccess
    };
};

export const requireNotSharedOnlyRecipient = async (req, res, next) => {
    try {
        if (!req.userId) {
            return res.status(401).json({
                error: 'Unauthorized',
                message: 'Authentication required'
            });
        }

        const policy = req.accessPolicy || await resolveVaultAccessPolicy(req.userId);
        req.accessPolicy = policy;

        if (policy.isSharedOnlyRecipient) {
            return res.status(403).json({
                success: false,
                error: 'Forbidden',
                code: 'SHARED_ONLY_POLICY_ENFORCED',
                message: 'This account has shared-only access. Vault modifications are disabled by policy.'
            });
        }

        return next();
    } catch (error) {
        console.error('Shared-only policy check failed:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Unable to enforce access policy'
        });
    }
};

/**
 * Issue a short-lived token proving recent vault password verification.
 */
export const generateVaultStepupToken = (userId, email, scopes = ['recover', 'key_write'], sessionVersion = 0) => {
    return jwt.sign(
        {
            userId,
            email,
            sv: Number(sessionVersion ?? 0),
            type: 'vault_stepup',
            scopes: Array.isArray(scopes) ? scopes : ['recover', 'key_write']
        },
        JWT_SECRET,
        {
            expiresIn: VAULT_STEPUP_TTL_SECONDS,
            algorithm: 'HS256'
        }
    );
};

/**
 * Verify vault step-up token and return decoded claims.
 */
export const verifyVaultStepupToken = (token) => {
    if (!token || typeof token !== 'string') {
        throw new Error('Missing vault verification token');
    }

    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (decoded.type !== 'vault_stepup') {
        throw new Error('Invalid vault verification token type');
    }

    return decoded;
};