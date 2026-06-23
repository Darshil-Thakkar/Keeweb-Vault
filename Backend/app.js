import 'dotenv/config';
import express from 'express';
import { createServer as createHttpServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import connectDB from './db/db.js';
import authRoutes from './Routes/Authroutes.js';
import userRoutes from './Routes/Userroutes.js';
import adminRoutes from './Routes/Adminroutes.js';
import passwordRoutes from './Routes/Passwordroutes.js';
import folderRoutes from './Routes/Folderroutes.js';
import tagRoutes from './Routes/Tagroutes.js';
import teamRoutes from './Routes/Teamroutes.js';
import User from './Models/Usermodel.js';
import { requireAuth, requireRole, verifyWebSocketToken } from './Middleware/auth.js';
import { isAllowedEmailDomain } from './services/emailPolicy.js';
import {
  applyRequestSecurity,
  protectAgainstCsrf,
  setApiSecurityHeaders
} from './Middleware/requestSecurity.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const PORT = process.env.PORT || 8000;

// Create the HTTP Server
const server = createHttpServer(app);

const ACCESS_COOKIE_NAME = process.env.ACCESS_COOKIE_NAME || 'kw_access';
const SOCKET_SESSION_REVALIDATION_INTERVAL_MS = Math.max(
  30_000,
  Number(process.env.SOCKET_SESSION_REVALIDATION_INTERVAL_MS || 120_000)
);

const parseCookieHeader = (cookieHeader) => {
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim()) return {};
  return cookieHeader.split(';').reduce((acc, part) => {
    const [rawKey, ...rawValue] = part.split('=');
    const key = String(rawKey || '').trim();
    if (!key) return acc;
    acc[key] = decodeURIComponent(rawValue.join('=').trim());
    return acc;
  }, {});
};

const parseTrustProxySetting = (value) => {
  if (value === undefined || value === null || value === '') {
    return process.env.NODE_ENV === 'production' ? 1 : false;
  }

  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;

  const numeric = Number(normalized);
  if (!Number.isNaN(numeric)) return numeric;

  return normalized;
};

app.set('trust proxy', parseTrustProxySetting(process.env.TRUST_PROXY));

const parseOriginList = (value) => {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
};

const allowedOrigins = [
  ...parseOriginList(process.env.CORS_ORIGINS),
  ...parseOriginList(process.env.FRONTEND_URL)
];

const isLocalDevOrigin = (origin) => {
  if (!origin) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
};

const corsOrigin = (origin, callback) => {
  // Allow non-browser/server-to-server requests that do not send Origin.
  if (!origin) {
    callback(null, true);
    return;
  }

  if (allowedOrigins.includes(origin)) {
    callback(null, true);
    return;
  }

  if (process.env.NODE_ENV !== 'production' && isLocalDevOrigin(origin)) {
    callback(null, true);
    return;
  }

  callback(new Error(`CORS not allowed for origin: ${origin}`));
};

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ["GET", "POST"],
    credentials: true
  }
});

const revalidateSocketSession = async (socket) => {
  const userId = String(socket.userId || '').trim();
  if (!userId) {
    return false;
  }

  const user = await User.findById(userId).select('email role isActive isDeleted sessionVersion');
  if (!user || !user.isActive || user.isDeleted || !isAllowedEmailDomain(user.email)) {
    return false;
  }

  const tokenSessionVersion = Number(socket.sessionVersion ?? 0);
  const currentSessionVersion = Number(user.sessionVersion ?? 0);
  if (!Number.isFinite(tokenSessionVersion) || tokenSessionVersion !== currentSessionVersion) {
    return false;
  }

  const latestRole = user.role || 'user';
  if (latestRole !== socket.userRole) {
    socket.userRole = latestRole;
  }

  if (socket.userRole === 'admin') {
    socket.join('admins');
  } else {
    socket.leave('admins');
  }

  return true;
};

app.use(cors({
  origin: corsOrigin,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-csrf-token', 'x-admin-escrow-verified'],
  exposedHeaders: ['Content-Disposition'],
  credentials: true
}));

app.options('*', cors({
  origin: corsOrigin,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-csrf-token', 'x-admin-escrow-verified'],
  exposedHeaders: ['Content-Disposition'],
  credentials: true
}));

