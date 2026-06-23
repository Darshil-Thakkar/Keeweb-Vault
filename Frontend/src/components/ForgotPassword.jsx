import React, { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import TextField from '@mui/material/TextField'
import Divider from '@mui/material/Divider'
import Alert from '@mui/material/Alert'
import apiClient from '../utils/apiClient'

const isValidEmail = (email) => {
  const normalized = String(email || '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
}

const ForgotPassword = ({ onBack }) => {
  const [forgotPasswordStep, setForgotPasswordStep] = useState(1)
  const [forgotPasswordEmail, setForgotPasswordEmail] = useState('')
  const [forgotPasswordCode, setForgotPasswordCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [isResetting, setIsResetting] = useState(false)
  const [formError, setFormError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  const handleRequestResetCode = async (e) => {
    e.preventDefault()
    if (isResetting) return

    setFormError('')
    setSuccessMessage('')
    if (!forgotPasswordEmail) {
      setFormError('Email is required')
      return
    }
    if (!isValidEmail(forgotPasswordEmail)) {
      setFormError('Enter a valid email address')
      return
    }
    setIsResetting(true)
    try {
      const response = await apiClient.post('/api/auth/forgot-password', { email: forgotPasswordEmail })
      setSuccessMessage(response.data.message)
      setForgotPasswordStep(2)
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to request reset code. Please try again.')
    } finally {
      setIsResetting(false)
    }
  }

  const handleResetPassword = async (e) => {
    e.preventDefault()
    if (isResetting) return

    setFormError('')
    setSuccessMessage('')
    if (newPassword.length < 8) {
      setFormError('Password must be at least 8 characters long.')
      return
    }
    setIsResetting(true)
    try {
      await apiClient.post('/api/auth/reset-password', {
        email: forgotPasswordEmail,
        code: forgotPasswordCode,
        newPassword
      })
      setSuccessMessage('Password has been successfully reset. You can now log in.')
      setTimeout(() => {
        onBack() // Automatically return to sign in after 3 seconds
      }, 3000)
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to reset password. Please check your code.')
    } finally {
      setIsResetting(false)
    }
  }

  return (
    <Box component="form" noValidate onSubmit={forgotPasswordStep === 1 ? handleRequestResetCode : handleResetPassword} sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
      {formError && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: 2 }}>
          {formError}
        </Alert>
      )}

      {successMessage && (
        <Alert severity="success" sx={{ mb: 1.5, borderRadius: 2 }}>
          {successMessage}
        </Alert>
      )}

      {forgotPasswordStep === 1 ? (
        <>
          <TextField
            fullWidth
            label="Email Address"
            type="email"
            value={forgotPasswordEmail}
            onChange={(e) => {
              setForgotPasswordEmail(e.target.value)
              setFormError('')
            }}
            disabled={isResetting}
            size="small"
            variant="outlined"
            sx={{ mb: 2 }}
          />
          <Button
            type="submit"
            fullWidth
            variant="contained"
            disabled={isResetting || !forgotPasswordEmail}
            sx={{
              py: 1, borderRadius: 2, textTransform: 'none', fontSize: '0.9rem', fontWeight: 600,
              background: 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)',
              boxShadow: '0 4px 20px rgba(25, 118, 210, 0.4)', transition: 'all 0.3s ease', mb: 1,
              '&:hover': { transform: 'translateY(-2px)', boxShadow: '0 6px 30px rgba(25, 118, 210, 0.6)' },
              '&:disabled': { boxShadow: 'none' }
            }}
          >
            {isResetting ? 'Sending...' : 'Send Reset Code'}
          </Button>
        </>
      ) : (
        <>
          <TextField
            fullWidth
            label="6-Digit Verification Code"
            value={forgotPasswordCode}
            onChange={(e) => {
              setForgotPasswordCode(e.target.value.replace(/\D/g, '').slice(0, 6))
              setFormError('')
            }}
            disabled={isResetting}
            size="small"
            variant="outlined"
            sx={{ mb: 1.5 }}
            inputProps={{ maxLength: 6, inputMode: 'numeric' }}
          />
          <TextField
            fullWidth
            label="New Login Password"
            type="password"
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value)
              setFormError('')
            }}
            disabled={isResetting}
            size="small"
            variant="outlined"
            sx={{ mb: 2 }}
          />
          <Button
            type="submit"
            fullWidth
            variant="contained"
            disabled={isResetting || !forgotPasswordCode || !newPassword}
            sx={{
              py: 1, borderRadius: 2, textTransform: 'none', fontSize: '0.9rem', fontWeight: 600,
              background: 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)',
              boxShadow: '0 4px 20px rgba(25, 118, 210, 0.4)', transition: 'all 0.3s ease', mb: 1,
              '&:hover': { transform: 'translateY(-2px)', boxShadow: '0 6px 30px rgba(25, 118, 210, 0.6)' },
              '&:disabled': { boxShadow: 'none' }
            }}
          >
            {isResetting ? 'Setting...' : 'Set New Password'}
          </Button>
        </>
      )}

      <Divider sx={{ my: 2 }} />
      <Button
        fullWidth variant="outlined" onClick={onBack} disabled={isResetting}
        sx={{
          textTransform: 'none', fontWeight: 600, borderRadius: 2, py: 1, color: 'primary.main',
          borderColor: 'primary.main', fontSize: '0.95rem', transition: 'all 0.3s ease',
          '&:hover': { bgcolor: 'primary.light', color: 'white', borderColor: 'primary.light' }
        }}
      >
        Back to Sign In
      </Button>
    </Box>
  )
}

export default ForgotPassword