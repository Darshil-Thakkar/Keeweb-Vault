import React, { useState } from 'react'
import Box from '@mui/material/Box'
import { useAuth } from '../context/AuthContext';
import Container from '@mui/material/Container'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import TextField from '@mui/material/TextField'
import Button from '@mui/material/Button'
import Alert from '@mui/material/Alert'
import CircularProgress from '@mui/material/CircularProgress'
import InputAdornment from '@mui/material/InputAdornment'
import IconButton from '@mui/material/IconButton'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import LockIcon from '@mui/icons-material/Lock'
const vaultSvg = '/vault.svg'
import { useVault } from '../context/VaultContext'
import Secure from './secure'
import { getReadableErrorMessage } from '../utils/errorMessages'
import { getMasterPasswordPolicyDescription, validateMasterPasswordStrength } from '../utils/masterPasswordPolicy'
import CachedSvg from './CachedSvg'

const getMasterPasswordPendingKey = (userId) => `masterPasswordIsPending:${userId}`
const getMasterPasswordSetKey = (userId) => `masterPasswordIsSet:${userId}`

const generateSaltHex = (byteLength = 16) => {
  const bytes = window.crypto.getRandomValues(new Uint8Array(byteLength))
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const SetMasterPassword = ({ onSuccess }) => {
  const { apiClient, user, isLoaded } = useAuth()
  const { setEncryptionKey, setIsVaultUnlocked } = useVault()
  const [passwords, setPasswords] = useState({
    password: '',
    confirmPassword: ''
  })
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState({ type: '', text: '' })
  const [showPassword, setShowPassword] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false) // Track if we're waiting for verification

  const handleChange = (e) => {
    setPasswords({ ...passwords, [e.target.name]: e.target.value })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (loading) return;

    if (!passwords.password.trim()) {
      setMessage({ type: 'error', text: 'Master password is required' })
      return
    }

    if (!passwords.confirmPassword.trim()) {
      setMessage({ type: 'error', text: 'Please confirm master password' })
      return
    }
    
    if (passwords.password !== passwords.confirmPassword) {
      setMessage({ type: 'error', text: 'Passwords do not match' })
      return
    }

    const strengthCheck = validateMasterPasswordStrength(passwords.password)
    if (!strengthCheck.isValid) {
      setMessage({ type: 'error', text: strengthCheck.message })
      return
    }

    setLoading(true)
    setMessage({ type: '', text: '' })

    try {
      const [{ hashMasterPassword, deriveKeyFromPassword }, { generateUserKeyPair, exportPublicKeyBase64, wrapPrivateKey }] = await Promise.all([
        import('../utils/encryption'),
        import('../utils/cryptoUtils')
      ])

      const masterPasswordHash = await hashMasterPassword(passwords.password)
      const masterPasswordSalt = generateSaltHex(16)
      const derivedKey = await deriveKeyFromPassword(passwords.password, masterPasswordSalt)
      const keyPair = await generateUserKeyPair()
      const publicKey = await exportPublicKeyBase64(keyPair.publicKey)
      const encryptedPrivateKey = await wrapPrivateKey(keyPair.privateKey, derivedKey)

      const response = await apiClient.post('/api/user/set-master-password', {
        masterPasswordHash,
        masterPasswordSalt,
        publicKey,
        encryptedPrivateKey
      })
      const data = response?.data || {}
      
      if (data.success) {
        // Password set successfully - now require verification before unlocking
        setIsVerifying(true)
        const scopedUserId = user?._id || user?.id
        if (scopedUserId) {
          localStorage.removeItem(getMasterPasswordPendingKey(scopedUserId)) // Clear user-scoped cache after successful setup
          localStorage.setItem(getMasterPasswordSetKey(scopedUserId), 'true')
        }
        localStorage.removeItem('masterPasswordIsPending') // Legacy cache cleanup
        setPasswords({ password: '', confirmPassword: '' })
      } else {
        throw new Error(data.message || 'Failed to set master password')
      }
    } catch (error) {
      setMessage({ type: 'error', text: getReadableErrorMessage(error, 'Failed to set master password') })
    } finally {
      setLoading(false)
    }
  }

  // Handle successful verification
  const handleVerificationSuccess = () => {
    setIsVerifying(false)
    setPasswords({ password: '', confirmPassword: '' })
    if (onSuccess) onSuccess()
  }

  return (
    <>
      {isVerifying ? (
        <Secure onUnlockSuccess={handleVerificationSuccess} />
      ) : (
        <Box sx={{ minHeight: 'calc(100vh - 64px)', display: 'flex', alignItems: 'center', py: { xs: 4, sm: 0 } }}>
          <Container maxWidth="sm" sx={{ maxWidth: { sm: 520 } }}>
        {!isLoaded || !user ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 400 }}>
            <Box sx={{ textAlign: 'center' }}>
              <CircularProgress color="inherit" sx={{ mb: 2, color: 'text.secondary' }} />
              <Typography>Loading vault data...</Typography>
            </Box>
          </Box>
        ) : (
          <Paper elevation={3} sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center', py: 1.5, bgcolor: 'primary.main' }}>
          <CachedSvg src={vaultSvg} sx={{ height: 40, width: 'auto' }} alt="Vault" />
        </Box>
        <Box sx={{ p: 3, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Typography component="h1" variant="h5" sx={{ mb: 3 }}>
          Set Master Password
        </Typography>
        <Typography variant="body2" color="text.secondary" align="center" sx={{ mb: 3 }}>
          This password will be used to encrypt your vault. {getMasterPasswordPolicyDescription()}
        </Typography>
        
        {message.text && (
          <Alert severity={message.type} sx={{ width: '100%', mb: 2 }}>
            {message.text}
          </Alert>
        )}

        <Box component="form" onSubmit={handleSubmit} sx={{ width: '100%' }}>
          <TextField
            margin="normal"
            fullWidth
            name="password"
            label="New Master Password"
            type={showPassword ? 'text' : 'password'}
            id="password"
            autoComplete="new-password"
            value={passwords.password}
            onChange={handleChange}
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
          <TextField
            margin="normal"
            fullWidth
            name="confirmPassword"
            label="Confirm Master Password"
            type={showPassword ? 'text' : 'password'}
            id="confirmPassword"
            autoComplete="new-password"
            value={passwords.confirmPassword}
            onChange={handleChange}
            disabled={loading}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <LockIcon color="action" />
                </InputAdornment>
              ),
            }}
          />
          <Button
            type="submit"
            fullWidth
            variant="contained"
            sx={{ mt: 3, mb: 2, py: 1, textTransform: 'none', fontWeight: 600, borderRadius: 2 }}
            disabled={loading}
          >
            {loading ? <CircularProgress size={24} color="inherit" /> : 'Save Master Password'}
          </Button>
        </Box>
          </Box>
        </Paper>
        )}
      </Container>
        </Box>
      )}
    </>
  )
}

export default SetMasterPassword