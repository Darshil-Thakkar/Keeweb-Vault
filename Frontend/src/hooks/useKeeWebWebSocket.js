import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';

// Lazy singleton — socket.io-client is NOT loaded until the user signs in.
let _ioFn = null;
const loadIo = async () => {
  if (!_ioFn) {
    const mod = await import('socket.io-client');
    _ioFn = mod.io ?? mod.default;
  }
  return _ioFn;
};

const normalizeSocketBaseUrl = (rawUrl) => {
  try {
    const fallback = 'http://localhost:8000';
    const parsed = new URL((rawUrl || fallback).trim() || fallback);
    parsed.pathname = parsed.pathname.replace(/\/api\/?$/i, '/').replace(/\/$/, '');
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'http://localhost:8000';
  }
};

const SOCKET_EVENTS = [
  'tagCreated', 'tagUpdated', 'tagDeleted',
  'folderCreated', 'folderUpdated', 'folderDeleted',
  'userCreated', 'userUpdated',
  'passwordCreated', 'passwordUpdated', 'passwordDeleted', 'passwordRestored', 'passwordPermanentlyDeleted',
  'passwordShared',
  'teamUpdated', 'teamDeleted',
  'vaultSecurityEvent',
  'sharedDataChanged'
];

let sharedSocket = null;
let sharedReadyState = 3;
let sharedLastMessage = null;
// Guard: only ONE connection attempt runs at a time across all callers.
let connectingPromise = null;
const subscribers = new Set();

const notifySubscribers = () => {
  for (const subscriber of subscribers) {
    subscriber({ lastMessage: sharedLastMessage, readyState: sharedReadyState });
  }
};

const setSharedReadyState = (nextState) => {
  sharedReadyState = nextState;
  notifySubscribers();
};

const setSharedLastMessage = (message) => {
  sharedLastMessage = message;
  notifySubscribers();
};

const isSocketAuthError = (error) => {
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes('authentication failed')
    || message.includes('no token provided')
    || message.includes('unauthorized')
  );
};

const teardownSharedSocket = () => {
  if (!sharedSocket) {
    setSharedReadyState(3);
    return;
  }

  sharedSocket.removeAllListeners();
  sharedSocket.disconnect();
  sharedSocket = null;
  setSharedReadyState(3);
};

const handleEvent = (type, data) => {
  const payload = { type };

  if (typeof data === 'string' || typeof data === 'number') {
    payload.id = data;
  } else if (
    (type === 'passwordDeleted' || type === 'passwordPermanentlyDeleted')
    && data
    && typeof data === 'object'
    && (typeof data.id === 'string' || typeof data.id === 'number')
  ) {
    payload.id = data.id;
    payload.data = data;
  } else {
    payload.data = data;
  }

  setSharedLastMessage(payload);
};

const doConnect = async () => {
  const io = await loadIo();
  // Double-check after async gap — another caller may have connected while we waited.
  if (sharedSocket) return;

  const baseUrl = normalizeSocketBaseUrl(import.meta.env.VITE_API_URL || 'http://localhost:8000');

  sharedSocket = io(baseUrl, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000
  });

  setSharedReadyState(0);

  sharedSocket.on('connect', () => {
    setSharedReadyState(1);
  });

  sharedSocket.on('disconnect', () => {
    setSharedReadyState(3);
  });

  sharedSocket.on('connect_error', (error) => {
    console.error('Socket.IO Connection Error:', error?.message || error);
    if (isSocketAuthError(error)) {
      if (sharedSocket) {
        sharedSocket.io.opts.reconnection = false;
      }
      teardownSharedSocket();
      return;
    }
    setSharedReadyState(3);
  });

  SOCKET_EVENTS.forEach((eventName) => {
    sharedSocket.on(eventName, (data) => handleEvent(eventName, data));
  });
};

const ensureConnectedSocket = (isSignedIn) => {
  if (!isSignedIn) {
    connectingPromise = null;
    setSharedLastMessage(null);
    teardownSharedSocket();
    return;
  }

  // Already connected — nothing to do.
  if (sharedSocket) return;

  // Another caller already started connecting — piggyback on that.
  if (connectingPromise) return;

  // Start one connection attempt and store the promise so concurrent callers skip.
  connectingPromise = doConnect().finally(() => {
    connectingPromise = null;
  });
};

export const useKeeWebWebSocket = () => {
  const { isSignedIn } = useAuth();
  const [lastMessage, setLastMessage] = useState(sharedLastMessage);
  const [readyState, setReadyState] = useState(sharedReadyState);

  useEffect(() => {
    const subscriber = (state) => {
      setLastMessage(state.lastMessage);
      setReadyState(state.readyState);
    };

    subscribers.add(subscriber);
    subscriber({ lastMessage: sharedLastMessage, readyState: sharedReadyState });

    return () => {
      subscribers.delete(subscriber);
    };
  }, []);

  useEffect(() => {
    ensureConnectedSocket(isSignedIn);
  }, [isSignedIn]);

  return { lastMessage, readyState };
};