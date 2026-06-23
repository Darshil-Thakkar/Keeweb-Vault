const STATUS_MESSAGE_MAP = {
  400: 'Some fields are invalid. Please review your input and try again.',
  401: 'Your session has expired. Please sign in again.',
  403: 'You are not allowed to perform this action.',
  404: 'The requested data was not found.',
  409: 'This action conflicts with existing data. Please refresh and try again.',
  422: 'Validation failed. Please review your input and try again.',
  429: 'Too many requests. Please wait a moment and try again.',
  500: 'Server error. Please try again in a moment.',
  502: 'Service is temporarily unavailable. Please try again soon.',
  503: 'Service is temporarily unavailable. Please try again soon.',
  504: 'Request timed out. Please try again.'
}

export const getStatusFallbackMessage = (status) => {
  if (!status) return null
  return STATUS_MESSAGE_MAP[status] || null
}

export const getReadableErrorMessage = (error, fallback = 'Something went wrong. Please try again.') => {
  if (!error) return fallback

  if (typeof error === 'string' && error.trim()) {
    return error.trim()
  }

  const apiMessage = error?.response?.data?.message || error?.data?.message
  if (typeof apiMessage === 'string' && apiMessage.trim()) {
    return apiMessage.trim()
  }

  const status = error?.response?.status || error?.status
  const mappedByStatus = getStatusFallbackMessage(status)
  if (mappedByStatus) {
    return mappedByStatus
  }

  const message = typeof error?.message === 'string' ? error.message.trim() : ''
  const errorCode = String(error?.code || '').toUpperCase()

  if (errorCode === 'ERR_CANCELED') {
    return 'Vault locked. Unlock your vault to continue.'
  }

  if (message) {
    if (/vault locked|stale response.*vault|vault.*transition/i.test(message)) {
      return 'Vault locked. Unlock your vault to continue.'
    }

    const statusCodeMatch = message.match(/status code\s*(\d{3})/i)
    if (statusCodeMatch) {
      const parsedStatus = Number(statusCodeMatch[1])
      const mapped = getStatusFallbackMessage(parsedStatus)
      if (mapped) return mapped
    }

    if (/network\s*error|failed to fetch|load failed/i.test(message)) {
      return 'Network error. Check your connection and try again.'
    }

    return message
  }

  return fallback
}
