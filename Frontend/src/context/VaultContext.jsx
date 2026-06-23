import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react'
import { useAuth } from './AuthContext'
import { markVaultLocked, markVaultUnlocked } from '../utils/vaultNetworkGuard'
import { useNavigate } from 'react-router-dom'

const VaultContext = createContext()
const DEFAULT_TIMEOUT_MINUTES = 5
const getVaultTimeoutKey = (userId) => `vaultTimeout:${userId}`
const INACTIVITY_EVENTS = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll', 'click']

export const VaultProvider = ({ children }) => {
  const [isVaultUnlocked, setIsVaultUnlockedState] = useState(false)
  const [encryptionKey, setEncryptionKey] = useState(null)
  const [userPrivateKey, setUserPrivateKey] = useState(null)
  const [orgPrivateKey, setOrgPrivateKey] = useState(null)
  const { userId } = useAuth()
  const inactivityTimerRef = useRef(null)
  const navigate = useNavigate()

  const clearInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current)
      inactivityTimerRef.current = null
    }
  }, [])

  // Vault unlock state is memory-bound to the current session.
  // On refresh there is no master password in memory, so force lock.
  useEffect(() => {
    // When user changes (different userId or logout), reset vault state
    if (!userId) {
      // User logged out - immediately lock vault
      markVaultLocked()
      setIsVaultUnlockedState(false)
      setEncryptionKey(null)
      setUserPrivateKey(null)
      setOrgPrivateKey(null)
      sessionStorage.removeItem('vaultUnlocked')
      return
    }

    if (!encryptionKey) {
      markVaultLocked()
      setIsVaultUnlockedState(false)
      sessionStorage.removeItem('vaultUnlocked')
      return
    }

    if (sessionStorage.getItem('vaultUnlocked') === 'true') {
      markVaultUnlocked()
    } else {
      markVaultLocked()
    }

    const savedUnlockedState = sessionStorage.getItem('vaultUnlocked')
    setIsVaultUnlockedState(savedUnlockedState === 'true')
  }, [userId, encryptionKey])

  // Persist unlock state to localStorage
  const setIsVaultUnlocked = (value) => {
    setIsVaultUnlockedState(value)
    if (value) {
      markVaultUnlocked()
      sessionStorage.setItem('vaultUnlocked', 'true')
    } else {
      markVaultLocked()
      sessionStorage.removeItem('vaultUnlocked')
    }
  }

  const lockVault = useCallback(() => {
    markVaultLocked()
    setEncryptionKey(null)
    setUserPrivateKey(null)
    setOrgPrivateKey(null)
    setIsVaultUnlocked(false)
    clearInactivityTimer()
  }, [clearInactivityTimer])

  useEffect(() => {
    if (!isVaultUnlocked || !encryptionKey) {
      clearInactivityTimer()
      return
    }

    const getTimeoutMinutes = () => {
      const scopedTimeout = userId ? localStorage.getItem(getVaultTimeoutKey(userId)) : null
      const legacyTimeout = localStorage.getItem('vaultTimeout')
      const parsed = Number.parseInt(scopedTimeout || legacyTimeout || String(DEFAULT_TIMEOUT_MINUTES), 10)
      return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MINUTES
    }

    const lockAndRedirect = () => {
      lockVault()
      if (window.location.pathname !== '/secure') {
        navigate('/secure')
      }
    }

    const resetInactivityTimer = () => {
      clearInactivityTimer()
      const timeoutMs = getTimeoutMinutes() * 60 * 1000
      inactivityTimerRef.current = setTimeout(lockAndRedirect, timeoutMs)
    }

    resetInactivityTimer()
    INACTIVITY_EVENTS.forEach((eventName) => window.addEventListener(eventName, resetInactivityTimer))

    return () => {
      clearInactivityTimer()
      INACTIVITY_EVENTS.forEach((eventName) => window.removeEventListener(eventName, resetInactivityTimer))
    }
  }, [isVaultUnlocked, encryptionKey, userId, lockVault, clearInactivityTimer, navigate])

  return (
    <VaultContext.Provider
      value={{
        isVaultUnlocked,
        setIsVaultUnlocked,
        encryptionKey,
        setEncryptionKey,
        userPrivateKey,
        setUserPrivateKey,
        orgPrivateKey,
        setOrgPrivateKey,
        lockVault
      }}
    >
      {children}
    </VaultContext.Provider>
  )
}

export const useVault = () => useContext(VaultContext)