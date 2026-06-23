import axios from 'axios';

const CSRF_STORAGE_KEY = 'csrfToken';
const SAFE_HTTP_METHODS = new Set(['get', 'head', 'options']);

let csrfTokenPromise = null;

const getSessionStorage = () => {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage;
};

export const getStoredCsrfToken = () => {
    const storage = getSessionStorage();
    if (!storage) return null;
    return storage.getItem(CSRF_STORAGE_KEY);
};

export const clearStoredCsrfToken = () => {
    const storage = getSessionStorage();
    if (!storage) return;
    storage.removeItem(CSRF_STORAGE_KEY);
};

export const fetchCsrfToken = async (apiUrl) => {
    const response = await axios.get(`${apiUrl}/api/auth/csrf-token`, {
        withCredentials: true
    });

    const token = response?.data?.csrfToken;
    if (typeof token !== 'string' || token.trim().length === 0) {
        throw new Error('Unable to retrieve CSRF token');
    }

    const storage = getSessionStorage();
    if (storage) {
        storage.setItem(CSRF_STORAGE_KEY, token);
    }

    return token;
};

export const ensureCsrfToken = async (apiUrl, options = {}) => {
    const { forceRefresh = false } = options;
    const existing = getStoredCsrfToken();

    if (!forceRefresh && existing) {
        return existing;
    }

    if (!csrfTokenPromise || forceRefresh) {
        csrfTokenPromise = fetchCsrfToken(apiUrl)
            .finally(() => {
                csrfTokenPromise = null;
            });
    }

    return csrfTokenPromise;
};

export const attachCsrfHeader = async (config, apiUrl) => {
    const method = String(config?.method || 'get').toLowerCase();
    if (SAFE_HTTP_METHODS.has(method)) {
        return {
            ...config,
            withCredentials: true
        };
    }

    const token = await ensureCsrfToken(apiUrl);
    return {
        ...config,
        withCredentials: true,
        headers: {
            ...(config?.headers || {}),
            'x-csrf-token': token
        }
    };
};

export const csrfFetch = async (input, init = {}, apiUrl) => {
    const method = String(init?.method || 'GET').toLowerCase();

    if (SAFE_HTTP_METHODS.has(method)) {
        return fetch(input, {
            ...init,
            credentials: 'include'
        });
    }

    const token = await ensureCsrfToken(apiUrl);
    return fetch(input, {
        ...init,
        credentials: 'include',
        headers: {
            ...(init?.headers || {}),
            'x-csrf-token': token
        }
    });
};
