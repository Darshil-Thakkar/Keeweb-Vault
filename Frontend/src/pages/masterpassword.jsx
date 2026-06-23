import React, { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import SetMasterPassword from '../components/setmasterpassword'
import Secure from '../components/secure'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import LogoutIcon from '@mui/icons-material/Logout'
import CircularProgress from '@mui/material/CircularProgress'
import Typography from '@mui/material/Typography'
import { useVault } from '../context/VaultContext'
import { getReadableErrorMessage } from '../utils/errorMessages'
import { useLocation, useNavigate } from 'react-router-dom'

const getMasterPasswordPendingKey = (userId) => `masterPasswordIsPending:${userId}`
const getMasterPasswordSetKey = (userId) => `masterPasswordIsSet:${userId}`
const VAULT_RETURN_TO_KEY = 'vaultReturnTo'

const getSafeReturnPath = (value) => {
  const path = String(value || '')
  if (!path.startsWith('/secure')) return '/secure/dashboard'
  if (path === '/secure') return '/secure/dashboard'
  return path
}

const MasterPassword = ({ toggleTheme, themeMode }) => {
  const { isLoaded, logout, apiClient, userId, user } = useAuth()
  const { isVaultUnlocked, encryptionKey } = useVault()
  const navigate = useNavigate()
  const location = useLocation()
  const shellSx = {
    position: 'relative',
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    bgcolor: 'background.default'
  }
  
  // Synchronously initialize state from cache to prevent useEffect race conditions and loading flashes
  const getInitialStatus = () => {
    try {
      if (user?.masterPasswordState === 'set') return true;
      if (user?.masterPasswordState === 'pending') return false;
      if (!userId) return null;
      if (localStorage.getItem(getMasterPasswordPendingKey(userId)) === 'true') return false;
      if (localStorage.getItem(getMasterPasswordSetKey(userId)) === 'true') return true;
      return null;
    } catch {
      return null;
    }
  };

  const [isSet, setIsSet] = useState(getInitialStatus)
  const [loading, setLoading] = useState(() => getInitialStatus() === null)
  const [error, setError] = useState(null)
  const [flashMessage, setFlashMessage] = useState(() => {
    try {
      const routeFlash = window.history?.state?.usr?.flashMessage || null
      if (routeFlash) return routeFlash
  
      const stored = sessionStorage.getItem('vaultFlashMessage')
      if (!stored) return null

      return JSON.parse(stored)
    } catch {
      return null
    }
  })

  useEffect(() => {
    try {
      const routeFlash = window.history?.state?.usr?.flashMessage || null
      if (routeFlash) {
        setFlashMessage(routeFlash)
        const nextState = { ...(window.history.state || {}) }
        if (nextState.usr && typeof nextState.usr === 'object') {
          nextState.usr = { ...nextState.usr, flashMessage: undefined }
        }
        window.history.replaceState(nextState, '', window.location.pathname)
      }
    } catch {
      // Keep flash behavior resilient in browsers with history restrictions.
    }
  }, [])

  useEffect(() => {
    if (flashMessage) {
      try {
        sessionStorage.removeItem('vaultFlashMessage')
      } catch {}
    }
  }, [flashMessage])

  useEffect(() => {
    const routeReturnTo = location.state?.returnTo
    if (!routeReturnTo) return
    try {
      sessionStorage.setItem(VAULT_RETURN_TO_KEY, getSafeReturnPath(routeReturnTo))
    } catch {
      // Ignore storage write issues.
    }
  }, [location.state])

  const resolvePostUnlockPath = () => {
    const routeReturnTo = location.state?.returnTo
    if (routeReturnTo) {
      return getSafeReturnPath(routeReturnTo)
    }

    try {
      const stored = sessionStorage.getItem(VAULT_RETURN_TO_KEY)
      if (stored) {
        return getSafeReturnPath(stored)
      }
    } catch {
      // Ignore storage read issues.
    }

    return '/secure/dashboard'
  }

  const clearPostUnlockPath = () => {
    try {
      sessionStorage.removeItem(VAULT_RETURN_TO_KEY)
    } catch {
      // Ignore storage removal issues.
    }
  }

  useEffect(() => {
    if (isVaultUnlocked && encryptionKey) {
      const targetPath = resolvePostUnlockPath()
      clearPostUnlockPath()
      navigate(targetPath, { replace: true })
    }
  }, [isVaultUnlocked, encryptionKey, navigate, location.state])

  const handleRetryStatus = () => {
    setError(null)
    setIsSet(null)
    setLoading(true)
  }

  useEffect(() => {
    if (!isLoaded) return;
    if (!userId) {
      setLoading(false);
      setError('Session not found. Please sign in again.');
      return;
    }
    if (isSet !== null) return;

    let isMounted = true;
    const controller = new AbortController();

    const checkStatus = async () => {
      setLoading(true);
      setError(null);
      
      try {
        const res = await apiClient.get('/api/user/status', {
          signal: controller.signal,
          timeout: 5000
        });

        if (!isMounted) return;
        
        const responseBody = res?.data || {}
        const isSetFromRoot = responseBody?.isSet
        const isSetFromData = responseBody?.data?.isSet
        const resolvedIsSet =
          typeof isSetFromRoot === 'boolean'
            ? isSetFromRoot
            : (typeof isSetFromData === 'boolean' ? isSetFromData : null)

        console.log('[MasterPassword] Status check response:', {
          success: responseBody?.success,
          isSet: resolvedIsSet
        });

        if (typeof resolvedIsSet === 'boolean') {
          setIsSet(resolvedIsSet)
          try {
            if (resolvedIsSet) {
              localStorage.setItem(getMasterPasswordSetKey(userId), 'true')
              localStorage.removeItem(getMasterPasswordPendingKey(userId))
            } else {
              localStorage.setItem(getMasterPasswordPendingKey(userId), 'true')
              localStorage.removeItem(getMasterPasswordSetKey(userId))
            }
            localStorage.removeItem('masterPasswordIsPending') // Legacy cache cleanup
          } catch (e) {
            console.warn('Failed to update cache', e)
          }
          setError(null)
        } else {
          throw new Error(responseBody?.message || 'Failed to determine vault status')
        }
      } catch (e) {
        if (!isMounted) return;
        if (e?.name === 'CanceledError' || e?.name === 'AbortError' || e?.message === 'canceled') return;

        console.error('[MasterPassword] Error checking master password status:', e);
        setIsSet(null);
        
        const errorMessage = String(e?.message || '').toLowerCase();
        if (e?.code === 'ECONNABORTED' || errorMessage.includes('timeout')) {
          setError('Request timed out while checking vault status. Please try again.');
        } else {
          setError(getReadableErrorMessage(e, 'Failed to load vault status'));
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    checkStatus();

    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [isLoaded, userId, isSet, apiClient]);

  const handleLogout = async () => {
    await logout()
    navigate('/', { replace: true })
  }

  const isResolvingStatus = isSet === null && !error

  if (!isLoaded || loading || isResolvingStatus) {
    return (
      <Box sx={shellSx}>
        <Box sx={{ position: 'absolute', top: 24, right: 24 }}>
          <Button
            variant="contained"
            color="error"
            startIcon={<LogoutIcon />}
            onClick={handleLogout}
            sx={{ boxShadow: 2, '&:hover': { opacity: 0.9 } }}
          >
            Sign Out
          </Button>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <CircularProgress />
          <Typography variant="body2" color="text.secondary">
            Loading secure vault...
          </Typography>
        </Box>
      </Box>
    )
  }

  if (error && isSet === null) {
    return (
      <Box sx={shellSx}>
        <Box sx={{ position: 'absolute', top: 24, right: 24 }}>
          <Button
            variant="contained"
            color="error"
            startIcon={<LogoutIcon />}
            onClick={handleLogout}
            sx={{
              boxShadow: 2,
              '&:hover': { opacity: 0.9 }
            }}
          >
            Sign Out
          </Button>
        </Box>

        <Alert severity="error" sx={{ maxWidth: 460 }}>
          <AlertTitle>Unable to Verify Vault Status</AlertTitle>
          {error}
          <Box sx={{ mt: 2, display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
            <Button variant="contained" onClick={handleRetryStatus}>Retry</Button>
          </Box>
        </Alert>
      </Box>
    )
  }

  if (error && isSet === false) {
    return (
      <Box sx={shellSx}>
        <Box sx={{ position: 'absolute', top: 24, right: 24 }}>
          <Button 
            variant="contained" 
            color="error"
            startIcon={<LogoutIcon />} 
            onClick={handleLogout}
            sx={{ 
              boxShadow: 2,
              '&:hover': { opacity: 0.9 }
            }}
          >
            Sign Out
          </Button>
        </Box>
        <Alert severity="warning" sx={{ maxWidth: 400 }}>
          <AlertTitle>Vault Setup Required</AlertTitle>
          {error}
          <Box sx={{ mt: 2 }}>
            <SetMasterPassword onSuccess={() => setIsSet(true)} />
          </Box>
        </Alert>
      </Box>
    )
  }

  return (
    <Box sx={shellSx}>
      <Box sx={{ position: 'absolute', top: 24, right: 24 }}>
        <Button 
          variant="contained" 
          color="error"
          startIcon={<LogoutIcon />} 
          onClick={handleLogout}
          sx={{ 
            boxShadow: 2,
            '&:hover': { opacity: 0.9 }
          }}
        >
          Sign Out
        </Button>
      </Box>
      {flashMessage ? (
        <Alert
          severity={flashMessage.severity || 'info'}
          onClose={() => setFlashMessage(null)}
          sx={{ position: 'absolute', top: 24, left: 24, maxWidth: { xs: 'calc(100% - 48px)', sm: 520 } }}
        >
          {flashMessage.title ? <AlertTitle>{flashMessage.title}</AlertTitle> : null}
          {flashMessage.text}
        </Alert>
      ) : null}
      {isSet ? <Secure redirectTo={resolvePostUnlockPath()} /> : <SetMasterPassword onSuccess={() => setIsSet(true)} />}
    </Box>
  )
}

export default MasterPassword
