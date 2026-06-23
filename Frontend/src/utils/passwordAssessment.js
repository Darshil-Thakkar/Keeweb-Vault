// Lazy singleton — the 835KB zxcvbn bundle is NOT loaded until first password assessment.
let _zxcvbn = null;
const loadZxcvbn = async () => {
  if (!_zxcvbn) {
    const mod = await import('zxcvbn');
    _zxcvbn = mod.default ?? mod;
  }
  return _zxcvbn;
};
// Sync fallback used only after async pre-load in calculateSinglePasswordScore
const getZxcvbn = () => _zxcvbn;

const COMMON_PASSWORDS = new Set([
  'password',
  'password123',
  '123456',
  '12345678',
  '123456789',
  'qwerty',
  'abc123',
  'admin',
  'letmein',
  'welcome',
  'iloveyou',
  'monkey',
  'dragon',
  'football',
  'baseball',
  'master',
  'sunshine',
  'login',
  'passw0rd',
  '111111'
])

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

const hasLower = (value) => /[a-z]/.test(value)
const hasUpper = (value) => /[A-Z]/.test(value)
const hasNumber = (value) => /[0-9]/.test(value)
const hasSymbol = (value) => /[^A-Za-z0-9]/.test(value)

const estimateCharsetSize = (password) => {
  let size = 0
  if (hasLower(password)) size += 26
  if (hasUpper(password)) size += 26
  if (hasNumber(password)) size += 10
  if (hasSymbol(password)) size += 33
  return size || 1
}

const hasSequentialRun = (password, runLength = 3) => {
  if (!password || password.length < runLength) return false
  const value = password.toLowerCase()

  for (let i = 0; i <= value.length - runLength; i += 1) {
    let ascending = true
    let descending = true

    for (let j = 1; j < runLength; j += 1) {
      const prev = value.charCodeAt(i + j - 1)
      const curr = value.charCodeAt(i + j)
      if (curr !== prev + 1) ascending = false
      if (curr !== prev - 1) descending = false
    }

    if (ascending || descending) return true
  }

  return false
}

const hasRepeatedRun = (password) => /(.)\1{2,}/.test(password)

const hasKeyboardPattern = (password) => {
  const value = password.toLowerCase()
  return /qwerty|asdf|zxcv|1234|4321|abcd|dcba/.test(value)
}

export const calculateSinglePasswordScore = async (rawPassword) => {
  const password = typeof rawPassword === 'string' ? rawPassword : ''
  if (!password) {
    return {
      score: 0,
      entropyBits: 0,
      crackTimeDisplay: 'instant',
      zxcvbnScore: 0,
      riskFlags: ['empty']
    }
  }

  const zxcvbn = await loadZxcvbn()
  const length = password.length
  const charsetSize = estimateCharsetSize(password)
  const entropyBits = length * Math.log2(charsetSize)
  const zxcvbnResult = zxcvbn(password)
  const zxcvbnScore = Number(zxcvbnResult?.score || 0)

  const charClasses = [hasLower(password), hasUpper(password), hasNumber(password), hasSymbol(password)]
    .filter(Boolean)
    .length

  const lengthScore = clamp((length / 20) * 20, 0, 20)
  const entropyScore = clamp((entropyBits / 80) * 25, 0, 25)
  const compositionScore = clamp((charClasses / 4) * 10, 0, 10)
  const zxcvbnWeightedScore = clamp((zxcvbnScore / 4) * 40, 0, 40)
  const longLengthBonus = length >= 16 ? 5 : 0

  let penalty = 0
  const riskFlags = []

  if (length < 10) penalty += 10
  if (length < 10) riskFlags.push('short')

  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    penalty += 30
    riskFlags.push('common')
  }
  if (hasSequentialRun(password)) {
    penalty += 10
    riskFlags.push('sequential')
  }
  if (hasRepeatedRun(password)) {
    penalty += 8
    riskFlags.push('repeated')
  }
  if (hasKeyboardPattern(password)) {
    penalty += 8
    riskFlags.push('keyboard-pattern')
  }
  if (/^[A-Za-z]+$/.test(password) || /^[0-9]+$/.test(password)) {
    penalty += 10
    riskFlags.push('single-class')
  }

  const score = lengthScore + entropyScore + compositionScore + zxcvbnWeightedScore + longLengthBonus - penalty
  return {
    score: Math.round(clamp(score, 0, 100)),
    entropyBits: Math.round(entropyBits),
    crackTimeDisplay: zxcvbnResult?.crack_times_display?.offline_slow_hashing_1e4_per_second || 'unknown',
    zxcvbnScore,
    riskFlags
  }
}

export const calculatePortfolioPasswordScore = async (passwordEntries) => {
  const entries = Array.isArray(passwordEntries) ? passwordEntries : []
  if (entries.length === 0) {
    return {
      score: 0,
      details: {
        averageStrength: 0,
        uniqueRatio: 0,
        strongRatio: 0,
        weakRatio: 0,
        reusedCount: 0,
        averageEntropyBits: 0,
        weakCrackTimeRatio: 0
      }
    }
  }

  const normalizedPasswords = entries
    .map((entry) => (typeof entry?.password === 'string' ? entry.password : ''))
    .filter((value) => value.length > 0)

  if (normalizedPasswords.length === 0) {
    return {
      score: 0,
      details: {
        averageStrength: 0,
        uniqueRatio: 0,
        strongRatio: 0,
        weakRatio: 0,
        reusedCount: 0,
        averageEntropyBits: 0,
        weakCrackTimeRatio: 0
      }
    }
  }

  const assessments = await Promise.all(normalizedPasswords.map(calculateSinglePasswordScore))
  const individualScores = assessments.map((item) => item.score)
  const averageStrength = individualScores.reduce((sum, value) => sum + value, 0) / individualScores.length
  const uniqueCount = new Set(normalizedPasswords).size
  const uniqueRatio = uniqueCount / normalizedPasswords.length
  const reusedCount = normalizedPasswords.length - uniqueCount
  const strongCount = individualScores.filter((value) => value >= 70).length
  const weakCount = individualScores.filter((value) => value < 40).length
  const strongRatio = strongCount / individualScores.length
  const weakRatio = weakCount / individualScores.length
  const averageEntropyBits = assessments.reduce((sum, item) => sum + item.entropyBits, 0) / assessments.length
  const weakCrackTimeCount = assessments.filter((item) => item.zxcvbnScore <= 1).length
  const weakCrackTimeRatio = weakCrackTimeCount / assessments.length
  const resilienceRatio = 1 - weakCrackTimeRatio

  const blendedScore = Math.round(
    averageStrength * 0.6 +
    uniqueRatio * 100 * 0.15 +
    strongRatio * 100 * 0.15 +
    resilienceRatio * 100 * 0.1 -
    weakRatio * 10
  )

  return {
    score: clamp(blendedScore, 0, 100),
    details: {
      averageStrength: Math.round(averageStrength),
      uniqueRatio: Math.round(uniqueRatio * 100),
      strongRatio: Math.round(strongRatio * 100),
      weakRatio: Math.round(weakRatio * 100),
      reusedCount,
      averageEntropyBits: Math.round(averageEntropyBits),
      weakCrackTimeRatio: Math.round(weakCrackTimeRatio * 100)
    }
  }
}
