import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { getReadableErrorMessage } from '../utils/errorMessages';
import { getVaultStepupToken, clearVaultStepupToken } from '../utils/vaultStepup';
import { attachCsrfHeader, ensureCsrfToken, clearStoredCsrfToken } from '../utils/csrf';
import { beginVaultScopedRequest, shouldSilenceVaultRequestError } from '../utils/vaultNetworkGuard';

const AuthContext = createContext();

const rawApiUrl = import.meta.env.VITE_API_URL;
const API_URL = (typeof rawApiUrl === 'string' && rawApiUrl.trim()
    ? rawApiUrl.trim().replace(/\/+$/, '')
    : 'http://localhost:8000');

const AUTH_EVENT_STORAGE_KEY = 'auth:event';
const AUTH_SESSION_HINT_KEY = 'auth:session_hint';

const hasSessionHint = () => {
    try {
        return localStorage.getItem(AUTH_SESSION_HINT_KEY) === '1';
    } catch {
        return false;
    }
};

const setSessionHint = (value) => {
    try {
        if (value) {
            localStorage.setItem(AUTH_SESSION_HINT_KEY, '1');
        } else {
            localStorage.removeItem(AUTH_SESSION_HINT_KEY);
        }
    } catch {
        // Ignore storage write failures.
    }
};

const clearLegacyLocalAuth = () => {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user');
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    sessionStorage.removeItem('user');
};

const getMasterPasswordPendingKey = (userId) => `masterPasswordIsPending:${userId}`;
const getMasterPasswordSetKey = (userId) => `masterPasswordIsSet:${userId}`;

const resolveImageUrl = (rawImageUrl) => {
    if (typeof rawImageUrl !== 'string') return '';

    const trimmed = rawImageUrl.trim();
    if (!trimmed) return '';
    if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) return `${API_URL}${trimmed}`;

    return trimmed;
};

const normalizeUser = (rawUser) => {
    if (!rawUser || typeof rawUser !== 'object') return null;
    return {
        ...rawUser,
        imageUrl: resolveImageUrl(rawUser.imageUrl),
        role: rawUser.role || 'user'
    };
};

const isCsrfFailureResponse = (error) => {
    const status = Number(error?.response?.status || 0);
    if (status !== 403) return false;
    const message = String(error?.response?.data?.message || '').toLowerCase();
    return message.includes('csrf validation failed') || message.includes('csrf token mismatch');
};

const isAuthExpiredResponse = (error) => {
    const status = Number(error?.response?.status || 0);
    if (status !== 401) return false;
    const message = String(error?.response?.data?.message || '').toLowerCase();
    return message.includes('session has expired') || message.includes('token expired');
};

const VAULT_PROTECTED_PREFIXES = [
    '/api/password',
    '/api/folder',
    '/api/tag',
    '/api/team',
    '/api/admin',
    '/api/user/public-key',
    '/api/user/vault-keys',
    '/api/user/recover-password-keys',
    '/api/user/escrow-config'
];

const isVaultProtectedRequest = (url) => {
    const normalized = String(url || '').split('?')[0].trim().toLowerCase();
    if (!normalized) return false;
    return VAULT_PROTECTED_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};

const isFormDataPayload = (value) => {
    return typeof FormData !== 'undefined' && value instanceof FormData;
};

const postWithCsrfRetry = async (url, body = {}) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const error = new Error('No internet connection');
        error.isOffline = true;
        error.response = {
            status: 0,
            data: {
                success: false,
                message: 'You are currently offline. Please check your internet connection.'
            }
        };
        throw error;
    }

    try {
        const csrfToken = await ensureCsrfToken(API_URL);
        return await axios.post(
            url,
            body,
            {
                withCredentials: true,
                headers: {
                    'x-csrf-token': csrfToken
                }
            }
        );
    } catch (error) {
        if (!isCsrfFailureResponse(error)) {
            throw error;
        }

        clearStoredCsrfToken();
        const freshToken = await ensureCsrfToken(API_URL, { forceRefresh: true });
        return axios.post(
            url,
            body,
            {
                withCredentials: true,
                headers: {
                    'x-csrf-token': freshToken
                }
            }
        );
    }
};

let refreshTokenPromise = null;
const isRefreshing = { current: false };

