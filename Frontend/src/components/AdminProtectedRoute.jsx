import React, { Suspense } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import NotFound from '../pages/notfound';
import { Box } from '@mui/material';

const getCurrentSecurePath = (location) => {
  const pathname = String(location?.pathname || '');
  const search = String(location?.search || '');
  const hash = String(location?.hash || '');
  if (!pathname.startsWith('/secure')) return '/secure/dashboard';
  return `${pathname}${search}${hash}`;
};

const SecurePageLoadingFallback = () => (
  <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', bgcolor: 'background.default' }}>
    <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }} />
  </Box>
);

/**
 * A Protected Route Component for admin-only routes.
 */
const AdminProtectedRoute = ({ children }) => {
  const { isLoaded, isSignedIn, isAdmin } = useAuth();
  const { isVaultUnlocked, encryptionKey } = useVault();
  const location = useLocation();

  if (!isLoaded) {
    return <SecurePageLoadingFallback />;
  }

  if (!isSignedIn) {
    // 1. Unauthenticated check: If the user is not signed in at all, redirect to login
    return <Navigate to="/" replace />;
  }

  // 2. Vault lock check: ALL secure routes must enforce the perimeter first
  const hasActiveVaultSession = Boolean(isVaultUnlocked && encryptionKey);
  if (!hasActiveVaultSession) {
    return (
      <Navigate
        to="/secure"
        replace
        state={{
          returnTo: getCurrentSecurePath(location),
          flashMessage: {
            severity: 'info',
            title: 'Vault Locked',
            text: 'Please verify your master password to continue.'
          }
        }}
      />
    );
  }

  // 3. Obfuscation check: Non-admins ALWAYS get 404 AFTER unlocking
  if (!isAdmin) {
    return (
      <Suspense fallback={<SecurePageLoadingFallback />}>
        <NotFound />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<SecurePageLoadingFallback />}>
      {children}
    </Suspense>
  );
};

export default AdminProtectedRoute;