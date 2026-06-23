import axios from 'axios';
import { attachCsrfHeader, clearStoredCsrfToken, ensureCsrfToken } from './csrf';
import { beginVaultScopedRequest, shouldSilenceVaultRequestError } from './vaultNetworkGuard';

const API_URL = import.meta.env.VITE_API_URL || '';

const isCsrfFailureResponse = (error) => {
    const status = Number(error?.response?.status || 0);
    if (status !== 403) return false;
    const message = String(error?.response?.data?.message || '').toLowerCase();
    return message.includes('csrf validation failed') || message.includes('csrf token mismatch');
};

const VAULT_PROTECTED_PREFIXES = [
    '/api/password',
    '/api/folder',
    '/api/tag',
    '/api/team',
    '/api/admin',
    '/api/user/get',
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

/**
 * Create an axios instance configured for API calls
 * This is a base instance without auth - use the one from AuthContext for protected routes
 */
export const apiClient = axios.create({
    baseURL: API_URL,
    withCredentials: true,
    headers: {
        'Content-Type': 'application/json'
    }
});

apiClient.interceptors.request.use(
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

        if (config?.vaultScoped !== false && isVaultProtectedRequest(config?.url)) {
            const vaultRequestScope = beginVaultScopedRequest(config?.signal);
            config.signal = vaultRequestScope.signal;
            config._vaultRequestScope = vaultRequestScope;
        }
        return attachCsrfHeader(config, API_URL);
    },
    (error) => Promise.reject(error)
);

apiClient.interceptors.response.use(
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
            clearStoredCsrfToken();
            const freshToken = await ensureCsrfToken(API_URL, { forceRefresh: true });
            originalRequest.headers = {
                ...(originalRequest.headers || {}),
                'x-csrf-token': freshToken
            };
            originalRequest.withCredentials = true;
            return apiClient(originalRequest);
        }

        if (error.message === 'Network Error' || error.code === 'ERR_NETWORK' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            error.isOffline = true;
            if (!error.response) {
                error.response = {
                    status: 0,
                    data: {
                        success: false,
                        message: 'You are currently offline. Please check your internet connection.'
                    }
                };
            }
        }

        return Promise.reject(error);
    }
);

/**
 * Helper to add authorization header to requests
 */
export const setAuthToken = (token) => {
    if (token) {
        apiClient.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    } else {
        delete apiClient.defaults.headers.common['Authorization'];
    }
};

/**
 * Helper to make authenticated API calls
 */
export const makeAuthenticatedRequest = async (method, endpoint, data = null, authApiClient = null) => {
    try {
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

        if (authApiClient) {
            const response = await authApiClient.request({
                method,
                url: endpoint,
                ...(data && (method === 'post' || method === 'patch' || method === 'put') ? { data } : {})
            });
            return response.data;
        }

        const config = {
            method,
            url: endpoint,
            baseURL: API_URL,
            withCredentials: true
        };

        if (data && (method === 'post' || method === 'patch' || method === 'put')) {
            config.data = data;
        }

        const csrfConfig = await attachCsrfHeader(config, API_URL);
        const response = await axios.request(csrfConfig);
        return response.data;
    } catch (error) {
        if (error.response?.status === 401) {
            clearStoredCsrfToken();
            window.location.href = '/';
        }
        throw error;
    }
};

export default apiClient;
