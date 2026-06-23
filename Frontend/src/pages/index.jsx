import React, { useEffect, useRef, useState, useMemo } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import Container from '@mui/material/Container'
import Paper from '@mui/material/Paper'
import TextField from '@mui/material/TextField'
import Alert from '@mui/material/Alert'
import Stack from '@mui/material/Stack'
import Skeleton from '@mui/material/Skeleton'
import Divider from '@mui/material/Divider'
import ButtonBase from '@mui/material/ButtonBase'
import { useTheme, keyframes } from '@mui/material/styles'
import { useAuth } from '../context/AuthContext'
import apiClient from '../utils/apiClient'
import ForgotPassword from '../components/ForgotPassword'
import CachedSvg from '../components/CachedSvg'

// Animation for fade-in
const fadeIn = keyframes`
  from {
    opacity: 0;
    transform: translateY(20px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
`

const isValidEmail = (email) => {
  const normalized = String(email || '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
}

const hasWhitespace = (value) => /\s/.test(String(value || ''))

const hasStrongPasswordPattern = (value) => {
  const password = String(value || '')
  return /[A-Z]/.test(password)
    && /[a-z]/.test(password)
    && /\d/.test(password)
    && /[^A-Za-z0-9]/.test(password)
}

const formatCountdown = (seconds) => {
  const safeSeconds = Math.max(0, Number(seconds || 0))
  const mins = Math.floor(safeSeconds / 60)
  const secs = safeSeconds % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

const Index = () => {
  const navigate = useNavigate()
  const {
    isSignedIn,
    isLoaded,
    isLoading,
    error,
    login,
    requestSignupEmailVerificationCode,
    resendSignupEmailVerificationCode,
    register,
    verifyTwoFactorCode,
    resendTwoFactorCode
  } = useAuth()
  const theme = useTheme()
  const [isLoginMode, setIsLoginMode] = useState(true)
  const [successMessage, setSuccessMessage] = useState('')
  const [formError, setFormError] = useState('')
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)
  const [twoFactorCode, setTwoFactorCode] = useState('')
  const [twoFactorMeta, setTwoFactorMeta] = useState(null)
  const [resendCountdown, setResendCountdown] = useState(0)
  const [signupVerificationRequired, setSignupVerificationRequired] = useState(false)
  const [signupVerificationCode, setSignupVerificationCode] = useState('')
  const [signupVerificationMeta, setSignupVerificationMeta] = useState(null)
  const [signupResendCountdown, setSignupResendCountdown] = useState(0)
  const [fieldErrors, setFieldErrors] = useState({
    firstname: '',
    lastname: '',
    email: '',
    password: '',
    confirmPassword: ''
  })
  const [formData, setFormData] = useState({
    firstname: '',
    lastname: '',
    email: '',
    password: '',
    confirmPassword: ''
  })
  const authCardRef = useRef(null)
  const pendingTwoFactorStorageKey = 'pendingTwoFactorLogin'
  const pendingTwoFactorActionRef = useRef(null)
  const onlineRetryInFlightRef = useRef(false)

  const [showForgotPassword, setShowForgotPassword] = useState(false)

  // Capture context errors into local state so they can be dismissed on tab switch
  useEffect(() => {
    if (error) {
      setFormError(error)
    }
  }, [error])

  const resetTwoFactorState = () => {
    setTwoFactorRequired(false)
    setTwoFactorCode('')
    setTwoFactorMeta(null)
    setResendCountdown(0)
    pendingTwoFactorActionRef.current = null
    onlineRetryInFlightRef.current = false
    try {
      sessionStorage.removeItem(pendingTwoFactorStorageKey)
    } catch {
      // Ignore storage failures.
    }
  }

  const resetSignupVerificationState = () => {
    setSignupVerificationRequired(false)
    setSignupVerificationCode('')
    setSignupVerificationMeta(null)
    setSignupResendCountdown(0)
  }

  useEffect(() => {
    if (twoFactorRequired) return
    try {
      const stored = sessionStorage.getItem(pendingTwoFactorStorageKey)
      if (!stored) return
      const parsed = JSON.parse(stored)
      if (parsed?.meta) {
        setTwoFactorRequired(true)
        setTwoFactorMeta(parsed.meta)
      }
    } catch {
      // Ignore malformed or blocked storage.
    }
  }, [twoFactorRequired])

  useEffect(() => {
    try {
      if (twoFactorRequired && twoFactorMeta) {
        sessionStorage.setItem(pendingTwoFactorStorageKey, JSON.stringify({ meta: twoFactorMeta, ts: Date.now() }))
      } else {
        sessionStorage.removeItem(pendingTwoFactorStorageKey)
      }
    } catch {
      // Ignore storage failures.
    }
  }, [twoFactorRequired, twoFactorMeta])

  useEffect(() => {
    const handleOnline = async () => {
      const pending = pendingTwoFactorActionRef.current
      if (!pending || onlineRetryInFlightRef.current) return

      onlineRetryInFlightRef.current = true
      try {
        if (pending.type === 'verify') {
          await verifyTwoFactorCode(pending.code)
          pendingTwoFactorActionRef.current = null
          setSuccessMessage('Connection restored. Verification completed.')
        }
        if (pending.type === 'resend') {
          const resendResult = await resendTwoFactorCode()
          setTwoFactorMeta(resendResult?.data || null)
          setTwoFactorCode('')
          pendingTwoFactorActionRef.current = null
          setSuccessMessage('Connection restored. A new verification code has been sent.')
        }
      } catch (err) {
        if (!err?.isOffline) {
          pendingTwoFactorActionRef.current = null
          setFormError(err?.message || 'Unable to retry verification.')
        }
      } finally {
        onlineRetryInFlightRef.current = false
      }
    }

    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('online', handleOnline)
    }
  }, [resendTwoFactorCode, verifyTwoFactorCode])

  const scrollToAuthSection = (mode) => {
    setIsLoginMode(mode === 'signin')
    setFormError('')
    setSuccessMessage('')
    setFieldErrors({
      firstname: '',
      lastname: '',
      email: '',
      password: '',
      confirmPassword: ''
    })
    setFormData({
      firstname: '',
      lastname: '',
      email: '',
      password: '',
      confirmPassword: ''
    })
    if (mode !== 'signin') {
      resetTwoFactorState()
    } else {
      resetSignupVerificationState()
    }
    setShowForgotPassword(false)

    window.requestAnimationFrame(() => {
      authCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      })
      setTimeout(() => {
        authCardRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        })
      }, 300)
    })
  }

  const paperSx = useMemo(() => ({
    borderRadius: 3,
    boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
    backdropFilter: 'blur(10px)',
    bgcolor: theme.palette.mode === 'light' 
      ? 'rgba(255, 255, 255, 0.98)' 
      : 'rgba(20, 20, 20, 0.95)',
    overflow: 'hidden',
    boxSizing: 'border-box',
    animation: `${fadeIn} 1s ease-out 0.2s both`,
  }), [theme.palette.mode])

  useEffect(() => {
    if (!twoFactorRequired) {
      setResendCountdown(0)
      return undefined
    }

    setResendCountdown(Math.max(0, Number(twoFactorMeta?.resendAfterSeconds || 0)))
    const timer = window.setInterval(() => {
      setResendCountdown((previous) => (previous > 0 ? previous - 1 : 0))
    }, 1000)

    return () => {
      window.clearInterval(timer)
    }
  }, [twoFactorRequired, twoFactorMeta?.resendAfterSeconds])

  useEffect(() => {
    if (!signupVerificationRequired) {
      setSignupResendCountdown(0)
      return undefined
    }

    setSignupResendCountdown(Math.max(0, Number(signupVerificationMeta?.resendAfterSeconds || 0)))
    const timer = window.setInterval(() => {
      setSignupResendCountdown((previous) => (previous > 0 ? previous - 1 : 0))
    }, 1000)

    return () => {
      window.clearInterval(timer)
    }
  }, [signupVerificationRequired, signupVerificationMeta?.resendAfterSeconds])

  if (!isLoaded) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          background: theme.palette.mode === 'light' 
            ? 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)' 
            : 'linear-gradient(135deg, #0D47A1 0%, #1565C0 50%, #1976D2 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
      </Box>
    )
  }

  if (isSignedIn) {
    return (
      <Box
        sx={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100vw',
          height: '100vh',
          zIndex: 9999,
          background: theme.palette.mode === 'light' 
            ? 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)' 
            : 'linear-gradient(135deg, #0D47A1 0%, #1565C0 50%, #1976D2 100%)'
        }}
      >
        <Navigate to="/secure" replace />
      </Box>
    )
  }

  const handleInputChange = (e) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
    setFormError('')
    setSuccessMessage('')

    if (twoFactorRequired && (name === 'email' || name === 'password')) {
      resetTwoFactorState()
    }

    if (signupVerificationRequired && name === 'email') {
      resetSignupVerificationState()
    }

    // Clear field error when user starts typing
    if (fieldErrors[name]) {
      setFieldErrors(prev => ({ ...prev, [name]: '' }))
    }
  }

  const validateForm = () => {
    const errors = {}
    let isValid = true

    if (isLoginMode && twoFactorRequired) {
      const normalizedCode = String(twoFactorCode || '').trim()
      if (!/^\d{6}$/.test(normalizedCode)) {
        errors.password = 'Enter the 6-digit verification code'
        isValid = false
      }
    } else if (isLoginMode) {
      if (!formData.email) {
        errors.email = 'Email is required'
        isValid = false
      } else if (!isValidEmail(formData.email)) {
        errors.email = 'Enter a valid email address'
        isValid = false
      }
      if (!formData.password) {
        errors.password = 'Password is required'
        isValid = false
      } else if (hasWhitespace(formData.password)) {
        errors.password = 'Password cannot contain spaces'
        isValid = false
      }
    } else if (signupVerificationRequired) {
      if (!formData.firstname) {
        errors.firstname = 'First name is required'
        isValid = false
      }
      if (!formData.lastname) {
        errors.lastname = 'Last name is required'
        isValid = false
      }
      if (!formData.email || !isValidEmail(formData.email)) {
        errors.email = 'Enter a valid email address'
        isValid = false
      }
      if (!formData.password) {
        errors.password = 'Password is required'
        isValid = false
      } else if (hasWhitespace(formData.password)) {
        errors.password = 'Password cannot contain spaces'
        isValid = false
      } else if (formData.password.length < 8) {
        errors.password = 'Password must be at least 8 characters'
        isValid = false
      }
      if (!formData.confirmPassword) {
        errors.confirmPassword = 'Please confirm your password'
        isValid = false
      } else if (formData.password !== formData.confirmPassword) {
        errors.confirmPassword = 'Passwords do not match'
        isValid = false
      }
      if (!/^\d{6}$/.test(String(signupVerificationCode || '').trim())) {
        errors.confirmPassword = 'Enter the 6-digit email verification code'
        isValid = false
      }
    } else {
      if (!formData.firstname) {
        errors.firstname = 'First name is required'
        isValid = false
      } else if (hasWhitespace(formData.firstname)) {
        errors.firstname = 'First name cannot contain spaces'
        isValid = false
      }
      if (!formData.lastname) {
        errors.lastname = 'Last name is required'
        isValid = false
      } else if (hasWhitespace(formData.lastname)) {
        errors.lastname = 'Last name cannot contain spaces'
        isValid = false
      }
      if (!formData.email) {
        errors.email = 'Email is required'
        isValid = false
      } else if (!isValidEmail(formData.email)) {
        errors.email = 'Enter a valid email address'
        isValid = false
      }
      if (!formData.password) {
        errors.password = 'Password is required'
        isValid = false
      } else if (hasWhitespace(formData.password)) {
        errors.password = 'Password cannot contain spaces'
        isValid = false
      } else if (formData.password.length < 8) {
        errors.password = 'Password must be at least 8 characters'
        isValid = false
      } else if (!hasStrongPasswordPattern(formData.password)) {
        errors.password = 'Password must include uppercase, lowercase, number, and special character'
        isValid = false
      }
      if (!formData.confirmPassword) {
        errors.confirmPassword = 'Please confirm your password'
        isValid = false
      } else if (formData.password !== formData.confirmPassword) {
        errors.confirmPassword = 'Passwords do not match'
        isValid = false
      }
    }

    setFieldErrors(errors)
    return isValid
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isLoading) return;

    setFormError('')
    setSuccessMessage('')

    if (!validateForm()) {
      return
    }

    try {
      if (isLoginMode) {
        if (twoFactorRequired) {
          await verifyTwoFactorCode(twoFactorCode)
        } else {
          const loginResult = await login(formData.email, formData.password)
          if (loginResult?.requiresTwoFactor) {
            setTwoFactorRequired(true)
            setTwoFactorMeta(loginResult?.data || null)
            setTwoFactorCode('')
            setSuccessMessage('Verification code sent to your registered channels.')
          }
        }
      } else {
        if (!signupVerificationRequired) {
          const response = await requestSignupEmailVerificationCode(formData.email)
          setSignupVerificationRequired(true)
          setSignupVerificationMeta(response?.data || null)
          setSignupVerificationCode('')
          setSuccessMessage('Verification code sent to your email. Enter the code to create your account.')
        } else {
          await register(
            formData.firstname,
            formData.lastname,
            formData.email,
            formData.password,
            signupVerificationCode
          )
          setIsLoginMode(true)
          resetTwoFactorState()
          resetSignupVerificationState()
          setFormData({
            firstname: '',
            lastname: '',
            email: formData.email,
            password: '',
            confirmPassword: ''
          })
          setFieldErrors({
            firstname: '',
            lastname: '',
            email: '',
            password: '',
            confirmPassword: ''
          })
          setSuccessMessage('Signup successful. Please sign in to continue.')
        }
      }
    } catch (err) {
      if (err?.isOffline && isLoginMode) {
        if (twoFactorRequired) {
          pendingTwoFactorActionRef.current = { type: 'verify', code: twoFactorCode }
          setSuccessMessage('You are offline. We will verify automatically when connection is restored.')
          return
        }

        try {
          const stored = sessionStorage.getItem(pendingTwoFactorStorageKey)
          if (stored) {
            const parsed = JSON.parse(stored)
            if (parsed?.meta) {
              setTwoFactorRequired(true)
              setTwoFactorMeta(parsed.meta)
              setSuccessMessage('Connection lost. If you already received a code, enter it to continue.')
              return
            }
          }
        } catch {
          // Ignore storage failures.
        }
      }

      setFormError(err.message || 'An error occurred')
    }
  }

  const toggleMode = () => {
    setIsLoginMode(!isLoginMode)
    resetTwoFactorState()
    resetSignupVerificationState()
    setShowForgotPassword(false)
    setSuccessMessage('')
    setFormData({
      firstname: '',
      lastname: '',
      email: '',
      password: '',
      confirmPassword: ''
    })
    setFormError('')
    setFieldErrors({
      firstname: '',
      lastname: '',
      email: '',
      password: '',
      confirmPassword: ''
    })
  }

  const handleResendCode = async () => {
    setFormError('')
    setSuccessMessage('')

    try {
      if (isLoginMode && twoFactorRequired) {
        const resendResult = await resendTwoFactorCode()
        setTwoFactorMeta(resendResult?.data || null)
        setTwoFactorCode('')
        setSuccessMessage('A new verification code has been sent.')
        return
      }

      if (!isLoginMode && signupVerificationRequired) {
        const resendResult = await resendSignupEmailVerificationCode(formData.email)
        setSignupVerificationMeta(resendResult?.data || null)
        setSignupVerificationCode('')
        setSuccessMessage('A new verification code has been sent to your email.')
      }
    } catch (err) {
      if (err?.isOffline && isLoginMode && twoFactorRequired) {
        pendingTwoFactorActionRef.current = { type: 'resend' }
        setSuccessMessage('You are offline. We will resend automatically when connection is restored.')
        return
      }
      setFormError(err.message || 'Unable to resend verification code')
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        background: theme.palette.mode === 'light' 
          ? 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)' 
          : 'linear-gradient(135deg, #0D47A1 0%, #1565C0 50%, #1976D2 100%)',
        display: 'flex',
        alignItems: { xs: 'flex-start', md: 'center' },
        justifyContent: 'center'
      }}
    >
      <Container maxWidth="xl" sx={{ px: { xs: 2, sm: 3, md: 4 } }}>
        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            gap: { xs: 3, md: 6 },
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: { xs: 'auto', md: '90vh' },
            py: { xs: 3, sm: 4, md: 0 }
          }}
        >
          {/* Left Side - Features & Branding */}
          <Box
            sx={{
              flex: 1,
              width: '100%',
              maxWidth: { xs: 560, md: 'none' },
              display: 'flex',
              flexDirection: 'column',
              color: 'white',
              mb: { xs: 2.5, md: 0 },
              animation: `${fadeIn} 1s ease-out`,
            }}
          >
            {/* Top Bar on Mobile (Logo + Slider) & Desktop Logo */}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: { xs: 2.5, md: 2 } }}>
              {/* Logo & Tagline */}
              <Stack direction="row" alignItems="center" spacing={{ xs: 1.5, sm: 2 }} sx={{ minWidth: 0 }}>
                <CachedSvg
                  src="/main.svg"
                  alt="KeeWeb logo"
                  sx={{
                    width: { xs: 44, sm: 56, md: 70 },
                    height: { xs: 44, sm: 56, md: 70 },
                    display: 'block',
                    flexShrink: 0,
                    filter: 'drop-shadow(0 8px 18px rgba(0, 0, 0, 0.22))'
                  }}
                />
                <Box sx={{ minWidth: 0 }}>
                  <Typography 
                    variant="h3"
                    component="h1"
                    fontWeight="bold" 
                    sx={{ mb: 0, fontSize: 'clamp(1.4rem, 5vw, 3rem)', lineHeight: 1.1 }}
                  >
                    KeeWeb
                  </Typography>
                  <Typography 
                    variant="body1" 
                    sx={{ opacity: 0.9, fontSize: { xs: '0.75rem', sm: '0.9rem', md: '1rem' }, mt: { xs: 0.2, md: 0 }, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    Your Privacy Matters
                  </Typography>
                </Box>
              </Stack>

              {/* Mobile Auth Slider */}
              <Box sx={{ display: { xs: 'flex', md: 'none' }, flexShrink: 0 }}>
                <Box
                  sx={{
                    display: 'inline-flex',
                    p: 0.3,
                    borderRadius: 999,
                    bgcolor: 'rgba(255,255,255,0.16)',
                    border: '1px solid rgba(255,255,255,0.35)',
                    backdropFilter: 'blur(6px)'
                  }}
                >
                  <Button
                    size="small"
                    onClick={() => scrollToAuthSection('signin')}
                    sx={{
                      minWidth: 'auto',
                      px: { xs: 1, sm: 1.2 },
                      py: 0.35,
                      borderRadius: 999,
                      textTransform: 'none',
                      fontSize: { xs: '0.65rem', sm: '0.72rem' },
                      fontWeight: 700,
                      color: isLoginMode ? '#1565C0' : 'white',
                      bgcolor: isLoginMode ? 'white' : 'transparent',
                      '&:hover': {
                        bgcolor: isLoginMode ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.14)'
                      }
                    }}
                  >
                    Sign In
                  </Button>
                  <Button
                    size="small"
                    onClick={() => scrollToAuthSection('signup')}
                    sx={{
                      minWidth: 'auto',
                      px: { xs: 1, sm: 1.2 },
                      py: 0.35,
                      borderRadius: 999,
                      textTransform: 'none',
                      fontSize: { xs: '0.65rem', sm: '0.72rem' },
                      fontWeight: 700,
                      color: !isLoginMode ? '#1565C0' : 'white',
                      bgcolor: !isLoginMode ? 'white' : 'transparent',
                      '&:hover': {
                        bgcolor: !isLoginMode ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.14)'
                      }
                    }}
                  >
                    Sign Up
                  </Button>
                </Box>
              </Box>
            </Box>

            {/* Additional Branding Text */}
            <Box sx={{ mb: { xs: 3.5, md: 6 } }}>
              <Typography
                variant="h4"
                component="h2"
                fontWeight="bold" 
                sx={{ mb: 1, fontSize: 'clamp(1.4rem, 4vw, 2.4rem)' }}
              >
                Passwords You Can Trust
              </Typography>
              <Typography 
                variant="subtitle1"
                component="p"
                sx={{ opacity: 0.9, fontWeight: 400, fontSize: { xs: '0.9rem', sm: '1rem', md: '1.25rem' } }}
              >
                Military-grade security with zero-knowledge architecture
              </Typography>
            </Box>

            {/* Features List */}
            <Stack spacing={{ xs: 2, md: 3 }}>
              <Box sx={{ display: 'flex', gap: 2 }}>
                <Box sx={{ 
                  width: { xs: 34, md: 40 }, 
                  height: { xs: 34, md: 40 }, 
                  borderRadius: '50%',
                  bgcolor: 'rgba(255,255,255,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <Box component="span" sx={{ color: 'white', fontSize: { xs: 16, md: 20 } }}>🔐</Box>
                </Box>
                <Box>
                  <Typography variant="h6" component="h3" fontWeight="bold" sx={{ mb: 0.5, fontSize: { xs: '0.98rem', sm: '1.08rem', md: '1.25rem' } }}>
                    End-to-End Encrypted
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.85, fontSize: { xs: '0.8rem', sm: '0.88rem', md: '0.95rem' } }}>
                    AES-256-GCM encryption with client-side processing
                  </Typography>
                </Box>
              </Box>

              <Box sx={{ display: 'flex', gap: 2 }}>
                <Box sx={{ 
                  width: { xs: 34, md: 40 }, 
                  height: { xs: 34, md: 40 }, 
                  borderRadius: '50%',
                  bgcolor: 'rgba(255,255,255,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <Box component="span" sx={{ color: 'white', fontSize: { xs: 16, md: 20 } }}>🚀</Box>
                </Box>
                <Box>
                  <Typography variant="h6" component="h3" fontWeight="bold" sx={{ mb: 0.5, fontSize: { xs: '0.98rem', sm: '1.08rem', md: '1.25rem' } }}>
                    Zero-Knowledge Architecture
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.85, fontSize: { xs: '0.8rem', sm: '0.88rem', md: '0.95rem' } }}>
                    We cannot access your data, ever
                  </Typography>
                </Box>
              </Box>

              <Box sx={{ display: 'flex', gap: 2 }}>
                <Box sx={{ 
                  width: { xs: 34, md: 40 }, 
                  height: { xs: 34, md: 40 }, 
                  borderRadius: '50%',
                  bgcolor: 'rgba(255,255,255,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <Box component="span" sx={{ color: 'white', fontSize: { xs: 16, md: 20 } }}>☁️</Box>
                </Box>
                <Box>
                  <Typography variant="h6" component="h3" fontWeight="bold" sx={{ mb: 0.5, fontSize: { xs: '0.98rem', sm: '1.08rem', md: '1.25rem' } }}>
                    Cloud Sync
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.85, fontSize: { xs: '0.8rem', sm: '0.88rem', md: '0.95rem' } }}>
                    Access your passwords anywhere, anytime
                  </Typography>
                </Box>
              </Box>

              <Box sx={{ display: 'flex', gap: 2 }}>
                <Box sx={{ 
                  width: { xs: 34, md: 40 }, 
                  height: { xs: 34, md: 40 }, 
                  borderRadius: '50%',
                  bgcolor: 'rgba(255,255,255,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <Box component="span" sx={{ color: 'white', fontSize: { xs: 16, md: 20 } }}>⚡</Box>
                </Box>
                <Box>
                  <Typography variant="h6" fontWeight="bold" sx={{ mb: 0.5, fontSize: { xs: '0.98rem', sm: '1.08rem', md: '1.25rem' } }}>
                    Lightning Fast
                  </Typography>
                  <Typography variant="body2" sx={{ opacity: 0.85, fontSize: { xs: '0.8rem', sm: '0.88rem', md: '0.95rem' } }}>
                    Instant password generation and retrieval
                  </Typography>
                </Box>
              </Box>
            </Stack>
          </Box>

          {/* Right Side - Auth Box */}
          <Box
            ref={authCardRef}
            sx={{
              width: { xs: '100%', sm: '90%', md: 420 },
              maxWidth: '100%',
              flexShrink: 0,
              mx: 'auto',
              mt: { xs: 1, md: 0 },
              minWidth: 0
            }}
          >
            <Paper
              elevation={0}
              sx={paperSx}
            >
              {/* Tab Header with Slider */}
              {!showForgotPassword ? (
                <Box
                  sx={{
                    display: 'flex',
                    position: 'relative',
                    bgcolor: theme.palette.mode === 'light' 
                      ? 'rgba(0,0,0,0.04)'
                      : 'rgba(255,255,255,0.04)',
                    borderBottom: `2px solid ${theme.palette.divider}`,
                  }}
                >
                  {/* Slider Background */}
                  <Box
                    sx={{
                      position: 'absolute',
                      height: '100%',
                      width: '50%',
                      background: 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)',
                      transition: 'transform 0.5s cubic-bezier(0.34, 1.56, 0.64, 1)',
                      transform: isLoginMode ? 'translateX(0)' : 'translateX(100%)',
                      zIndex: 0,
                      boxShadow: '0 2px 8px rgba(25, 118, 210, 0.3)',
                    }}
                  />

                  {/* Sign In Tab */}
                  <ButtonBase
                    onClick={() => {
                      setIsLoginMode(true)
                      resetTwoFactorState()
                      setFormError('')
                      setSuccessMessage('')
                      setFieldErrors({
                        firstname: '',
                        lastname: '',
                        email: '',
                        password: '',
                        confirmPassword: ''
                      })
                      setFormData({
                        firstname: '',
                        lastname: '',
                        email: '',
                        password: '',
                        confirmPassword: ''
                      })
                    }}
                    sx={{
                      flex: 1,
                      p: { xs: 1.5, sm: 2 },
                      textAlign: 'center',
                      cursor: 'pointer',
                      transition: 'all 0.3s ease',
                      position: 'relative',
                      zIndex: 1,
                      minHeight: 44,
                      '&:hover': {
                        bgcolor: theme.palette.mode === 'light' 
                          ? 'rgba(25, 118, 210, 0.05)'
                          : 'rgba(25, 118, 210, 0.1)'
                      }
                    }}
                  >
                    <Typography 
                      variant="h6" 
                      fontWeight={isLoginMode ? 'bold' : '600'}
                      sx={{ 
                        fontSize: { xs: '0.9rem', sm: '1.1rem', md: '1.25rem' },
                        color: isLoginMode ? 'white' : 'text.primary',
                        textShadow: isLoginMode ? '0 2px 4px rgba(0,0,0,0.1)' : 'none',
                        transition: 'all 0.3s ease'
                      }}
                    >
                      Sign In
                    </Typography>
                  </ButtonBase>

                  {/* Sign Up Tab */}
                  <ButtonBase
                    onClick={() => {
                      setIsLoginMode(false)
                      resetTwoFactorState()
                      resetSignupVerificationState()
                      setFormError('')
                      setSuccessMessage('')
                      setFieldErrors({
                        firstname: '',
                        lastname: '',
                        email: '',
                        password: '',
                        confirmPassword: ''
                      })
                      setFormData({
                        firstname: '',
                        lastname: '',
                        email: '',
                        password: '',
                        confirmPassword: ''
                      })
                    }}
                    sx={{
                      flex: 1,
                      p: { xs: 1.5, sm: 2 },
                      textAlign: 'center',
                      cursor: 'pointer',
                      transition: 'all 0.3s ease',
                      position: 'relative',
                      zIndex: 1,
                      minHeight: 44,
                      '&:hover': {
                        bgcolor: theme.palette.mode === 'light' 
                          ? 'rgba(25, 118, 210, 0.05)'
                          : 'rgba(25, 118, 210, 0.1)'
                      }
                    }}
                  >
                    <Typography 
                      variant="h6" 
                      fontWeight={!isLoginMode ? 'bold' : '600'}
                      sx={{ 
                        fontSize: { xs: '0.9rem', sm: '1.1rem', md: '1.25rem' },
                        color: !isLoginMode ? 'white' : 'text.primary',
                        textShadow: !isLoginMode ? '0 2px 4px rgba(0,0,0,0.1)' : 'none',
                        transition: 'all 0.3s ease'
                      }}
                    >
                      Sign Up
                    </Typography>
                  </ButtonBase>
                </Box>
              ) : (
                <Box
                  sx={{
                    p: 2,
                    textAlign: 'center',
                    bgcolor: theme.palette.mode === 'light' ? 'rgba(0,0,0,0.02)' : 'rgba(255,255,255,0.02)',
                    borderBottom: `2px solid ${theme.palette.divider}`,
                  }}
                >
                  <Typography variant="h6" fontWeight="bold">
                    Reset Password
                  </Typography>
                </Box>
              )}

              {/* Form Content */}
              <Box
                sx={{
                  p: { xs: 2.5, sm: 3.5 },
                  display: 'flex',
                  flexDirection: 'column',
                  transition: 'all 0.5s cubic-bezier(0.34, 1.56, 0.64, 1)',
                }}
              >

                {/* Error Alert */}
                {formError && (
                  <Alert severity="error" sx={{ mb: 1.5, borderRadius: 2 }}>
                    {formError}
                  </Alert>
                )}

                {/* Success Alert */}
                {successMessage && (
                  <Alert severity="success" sx={{ mb: 1.5, borderRadius: 2 }}>
                    {successMessage}
                  </Alert>
                )}

                {showForgotPassword ? (
                  <ForgotPassword onBack={() => {
                    setShowForgotPassword(false)
                    setFormError('')
                    setSuccessMessage('')
                  }} />
                ) : (
                  <Box component="form" noValidate onSubmit={handleSubmit} sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                    {/* Sign Up Fields - Slide In/Out */}
                    {!isLoginMode && (
                    <Box sx={{ 
                      animation: `${fadeIn} 0.4s ease-out`,
                      mb: 1,
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                      gap: 1
                    }}>
                      <TextField
                        id="firstname"
                        label="First Name"
                        name="firstname"
                        autoComplete="given-name"
                        value={formData.firstname}
                        onChange={handleInputChange}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.firstname}
                        helperText={fieldErrors.firstname}
                      />

                      <TextField
                        id="lastname"
                        label="Last Name"
                        name="lastname"
                        autoComplete="family-name"
                        value={formData.lastname}
                        onChange={handleInputChange}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.lastname}
                        helperText={fieldErrors.lastname}
                      />
                    </Box>
                  )}

                  {/* Email & Password Fields */}
                  {!(isLoginMode && twoFactorRequired) && (
                    <>
                      <TextField
                        fullWidth
                        id="email"
                        label="Email Address"
                        name="email"
                        autoComplete="email"
                        type="email"
                        value={formData.email}
                        onChange={handleInputChange}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.email}
                        helperText={fieldErrors.email}
                        sx={{ mb: 1 }}
                      />

                      <TextField
                        fullWidth
                        name="password"
                        label="Password"
                        type="password"
                        id="password"
                        autoComplete={isLoginMode ? 'current-password' : 'new-password'}
                        value={formData.password}
                        onChange={handleInputChange}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.password}
                        helperText={fieldErrors.password || (!isLoginMode ? 'Min 8 chars with upper, lower, number, special' : '')}
                        sx={{ mb: !isLoginMode ? 1 : 0.3 }}
                      />
                    </>
                  )}

                  {isLoginMode && twoFactorRequired && (
                    <Box
                      sx={{
                        mb: 1.5,
                        p: { xs: 1.2, sm: 1.5 },
                        borderRadius: 2,
                        border: `1px solid ${theme.palette.divider}`,
                        bgcolor: theme.palette.mode === 'light' ? 'rgba(25, 118, 210, 0.05)' : 'rgba(25, 118, 210, 0.15)'
                      }}
                    >
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                        Two-Factor Verification Required
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        Enter the 6-digit security code sent to
                        {twoFactorMeta?.channels?.email?.masked ? ` ${twoFactorMeta.channels.email.masked}` : ''}
                        {twoFactorMeta?.channels?.sms?.masked ? ` and ${twoFactorMeta.channels.sms.masked}` : ''}.
                      </Typography>

                      <TextField
                        fullWidth
                        id="twoFactorCode"
                        label="6-digit code"
                        name="twoFactorCode"
                        value={twoFactorCode}
                        onChange={(event) => {
                          const next = String(event.target.value || '').replace(/\D/g, '').slice(0, 6)
                          setTwoFactorCode(next)
                          setFormError('')
                          if (fieldErrors.password) {
                            setFieldErrors((prev) => ({ ...prev, password: '' }))
                          }
                        }}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.password}
                        helperText={fieldErrors.password || 'Code expires quickly for your security'}
                        sx={{ mb: 1 }}
                        inputProps={{
                          inputMode: 'numeric',
                          pattern: '[0-9]*',
                          maxLength: 6,
                          autoComplete: 'one-time-code'
                        }}
                      />

                      <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1}
                        justifyContent="space-between"
                        alignItems={{ xs: 'stretch', sm: 'center' }}
                        sx={{ flexWrap: 'wrap' }}
                      >
                        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0 }}>
                          Resend available in {formatCountdown(resendCountdown)}
                        </Typography>
                        <Button
                          type="button"
                          size="small"
                          variant="text"
                          onClick={handleResendCode}
                          disabled={isLoading || resendCountdown > 0}
                          sx={{ textTransform: 'none', alignSelf: { xs: 'flex-start', sm: 'auto' } }}
                        >
                          Resend code
                        </Button>
                      </Stack>

                      <Button
                        type="button"
                        size="small"
                        variant="outlined"
                        onClick={resetTwoFactorState}
                        disabled={isLoading}
                        sx={{ mt: 1, textTransform: 'none' }}
                      >
                        Use different account
                      </Button>
                    </Box>
                  )}

                  {/* Confirm Password - Sign Up Only */}
                  {!isLoginMode && (
                    <Box sx={{ 
                      animation: `${fadeIn} 0.4s ease-out 0.1s both`,
                      mb: 1.5
                    }}>
                      <TextField
                        fullWidth
                        name="confirmPassword"
                        label="Confirm Password"
                        type="password"
                        id="confirmPassword"
                        value={formData.confirmPassword}
                        onChange={handleInputChange}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.confirmPassword}
                        helperText={fieldErrors.confirmPassword}
                      />
                    </Box>
                  )}

                  {!isLoginMode && signupVerificationRequired && (
                    <Box
                      sx={{
                        mb: 1.5,
                        p: { xs: 1.2, sm: 1.5 },
                        borderRadius: 2,
                        border: `1px solid ${theme.palette.divider}`,
                        bgcolor: theme.palette.mode === 'light' ? 'rgba(25, 118, 210, 0.05)' : 'rgba(25, 118, 210, 0.15)'
                      }}
                    >
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                        Verify Your Email
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        Enter the 6-digit code sent to
                        {signupVerificationMeta?.channels?.email?.masked ? ` ${signupVerificationMeta.channels.email.masked}` : ` ${formData.email}`}
                        .
                      </Typography>

                      <TextField
                        fullWidth
                        id="signupVerificationCode"
                        label="Email verification code"
                        name="signupVerificationCode"
                        value={signupVerificationCode}
                        onChange={(event) => {
                          const next = String(event.target.value || '').replace(/\D/g, '').slice(0, 6)
                          setSignupVerificationCode(next)
                          setFormError('')
                          if (fieldErrors.confirmPassword) {
                            setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }))
                          }
                        }}
                        disabled={isLoading}
                        size="small"
                        variant="outlined"
                        error={!!fieldErrors.confirmPassword}
                        helperText={fieldErrors.confirmPassword || 'Use the code from your email inbox'}
                        sx={{ mb: 1 }}
                        inputProps={{
                          inputMode: 'numeric',
                          pattern: '[0-9]*',
                          maxLength: 6,
                          autoComplete: 'one-time-code'
                        }}
                      />

                      <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1}
                        justifyContent="space-between"
                        alignItems={{ xs: 'stretch', sm: 'center' }}
                        sx={{ flexWrap: 'wrap' }}
                      >
                        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0 }}>
                          Resend available in {formatCountdown(signupResendCountdown)}
                        </Typography>
                        <Button
                          type="button"
                          size="small"
                          variant="text"
                          onClick={handleResendCode}
                          disabled={isLoading || signupResendCountdown > 0}
                          sx={{ textTransform: 'none', alignSelf: { xs: 'flex-start', sm: 'auto' } }}
                        >
                          Resend code
                        </Button>
                      </Stack>

                      <Button
                        type="button"
                        size="small"
                        variant="outlined"
                        onClick={resetSignupVerificationState}
                        disabled={isLoading}
                        sx={{ mt: 1, textTransform: 'none' }}
                      >
                        Edit email details
                      </Button>
                    </Box>
                  )}

                  {/* Forgot Password - Sign In Only */}
                  {isLoginMode && !twoFactorRequired && (
                    <Box sx={{ textAlign: 'right', mb: 1.5 }}>
                      <Button
                        variant="text"
                        size="small"
                        onClick={() => {
                          setShowForgotPassword(true)
                          setFormError('')
                          setSuccessMessage('')
                        }}
                        sx={{ 
                          textTransform: 'none',
                          color: 'primary.main', 
                          fontWeight: 500,
                          py: 0.5,
                          px: 1,
                          minWidth: 'auto',
                          transition: 'all 0.2s ease',
                          '&:hover': {
                            color: 'primary.dark',
                            textDecoration: 'underline',
                            bgcolor: 'transparent'
                          }
                        }}
                      >
                        Forgot password?
                      </Button>
                    </Box>
                  )}

                  {/* Submit Button */}
                  <Button
                    type="submit"
                    fullWidth
                    variant="contained"
                    disabled={isLoading}
                    sx={{ 
                      py: 1,
                      borderRadius: 2,
                      textTransform: 'none',
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      background: 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)',
                      boxShadow: '0 4px 20px rgba(25, 118, 210, 0.4)',
                      transition: 'all 0.3s ease',
                      mb: 1,
                      '&:hover': {
                        transform: 'translateY(-2px)',
                        boxShadow: '0 6px 30px rgba(25, 118, 210, 0.6)'
                      },
                      '&:disabled': {
                        boxShadow: 'none'
                      }
                    }}
                  >
                {isLoading ? (
                  'Please wait...'
                ) : (
                      isLoginMode
                        ? (twoFactorRequired ? 'Verify Code' : 'Sign In')
                        : (signupVerificationRequired ? 'Verify & Create Account' : 'Create Account')
                    )}
                  </Button>

                  {!twoFactorRequired && !signupVerificationRequired && <Divider sx={{ my: 2 }} />}

                  {/* Toggle Text */}
                  {!twoFactorRequired && !signupVerificationRequired && (
                    <>
                      <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', mb: 1 }}>
                        {isLoginMode
                          ? 'Don\'t have an account?'
                          : 'Already have an account?'}
                      </Typography>
                      <Button
                        fullWidth
                        variant="outlined"
                        onClick={toggleMode}
                        disabled={isLoading}
                        sx={{
                          textTransform: 'none',
                          fontWeight: 600,
                          borderRadius: 2,
                          py: 1,
                          color: 'primary.main',
                          borderColor: 'primary.main',
                          fontSize: '0.95rem',
                          transition: 'all 0.3s ease',
                          '&:hover': {
                            bgcolor: 'primary.light',
                            color: 'white',
                            borderColor: 'primary.light'
                          }
                        }}
                      >
                        {isLoginMode ? 'Create Account' : 'Sign In'}
                      </Button>
                    </>
                  )}
                  </Box>
                )}
              </Box>

              {/* Footer */}
              <Box sx={{ px: { xs: 2, sm: 3 }, py: 1.5, textAlign: 'center', borderTop: `1px solid ${theme.palette.divider}`, bgcolor: theme.palette.mode === 'light' ? 'rgba(0,0,0,0.02)' : 'rgba(255,255,255,0.02)' }}>
                <Typography 
                  variant="caption" 
                  color="text.secondary"
                  sx={{ fontSize: '0.7rem' }}
                >
                  © {new Date().getFullYear()} KeeWeb
                </Typography>
              </Box>
            </Paper>
          </Box>
        </Box>
      </Container>
    </Box>
  )
}

export default Index