const createAuthAxios = ({ onAuthFailure, onUserRefreshed }) => {
    const instance = axios.create({
        baseURL: API_URL,
        withCredentials: true,
        headers: {
            'Content-Type': 'application/json'
        }
    });

    instance.interceptors.request.use(
        async (config) => {
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
                const error = new Error('No internet connection');
                error.isOffline = true;
                error.response = {
                    status: 0,
                    data: {
                        success: false,
                        message: 'You are currently offline. Please check your internet connection.'
                    }
                };
                return Promise.reject(error);
            }

            const requestUrl = String(config.url || '');

            if (isFormDataPayload(config?.data)) {
                config.headers = {
                    ...(config.headers || {}),
                    'Content-Type': undefined,
                    'content-type': undefined
                };
            }

            if (config?.vaultScoped !== false && isVaultProtectedRequest(requestUrl)) {
                const vaultRequestScope = beginVaultScopedRequest(config?.signal);
                config.signal = vaultRequestScope.signal;
                config._vaultRequestScope = vaultRequestScope;
            }

            const vaultStepupToken = getVaultStepupToken();
            const requiresVaultStepupHeader = requestUrl.includes('/api/user/recover-password-keys') || requestUrl.includes('/api/user/vault-keys');
            if (vaultStepupToken && requiresVaultStepupHeader) {
                config.headers = {
                    ...(config.headers || {}),
                    'x-vault-stepup-token': vaultStepupToken
                };
            }

            return attachCsrfHeader(config, API_URL);
        },
        (error) => Promise.reject(error)
    );

    instance.interceptors.response.use(
        (response) => {
            const vaultRequestScope = response?.config?._vaultRequestScope;
            try {
                vaultRequestScope?.assertFresh?.();
            } finally {
                vaultRequestScope?.finalize?.();
            }

            return response;
        },
        async (error) => {
            const originalRequest = error?.config;
            const vaultRequestScope = originalRequest?._vaultRequestScope;
            vaultRequestScope?.finalize?.();

            if (shouldSilenceVaultRequestError(error)) {
                return Promise.reject(error);
            }

            if (isCsrfFailureResponse(error) && originalRequest && !originalRequest._csrfRetry) {
                originalRequest._csrfRetry = true;
                try {
                    clearStoredCsrfToken();
                    const freshToken = await ensureCsrfToken(API_URL, { forceRefresh: true });
                    originalRequest.headers = {
                        ...(originalRequest.headers || {}),
                        'x-csrf-token': freshToken
                    };
                    originalRequest.withCredentials = true;
                    return instance(originalRequest);
                } catch (csrfRetryError) {
                    return Promise.reject(csrfRetryError);
                }
            }

            if (error?.response?.status === 401 && originalRequest && !originalRequest._retry) {
                originalRequest._retry = true;

                if (isRefreshing.current) {
                    if (refreshTokenPromise) await refreshTokenPromise;
                    return instance(originalRequest);
                }

                isRefreshing.current = true;
                try {
                    refreshTokenPromise = postWithCsrfRetry(`${API_URL}/api/auth/refresh`, {});
                    const refreshResponse = await refreshTokenPromise;
                    const { data } = refreshResponse.data || {};
                    if (typeof onUserRefreshed === 'function') {
                        onUserRefreshed(normalizeUser(data));
                    }
                    return instance(originalRequest);
                } catch (refreshError) {
                    if (typeof onAuthFailure === 'function') {
                        onAuthFailure();
                    }
                    return Promise.reject(refreshError);
                } finally {
                    isRefreshing.current = false;
                    refreshTokenPromise = null;
                }
            }

            return Promise.reject(error);
        }
    );

    return instance;
};

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [isSignedIn, setIsSignedIn] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState(null);
    const [userData, setUserData] = useState(null);

    const authCheckDoneRef = useRef(false);
    const tabIdRef = useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);

    const clearSensitiveClientState = useCallback(() => {
        clearStoredCsrfToken();
        clearVaultStepupToken();
        clearLegacyLocalAuth();
        try {
            sessionStorage.removeItem('pendingTwoFactorLogin');
        } catch {
            // Ignore storage removal failures.
        }
    }, []);

    const emitAuthEvent = useCallback((type) => {
        try {
            localStorage.setItem(
                AUTH_EVENT_STORAGE_KEY,
                JSON.stringify({
                    type,
                    sourceTabId: tabIdRef.current,
                    ts: Date.now()
                })
            );
        } catch {
            // Ignore cross-tab signaling failures.
        }
    }, []);

    const handleAuthFailure = useCallback(() => {
        clearSensitiveClientState();
        setSessionHint(false);
        setUser(null);
        setIsSignedIn(false);
    }, [clearSensitiveClientState]);


    const getToken = useCallback(() => null, []);

    const applyAuthenticatedUser = useCallback((rawUser) => {
        const normalizedUser = normalizeUser(rawUser);
        if (!normalizedUser) {
            handleAuthFailure();
            return null;
        }

        setUser(normalizedUser);
        setIsSignedIn(true);
        setSessionHint(true);
        return normalizedUser;
    }, [handleAuthFailure]);


    const syncFromCookieRefresh = useCallback(async () => {
        if (isRefreshing.current) {
            if (refreshTokenPromise) await refreshTokenPromise;
            return true;
        }
        isRefreshing.current = true;
        try {
            refreshTokenPromise = postWithCsrfRetry(`${API_URL}/api/auth/refresh`, {});
            const refreshResponse = await refreshTokenPromise;
            const { data } = refreshResponse.data || {};
            const authenticatedUser = applyAuthenticatedUser(data);
            return Boolean(authenticatedUser);
        } finally {
            isRefreshing.current = false;
            refreshTokenPromise = null;
        }
    }, [applyAuthenticatedUser]);

    // Distinguishes definitive auth failure (server says unauthenticated) from transient
    // network errors (timeout, 5xx, rate-limit). Returns:
    //   'authenticated'   – session is valid, user state applied
    //   'unauthenticated' – server explicitly says no session exists
    //   'transient'       – network/server error; cannot determine status
    const syncFromServerSession = useCallback(async () => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            // If offline, trust the session hint and avoid logging the user out.
            return 'transient';
        }

        try {
            // Use the silent session-status endpoint to avoid noisy 400/401 console errors on startup
            const statusResponse = await axios.get(`${API_URL}/api/auth/session-status`, {
                withCredentials: true
            });

            if (statusResponse?.data?.isAuthenticated && statusResponse?.data?.data) {
                const authenticatedUser = applyAuthenticatedUser(statusResponse.data.data);
                return authenticatedUser ? 'authenticated' : 'unauthenticated';
            }
            // Server responded but says not authenticated — definitive.
            return 'unauthenticated';
        } catch (err) {
            const status = Number(err?.response?.status || 0);
            // 401 / 403 are definitive rejections from the server.
            if (status === 401 || status === 403) return 'unauthenticated';
            // Anything else (network error, 5xx, 429, timeout) is transient.
            return 'transient';
        }
    }, [applyAuthenticatedUser]);

    const apiClient = React.useMemo(
        () => createAuthAxios({
            onAuthFailure: handleAuthFailure,
            onUserRefreshed: (normalizedUser) => {
                if (normalizedUser) {
                    setUser(normalizedUser);
                    setIsSignedIn(true);
                }
            }
        }),
        [handleAuthFailure]
    );

    useEffect(() => {
        const checkAuthStatus = async () => {
            if (authCheckDoneRef.current) return;
            authCheckDoneRef.current = true;

            // Single attempt: session-status first, then cookie-refresh fallback.
            // Returns true (authenticated), false (definitively not), or null (transient).
            const attemptAuth = async () => {
                const sessionResult = await syncFromServerSession();
                if (sessionResult === 'authenticated') return true;
                if (sessionResult === 'unauthenticated') return false;

                // session-status was transient – try the refresh endpoint.
                try {
                    const refreshed = await syncFromCookieRefresh();
                    // true = success; false = server replied but no user = definitive
                    return refreshed ? true : false;
                } catch (refreshErr) {
                    const status = Number(refreshErr?.response?.status || 0);
                    if (status === 401 || status === 403) return false; // definitive
                    return null; // network abort / 5xx / 429 = transient
                }
            };

            // Retry schedule (ms). Only used when a session hint exists, meaning the
            // user was previously authenticated. Rapid page refreshes cause browser
            // connection aborts that resolve within a few hundred milliseconds.
            // isLoaded stays false during retries so ProtectedRoute shows its loading
            // fallback rather than redirecting to /.
            const RETRY_DELAYS = hasSessionHint() ? [500, 1000, 1800] : [];

            let result = null;
            try {
                result = await attemptAuth();

                for (let i = 0; i < RETRY_DELAYS.length && result === null; i++) {
                    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[i]));
                    result = await attemptAuth();
                }
            } catch {
                result = null;
            }

            // result === true  → authenticated (applyAuthenticatedUser already ran)
            // result === false → server definitively rejected → log out
            // result === null  → all retries were transient → log out (can't verify)
            if (result !== true) {
                handleAuthFailure();
            }

            setIsLoaded(true);
        };

        checkAuthStatus();
    }, [syncFromServerSession, syncFromCookieRefresh, handleAuthFailure]);

    const fetchUserData = useCallback(async () => {
        try {
            const response = await apiClient.get('/api/user/get');
            if (response.data.success) {
                setUserData(response.data.data);
                return response.data.data;
            }
        } catch (err) {
            console.error('Error fetching user data:', err);
        } finally {
            userDataFetchingRef.current = false;
        }
        return null;
    }, [apiClient]);

    const userDataFetchingRef = useRef(false);
    useEffect(() => {
        if (isSignedIn && !userData) {
            // Ref guard prevents StrictMode double-mount from firing two fetches.
            if (userDataFetchingRef.current) return;
            userDataFetchingRef.current = true;
            fetchUserData();
        }
    }, [isSignedIn, userData, fetchUserData]);

    useEffect(() => {
        const onStorage = async (event) => {
            if (event.key !== AUTH_EVENT_STORAGE_KEY || !event.newValue) return;

            try {
                const payload = JSON.parse(event.newValue);
                if (!payload || payload.sourceTabId === tabIdRef.current) return;

                if (payload.type === 'logout') {
                    handleAuthFailure();
                    return;
                }

                if (payload.type === 'login') {
                    if (!isSignedIn) {
                        try {
                            const isAuthenticated = await syncFromServerSession();
                            if (!isAuthenticated) {
                                handleAuthFailure();
                            }
                        } catch {
                            handleAuthFailure();
                        }
                    }
                }
            } catch {
                // Ignore malformed cross-tab events.
            }
        };

        window.addEventListener('storage', onStorage);
        return () => {
            window.removeEventListener('storage', onStorage);
        };
    }, [isSignedIn, syncFromServerSession, handleAuthFailure]);

    const requestSignupEmailVerificationCode = useCallback(async (email) => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await postWithCsrfRetry(
                `${API_URL}/api/auth/register/request-code`,
                { email }
            );
            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Unable to send verification code');
            setError(errorMessage);
            throw new Error(errorMessage);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const resendSignupEmailVerificationCode = useCallback(async (email) => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await postWithCsrfRetry(
                `${API_URL}/api/auth/register/resend-code`,
                { email }
            );
            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Unable to resend verification code');
            setError(errorMessage);
            throw new Error(errorMessage);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const register = useCallback(async (firstname, lastname, email, password, emailVerificationCode) => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await postWithCsrfRetry(
                `${API_URL}/api/auth/register`,
                {
                    firstname,
                    lastname,
                    email,
                    password,
                    emailVerificationCode
                }
            );

            clearSensitiveClientState();

            localStorage.removeItem('masterPasswordIsPending');
            if (response.data?.data?._id) {
                localStorage.removeItem(getMasterPasswordSetKey(response.data.data._id));
            }

            setUser(null);
            setIsSignedIn(false);

            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Registration failed');
            setError(errorMessage);
            throw new Error(errorMessage);
        } finally {
            setIsLoading(false);
        }
    }, [clearSensitiveClientState]);

    const login = useCallback(async (email, password) => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await postWithCsrfRetry(
                `${API_URL}/api/auth/login`,
                {
                    email,
                    password
                }
            );

            if (response?.data?.requiresTwoFactor) {
                setUser(null);
                setIsSignedIn(false);
                return response.data;
            }

            const { data } = response.data || {};
            const authenticatedUser = applyAuthenticatedUser(data);
            if (!authenticatedUser) {
                throw new Error('Invalid authentication response');
            }

            emitAuthEvent('login');
            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Login failed');
            setError(errorMessage);
            const errorToThrow = new Error(errorMessage);
            if (err?.isOffline) {
                errorToThrow.isOffline = true;
            }
            throw errorToThrow;
        } finally {
            setIsLoading(false);
        }
    }, [applyAuthenticatedUser, emitAuthEvent]);

    const verifyTwoFactorCode = useCallback(async (code) => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await postWithCsrfRetry(
                `${API_URL}/api/auth/2fa/verify`,
                { code }
            );

            const { data } = response.data || {};
            const authenticatedUser = applyAuthenticatedUser(data);
            if (!authenticatedUser) {
                throw new Error('Invalid authentication response');
            }

            emitAuthEvent('login');
            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Two-factor verification failed');
            setError(errorMessage);
            const errorToThrow = new Error(errorMessage);
            if (err?.isOffline) {
                errorToThrow.isOffline = true;
            }
            throw errorToThrow;
        } finally {
            setIsLoading(false);
        }
    }, [applyAuthenticatedUser, emitAuthEvent]);

    const resendTwoFactorCode = useCallback(async () => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await postWithCsrfRetry(
                `${API_URL}/api/auth/2fa/resend`,
                {}
            );
            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Unable to resend verification code');
            setError(errorMessage);
            const errorToThrow = new Error(errorMessage);
            if (err?.isOffline) {
                errorToThrow.isOffline = true;
            }
            throw errorToThrow;
        } finally {
            setIsLoading(false);
        }
    }, []);

    const logout = useCallback(async () => {
        setIsLoading(true);
        setError(null);

        const scopedUserId = user?._id || null;

        try {
            try {
                await apiClient.post('/api/auth/logout');
            } catch (err) {
                console.error('Error notifying backend of logout:', err);
            }

            clearSensitiveClientState();
            sessionStorage.removeItem('vaultUnlocked');
            localStorage.removeItem('vaultUnlocked');
            localStorage.removeItem('encryptionKey');
            if (scopedUserId) {
                localStorage.removeItem(getMasterPasswordPendingKey(scopedUserId));
                localStorage.removeItem(getMasterPasswordSetKey(scopedUserId));
            }
            localStorage.removeItem('masterPasswordIsPending');

            setUser(null);
            setIsSignedIn(false);
            emitAuthEvent('logout');
        } catch (err) {
            console.error('Logout error:', err);
        } finally {
            setIsLoading(false);
        }
    }, [apiClient, clearSensitiveClientState, emitAuthEvent, user?._id]);

    const getCurrentUser = useCallback(async () => {
        try {
            const response = await apiClient.get('/api/auth/me');
            const userData = normalizeUser(response.data.data);
            setUser(userData);
            return userData;
        } catch (err) {
            console.error('Error fetching current user:', err);
            throw err;
        }
    }, [apiClient]);

    const updateProfile = useCallback(async (updates) => {
        try {
            const response = await apiClient.patch('/api/auth/update-profile', updates);
            const userData = normalizeUser(response.data.data);
            setUser(userData);
            return userData;
        } catch (err) {
            console.error('Error updating profile:', err);
            throw err;
        }
    }, [apiClient]);

    const changePassword = useCallback(async (currentPassword, newPassword) => {
        try {
            const response = await apiClient.post('/api/auth/change-password', {
                currentPassword,
                newPassword
            });

            return response.data;
        } catch (err) {
            const errorMessage = getReadableErrorMessage(err, 'Failed to change password');
            throw new Error(errorMessage);
        }
    }, [apiClient]);

    const getAccessToken = useCallback(() => null, []);

    const userId = user?._id || null;
    const userEmail = user?.email || null;
    const isAdmin = user?.role === 'admin';

    const value = {
        user,
        isLoaded,
        isSignedIn,
        isLoading,
        error,
        userId,
        userEmail,
        isAdmin,
        userData,
        fetchUserData,
        requestSignupEmailVerificationCode,
        resendSignupEmailVerificationCode,
        register,
        login,
        verifyTwoFactorCode,
        resendTwoFactorCode,
        logout,
        getCurrentUser,
        updateProfile,
        changePassword,
        getAccessToken,
        apiClient,
        getToken
    };


    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
};

export default AuthContext;
