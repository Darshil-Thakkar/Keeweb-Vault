export const MASTER_PASSWORD_REQUIREMENTS = {
  minLength: 12,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  noSpaces: true
}

export const getMasterPasswordPolicyDescription = () => (
  'Use at least 12 characters with uppercase, lowercase, number, and special character. Spaces are not allowed.'
)

export const validateMasterPasswordStrength = (password) => {
  const value = typeof password === 'string' ? password : ''
  const errors = []

  if (MASTER_PASSWORD_REQUIREMENTS.noSpaces && /\s/.test(value)) {
    errors.push('Password cannot contain spaces')
  }

  if (value.length < MASTER_PASSWORD_REQUIREMENTS.minLength) {
    errors.push(`Password must be at least ${MASTER_PASSWORD_REQUIREMENTS.minLength} characters long`)
  }

  if (MASTER_PASSWORD_REQUIREMENTS.requireUppercase && !/[A-Z]/.test(value)) {
    errors.push('Password must include at least one uppercase letter')
  }

  if (MASTER_PASSWORD_REQUIREMENTS.requireLowercase && !/[a-z]/.test(value)) {
    errors.push('Password must include at least one lowercase letter')
  }

  if (MASTER_PASSWORD_REQUIREMENTS.requireNumber && !/[0-9]/.test(value)) {
    errors.push('Password must include at least one number')
  }

  if (MASTER_PASSWORD_REQUIREMENTS.requireSpecial && !/[^A-Za-z0-9]/.test(value)) {
    errors.push('Password must include at least one special character')
  }

  return {
    isValid: errors.length === 0,
    errors,
    message: errors[0] || ''
  }
}