// Debug Middleware: Log incoming requests and auth headers
app.use((req, res, next) => {
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[Request] ${req.method} ${req.url}`);
  }
  next();
});

app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf.toString();
  }
}));
app.use(cookieParser());
app.use(setApiSecurityHeaders);
app.use(applyRequestSecurity);
app.use('/api', protectAgainstCsrf);

/**
 * ⭐ ZERO-KNOWLEDGE ARCHITECTURE
 * All encryption happens CLIENT-SIDE with keys derived from Master Password
 * Server stores only encrypted blobs (encryptedData, iv, authTag)
 * Server CANNOT decrypt user data - mathematically impossible
 * 
 * ENCRYPTION_KEY is NO LONGER USED in the production system
 * Legacy code that references it should be removed
 */
console.log('✅ Zero-Knowledge Architecture: Client-side encryption enabled')
console.log('✅ Master passwords never sent to server')
console.log('✅ Encryption keys derived from Master Password (PBKDF2)')
console.log('✅ Server stores encrypted data only (AES-256-GCM)')

// WebSocket authentication
io.use(async (socket, next) => {
  console.log('New Socket.io connection attempt...');
  try {
    const cookieHeader = socket.handshake.headers?.cookie;
    const cookies = parseCookieHeader(cookieHeader);
    const cookieToken = cookies[ACCESS_COOKIE_NAME];
    const token = cookieToken || socket.handshake.auth?.token;

    if (!token) {
      return next(new Error('No token provided'));
    }

    const verifiedToken = await verifyWebSocketToken(token);
    socket.userId = verifiedToken.userId;
    socket.userRole = verifiedToken.role;
    socket.sessionVersion = Number(verifiedToken.sessionVersion ?? 0);
    next();
  } catch (err) {
    console.error('Socket.io connection failed:', err.message);
    next(new Error('Authentication failed'));
  }
});

io.on('connection', (socket) => {
  if (process.env.NODE_ENV !== 'production') {
    console.log(`Client connected to Socket.io. User: ${socket.userId}`);
  }
  socket.join(socket.userId);

  if (socket.userRole === 'admin') {
    socket.join('admins');
  }

  const revalidationTimer = setInterval(() => {
    revalidateSocketSession(socket)
      .then((isValid) => {
        if (isValid) return;

        socket.emit('vaultSecurityEvent', {
          type: 'sessionRevoked',
          reason: 'session_revalidation_failed',
          at: new Date().toISOString()
        });
        socket.disconnect(true);
      })
      .catch((error) => {
        console.error('Socket session revalidation error:', error?.message || error);
        socket.emit('vaultSecurityEvent', {
          type: 'sessionRevoked',
          reason: 'session_revalidation_error',
          at: new Date().toISOString()
        });
        socket.disconnect(true);
      });
  }, SOCKET_SESSION_REVALIDATION_INTERVAL_MS);

  socket.on('disconnect', () => {
    clearInterval(revalidationTimer);
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Client disconnected from Socket.io (User: ${socket.userId})`);
    }
  });
});

export const disconnectUserSockets = (userId, reason = 'session_revoked') => {
  const normalizedUserId = String(userId || '').trim();
  if (!normalizedUserId) {
    return 0;
  }

  const room = io.sockets.adapter.rooms.get(normalizedUserId);
  if (!room || room.size === 0) {
    return 0;
  }

  let disconnectedCount = 0;
  for (const socketId of room) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;

    socket.emit('vaultSecurityEvent', {
      type: 'sessionRevoked',
      reason,
      at: new Date().toISOString()
    });
    socket.disconnect(true);
    disconnectedCount += 1;
  }

  return disconnectedCount;
};

connectDB().then(() => {
  server.listen(PORT, () => {
    console.log(`🔓 HTTP Server is running on port ${PORT}`);
  });
});

app.get('/', (req, res) => {
  res.status(200).json({ message: 'KeeWeb API Server - Secure Password Manager' });
});

// Authentication routes (public)
app.use('/api/auth', authRoutes);

// User routes (mostly protected)
app.use('/api/user', userRoutes);

// Admin routes (protected + admin role required)
app.use('/api/admin', requireAuth, requireRole('admin'), adminRoutes);

// Password routes (protected)
app.use('/api/password', requireAuth, passwordRoutes);

// Folder routes (protected)
app.use('/api/folder', requireAuth, folderRoutes);

// Tag routes (protected)
app.use('/api/tag', requireAuth, tagRoutes);

// Team routes (protected)
app.use('/api/team', requireAuth, teamRoutes);

// 404 Handler
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// Global Error Handler
app.use((err, req, res, next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, message: 'Uploaded file is too large' });
  }

  if (typeof err?.message === 'string' && err.message.toLowerCase().includes('only image uploads are allowed')) {
    return res.status(400).json({ success: false, message: err.message });
  }

  const isProd = process.env.NODE_ENV === 'production';
  
  if (!isProd) {
    console.error("[Global Error]", err.stack);
  } else {
    console.error("[Global Error]", err.message);
  }

  res.status(500).json({ 
    success: false, 
    message: 'Internal Server Error', 
    // Do not leak error details to the client in production
    error: isProd ? 'An unexpected error occurred. Please try again later.' : err.message 
  });
});


// Graceful Shutdown Handler for Zero-Downtime Deployments
const gracefulShutdown = (signal) => {
  console.log(`\n🛑 [${signal}] Shutting down gracefully...`);
  io.close();
  server.close(async () => {
    console.log('🔓 HTTP server closed.');
    try {
      await mongoose.connection.close();
      console.log('🗄️  MongoDB connection closed.');
    } catch (dbErr) {
      console.error('Error closing MongoDB connection:', dbErr.message);
    }
    process.exit(0);
  });

  setTimeout(() => {
    console.error('⚠️ Could not close connections in time, forcefully shutting down.');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

export { io };
