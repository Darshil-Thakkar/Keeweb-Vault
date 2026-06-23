import React, { useEffect, useRef, useState } from 'react'
import { useTheme } from '@mui/material/styles'
import { useAuth } from '../context/AuthContext';
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import TextField from '@mui/material/TextField'
import Button from '@mui/material/Button'
import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import CircularProgress from '@mui/material/CircularProgress'
import InputAdornment from '@mui/material/InputAdornment'
import IconButton from '@mui/material/IconButton'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import LockIcon from '@mui/icons-material/Lock'
import { useVault } from '../context/VaultContext'
// SVG logic moved into component
import { getReadableErrorMessage } from '../utils/errorMessages'
import { setVaultStepupToken } from '../utils/vaultStepup'
import { useNavigate } from 'react-router-dom'
import { vaultSvgData, themeSvgData } from '../utils/svgData'
import CachedSvg from './CachedSvg'

const getSafeSecurePath = (value) => {
  const path = String(value || '')
  if (!path.startsWith('/secure')) return '/secure/dashboard'
  if (path === '/secure') return '/secure/dashboard'
  return path
}

const Secure = ({ onUnlockSuccess, redirectTo }) => {
  const navigate = useNavigate()
  const { apiClient, user, isLoaded, isSignedIn, userData, fetchUserData } = useAuth()
  const { setIsVaultUnlocked, setEncryptionKey, setUserPrivateKey } = useVault()
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const theme = useTheme()
  const isDarkMode = theme.palette.mode === 'dark'
  const currentSvg = isDarkMode ? themeSvgData : vaultSvgData
  const submitInFlightRef = useRef(false)
  const isMounted = useRef(true)

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitInFlightRef.current || loading) return

    if (!isLoaded || !isSignedIn || !user) {
      setError('Your login session is no longer valid. Please sign in again.')
      window.location.assign('/')
      return
    }

    submitInFlightRef.current = true
    setLoading(true)
    setError('')

    if (!password.trim()) {
      setError('Master password is required')
      submitInFlightRef.current = false
      setLoading(false)
      return
    }

    if (password.includes(' ')) {
      setError('Password cannot contain spaces')
      submitInFlightRef.current = false
      setLoading(false)
      return
    }

    try {
      const { hashMasterPassword, deriveKeyFromPassword } = await import('../utils/encryption')
      const masterPasswordHash = await hashMasterPassword(password)
      const response = await apiClient.post('/api/user/verify-password', { masterPasswordHash })
      const data = response?.data || {}

      if (data.success) {
        const saltForKeyDerivation = data.masterPasswordSalt
        if (!saltForKeyDerivation) {
          throw new Error('Vault salt is missing. Please contact support.')
        }

        if (typeof data.vaultStepupToken === 'string' && data.vaultStepupToken.trim()) {
          setVaultStepupToken(data.vaultStepupToken)
        }

        const derivedKey = await deriveKeyFromPassword(password, saltForKeyDerivation)

        setEncryptionKey(derivedKey)
        setIsVaultUnlocked(true)

        // Ensure sharing key material exists right after unlock.
        // If network is unstable, continue unlock and let PasswordContext retry.
        setTimeout(async () => {
          try {
            const { unwrapPrivateKey, generateUserKeyPair, exportPublicKeyBase64, wrapPrivateKey } = await import('../utils/cryptoUtils')
            const profile = userData || await fetchUserData()
            if (profile) {
              const existingPublicKey = String(profile.publicKey || '').trim()
              const existingEncryptedPrivateKey = String(profile.encryptedPrivateKey || '').trim()

              if (existingPublicKey && existingEncryptedPrivateKey) {
                const privateKey = await unwrapPrivateKey(existingEncryptedPrivateKey, derivedKey)
                setUserPrivateKey(privateKey)
              } else {
                const keyPair = await generateUserKeyPair()
                const updates = {
                  publicKey: await exportPublicKeyBase64(keyPair.publicKey),
                  encryptedPrivateKey: await wrapPrivateKey(keyPair.privateKey, derivedKey)
                }
                await apiClient.patch('/api/user/vault-keys', updates)
                setUserPrivateKey(keyPair.privateKey)
              }
            }
          } catch (keyInitError) {
            console.warn('Sharing key initialization deferred due to connectivity issue:', keyInitError)
          }
        }, 0)
        
        // Navigate or execute success callback synchronously to prevent race conditions
        if (onUnlockSuccess) {
          onUnlockSuccess()
        } else {
          navigate(getSafeSecurePath(redirectTo), { replace: true })
        }
      } else {
        setError(data.message || 'Invalid password')
      }
    } catch (err) {
      setError(getReadableErrorMessage(err, 'Failed to unlock vault. Please try again.'))
    } finally {
      if (isMounted.current) {
        submitInFlightRef.current = false
        setLoading(false)
      }
    }
  }

  return (
    <Box sx={{ minHeight: 'calc(100vh - 64px)', display: 'flex', alignItems: 'center', py: { xs: 4, sm: 0 } }}>
      <Container maxWidth="sm" sx={{ maxWidth: { sm: 520 } }}>
        {!isLoaded ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 400 }}>
            <Box sx={{ textAlign: 'center' }}>
              <CircularProgress color="inherit" sx={{ mb: 2, color: 'text.secondary' }} />
              <Typography>Loading vault data...</Typography>
            </Box>
          </Box>
        ) : !user ? (
          <Alert severity="warning" sx={{ width: '100%' }}>
            <AlertTitle>Session Unavailable</AlertTitle>
            Your login session is missing. Please sign in again to unlock your vault.
            <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="contained" onClick={() => window.location.assign('/')}>
                Go To Sign In
              </Button>
            </Box>
          </Alert>
        ) : (
          <Paper elevation={3} sx={{ borderRadius: 3, overflow: 'hidden', ...(isDarkMode && { bgcolor: '#000000' }) }}>
            <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center', py: 1.5, bgcolor: isDarkMode ? '#272727' : 'primary.main' }}>
              <CachedSvg src={currentSvg} sx={{ height: 40, width: 'auto' }} alt="Vault" />
            </Box>
            <Box sx={{ p: 3, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <Typography component="h1" variant="h5" sx={{ mb: 3 }}>
                Unlock Vault
              </Typography>
              <Typography variant="body2" color="text.secondary" align="center" sx={{ mb: 3 }}>
                Enter your master password to access your sensitive information.
              </Typography>

              {error && (
                <Alert severity="error" sx={{ width: '100%', mb: 2 }}>
                  {error}
                </Alert>
              )}

              <Box component="form" onSubmit={handleSubmit} sx={{ width: '100%' }}>
                <TextField
                  margin="normal"
                  fullWidth
                  name="password"
                  label="Master Password"
                  type={showPassword ? 'text' : 'password'}
                  id="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loading}
                  autoFocus
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <LockIcon color="action" />
                      </InputAdornment>
                    ),
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label="toggle password visibility"
                          onClick={() => setShowPassword(!showPassword)}
                          edge="end"
                        >
                          {showPassword ? <VisibilityOff /> : <Visibility />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  }}
                />
                <Button
                  type="submit"
                  fullWidth
                  variant="contained"
                  sx={{ 
                    mt: 3, 
                    mb: 2, 
                    py: 1, 
                    textTransform: 'none', 
                    fontWeight: 600, 
                    borderRadius: 2,
                    ...(isDarkMode && {
                      bgcolor: '#272727',
                      color: 'white',
                      '&:hover': {
                        bgcolor: '#383838'
                      }
                    })
                  }}
                  disabled={loading}
                >
                  {loading ? <CircularProgress size={24} color="inherit" /> : 'Unlock'}
                </Button>
              </Box>
            </Box>
          </Paper>
        )}
      </Container>
    </Box>
  )
}

export default Secure