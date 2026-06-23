import React, { useState, useCallback, useEffect, useRef } from 'react'
import { useAuth } from './AuthContext'
import { useVault } from './VaultContext'
import { PasswordContext } from './passwordContextInstance'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import {
  prepareVaultEntryPayload,
  encryptPayloadWithDataKey,
  unwrapDataKeySymmetric,
  decryptPayloadWithDataKey,
  unwrapDataKeyAsymmetric,
  importPublicKeyBase64,
  wrapDataKeyAsymmetric,
  generateUserKeyPair,
  exportPublicKeyBase64,
  wrapPrivateKey,
  unwrapPrivateKey
} from '../utils/cryptoUtils';
import { getReadableErrorMessage } from '../utils/errorMessages'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'

const VAULT_FORCE_REVERIFY_KEY = 'vaultForceReverify'
const VAULT_CHANGE_PENDING_KEY = 'vaultMasterChangePending'
const VAULT_LAST_REVERIFY_AT_KEY = 'vaultLastReverifyAt'
const getVaultRecoveryAttemptKey = (userId) => `vaultRecoveryAttempted:${userId}`
const REVERIFY_DEDUPE_WINDOW_MS = 20000
const PUBLIC_KEY_CACHE_TTL_MS = 10 * 60 * 1000

const pickDecryptedFields = (passwordData = {}) => ({
  username: passwordData.username,
  password: passwordData.password,
  url: passwordData.url,
  remarks: passwordData.remarks,
  expires: passwordData.expires,
  customFields: passwordData.customFields,
  totpSecret: passwordData.totpSecret
})

const isExpectedEntryDecryptFailure = (error) => {
  const message = String(error?.message || '').toLowerCase()
  const name = String(error?.name || '').toLowerCase()
  return (
    name === 'operationerror'
    || message.includes('operationerror')
    || message.includes('missing share key or user private key')
    || message.includes('missing user private key')
    || message.includes('share key no longer matches')
  )
}

export const PasswordProvider = ({ children }) => {
  const { isLoaded, isSignedIn, userId, apiClient, userData, fetchUserData } = useAuth()
  const { isVaultUnlocked, encryptionKey, lockVault, userPrivateKey, setUserPrivateKey, orgPrivateKey, setOrgPrivateKey } = useVault()
  


  const escrowOptionsRef = useRef(undefined)
  const recoveryAttemptedRef = useRef(false)
  const recoveryInFlightRef = useRef(false)
  const isFetchingRef = useRef(false)
  const publicKeyCacheRef = useRef(new Map())
  const publicKeyInFlightRef = useRef(new Map())
  const { lastMessage } = useKeeWebWebSocket()
  const activeKey = encryptionKey
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const resolveRecipientPublicKey = useCallback(async (email) => {
    const normalizedEmail = String(email || '').trim().toLowerCase()
    if (!normalizedEmail) {
      return { success: false, message: 'Recipient email is required.' }
    }

    const now = Date.now()
    const cached = publicKeyCacheRef.current.get(normalizedEmail)
    if (cached && (now - Number(cached.cachedAt || 0)) < PUBLIC_KEY_CACHE_TTL_MS) {
      return {
        success: true,
        userId: cached.userId,
        publicKey: cached.publicKey
      }
    }

    if (publicKeyInFlightRef.current.has(normalizedEmail)) {
      return publicKeyInFlightRef.current.get(normalizedEmail)
    }

    const requestPromise = (async () => {
      try {
        const pubKeyRes = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(normalizedEmail)}`)
        if (!pubKeyRes.data?.success) {
          return { success: false, message: pubKeyRes.data?.message || 'Failed to fetch user public key.' }
        }

        const targetUserId = String(pubKeyRes.data?.data?.userId || '').trim()
        const targetPublicKeyB64 = String(pubKeyRes.data?.data?.publicKey || '').trim()
        if (!targetUserId || !targetPublicKeyB64) {
          return { success: false, message: 'Recipient vault key data is incomplete.' }
        }

        publicKeyCacheRef.current.set(normalizedEmail, {
          userId: targetUserId,
          publicKey: targetPublicKeyB64,
          cachedAt: Date.now()
        })

        return {
          success: true,
          userId: targetUserId,
          publicKey: targetPublicKeyB64
        }
      } catch (error) {
        return {
          success: false,
          message: getReadableErrorMessage(error, 'Failed to fetch user public key.')
        }
      } finally {
        publicKeyInFlightRef.current.delete(normalizedEmail)
      }
    })()

    publicKeyInFlightRef.current.set(normalizedEmail, requestPromise)
    return requestPromise
  }, [apiClient])

  /**
   * Helper to unwrap the underlying AES data_key for a specific password entry
   * (Exported so components like Attachments can encrypt/decrypt files on demand)
   */
  const unwrapEntryDataKey = useCallback(async (passwordEntry) => {
    if (!activeKey) throw new Error('Vault is locked');
    
    if (passwordEntry.userId && String(passwordEntry.userId) !== String(userId || '')) {
      const myShare = passwordEntry.shares?.find((s) => String(s?.userId || '') === String(userId || ''));
      if (myShare && userPrivateKey) {
        try {
          return await unwrapDataKeyAsymmetric(myShare.encryptedKey, userPrivateKey);
        } catch {
          const keyMismatchError = new Error('Share key no longer matches your vault keys. Ask sender to re-share this password.');
          keyMismatchError.name = 'OperationError';
          throw keyMismatchError;
        }
      }
      throw new Error("Missing share key or user private key");
    } else if (passwordEntry.encryptedKeyForUser) {
      try {
        return await unwrapDataKeySymmetric(passwordEntry.encryptedKeyForUser, activeKey);
      } catch {
        if (userPrivateKey) {
          // Admin-created entries can wrap the user key asymmetrically.
          return await unwrapDataKeyAsymmetric(passwordEntry.encryptedKeyForUser, userPrivateKey);
        }
        throw new Error('Missing user private key for entry decryption');
      }
    }
    return activeKey; // Legacy fallback
  }, [userId, userPrivateKey, activeKey]);

  const getEscrowOptions = useCallback(async () => {
    if (escrowOptionsRef.current !== undefined) {
      return escrowOptionsRef.current
    }

    const response = await apiClient.get('/api/user/escrow-config')
    const data = response?.data?.data

    if (data?.enabled) {
      if (!(typeof data.publicKeyPem === 'string' && data.publicKeyPem.trim())) {
        throw new Error('Escrow is enabled but public key configuration is missing')
      }

      escrowOptionsRef.current = {
        publicKeyPem: data.publicKeyPem,
        keyId: data.keyId || null
      }
      return escrowOptionsRef.current
    }

    escrowOptionsRef.current = null
    return null
  }, [apiClient])

  const forceVaultReverify = useCallback((messageText, messageTitle = 'Vault Re-Verification Required', eventTs = Date.now()) => {
    const lastReverifyAt = Number(sessionStorage.getItem(VAULT_LAST_REVERIFY_AT_KEY) || 0)
    if (lastReverifyAt && (eventTs - lastReverifyAt) < REVERIFY_DEDUPE_WINDOW_MS) {
      return
    }

    sessionStorage.setItem(VAULT_LAST_REVERIFY_AT_KEY, String(eventTs))
    lockVault()

    const flashMessage = {
      severity: 'warning',
      title: messageTitle,
      text: messageText || 'Vault security settings changed. Verify your master password to unlock vault.'
    }
    sessionStorage.setItem('vaultFlashMessage', JSON.stringify(flashMessage))

    if (window.location.pathname !== '/secure') {
      navigate('/secure')
    }
  }, [lockVault, navigate])

  useEffect(() => {
    const onStorage = (event) => {
      if (!isSignedIn) return
      if (event.key !== VAULT_FORCE_REVERIFY_KEY || !event.newValue) return

      try {
        const payload = JSON.parse(event.newValue)
        if (payload?.userId && userId && payload.userId !== userId) {
          return
        }
        const eventTs = Number(payload?.ts) || Date.now()
        forceVaultReverify(payload?.text, payload?.title, eventTs)
      } catch {
        forceVaultReverify('Vault security settings changed. Verify your master password to unlock vault.', 'Vault Re-Verification Required', Date.now())
      }
    }

    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [isSignedIn, forceVaultReverify, userId])

  // Auto-initialize RSA keys for sharing when vault unlocks
  useEffect(() => {
    const initKeys = async () => {
      if (!isLoaded || !isSignedIn || !isVaultUnlocked || !activeKey) return;

      try {
        const profile = userData || await fetchUserData();
        if (!profile) return;

        const { publicKey, encryptedPrivateKey, role } = profile;
        const updates = {};
        let generatedPrivateKey = null;

        if (!userPrivateKey) {
          if (publicKey && encryptedPrivateKey) {
            const privateKey = await unwrapPrivateKey(encryptedPrivateKey, activeKey);
            setUserPrivateKey(privateKey);
          } else {
            const keyPair = await generateUserKeyPair();
            updates.publicKey = await exportPublicKeyBase64(keyPair.publicKey);
            updates.encryptedPrivateKey = await wrapPrivateKey(keyPair.privateKey, activeKey);
            generatedPrivateKey = keyPair.privateKey;
          }
        }

        if (Object.keys(updates).length > 0) {
          await apiClient.patch('/api/user/vault-keys', updates);
        }

        if (generatedPrivateKey) {
          setUserPrivateKey(generatedPrivateKey);
        }
      } catch (err) {
        console.error('Failed to initialize user RSA keys:', err);
      }
    };
    initKeys();
  }, [isLoaded, isSignedIn, isVaultUnlocked, activeKey, userPrivateKey, apiClient, setUserPrivateKey]);

  const queryEnabled = Boolean(isLoaded && isSignedIn && userId && activeKey)

  const {
    data: passwords = [],
    isLoading,
    isFetching,
    isFetched: hasFetched,
    refetch
  } = useQuery({
    queryKey: ['passwords', userId],
    queryFn: async () => {
      try {
        const decryptList = async (items = []) => {
          const results = await Promise.all(
            items.map(async (encryptedEntry) => {
              try {
                const dataKey = await unwrapEntryDataKey(encryptedEntry);
                const decryptedData = await decryptPayloadWithDataKey(
                  encryptedEntry.encryptedData,
                  encryptedEntry.iv,
                  encryptedEntry.authTag,
                  dataKey
                );
                return {
                  ...encryptedEntry,
                  ...decryptedData,
                  isSharedWithMe: String(encryptedEntry?.userId || '') !== String(userId || ''),
                  myShare: Array.isArray(encryptedEntry?.shares)
                    ? encryptedEntry.shares.find((s) => String(s?.userId) === String(userId || '')) || null
                    : null
                }
              } catch (error) {
                if (!isExpectedEntryDecryptFailure(error)) {
                  console.error('Failed to decrypt password entry:', error)
                }
                if (String(encryptedEntry?.userId || '') !== String(userId || '')) {
                  return null
                }
                return { ...encryptedEntry, decryptFailed: true }
              }
            })
          )
          return results.filter(Boolean)
        }

        const response = await apiClient.get('/api/password/get')
        if (response.data.success) {
          const rawItems = Array.isArray(response.data.data) ? response.data.data : []
          return await decryptList(rawItems)
        }
        return []
      } catch (error) {
        console.error('Error fetching passwords:', error)
        return []
      }
    },
    enabled: queryEnabled,
  })

  const loading = (isLoading || isFetching) && queryEnabled

  const fetchPasswords = useCallback(async (options = {}) => {
    if (!queryEnabled) return
    if (!options?.force) {
      const state = queryClient.getQueryState(['passwords', userId])
      if (state && state.isStale === false) return
    }
    await refetch()
  }, [refetch, queryEnabled, queryClient, userId])

  const setPasswords = useCallback((updater) => {
    queryClient.setQueryData(['passwords', userId], updater)
  }, [queryClient, userId])

  useEffect(() => {
    if (!isVaultUnlocked || !encryptionKey) {
      queryClient.removeQueries({ queryKey: ['passwords', userId] })
      escrowOptionsRef.current = undefined
      recoveryInFlightRef.current = false
    }
  }, [isVaultUnlocked, encryptionKey, queryClient, userId])

  useEffect(() => {
    if (!isSignedIn || !isVaultUnlocked || !Array.isArray(passwords) || !passwords.length) {
      return
    }

    const timers = []
    const now = Date.now()
    const expiredIds = []

    passwords.forEach((entry) => {
      if (!entry?.isSharedWithMe) {
        return
      }

      const expiresAtRaw = entry?.myShare?.validityExpiresAt
      if (!expiresAtRaw) {
        return
      }

      const expiresAt = new Date(expiresAtRaw).getTime()
      if (!Number.isFinite(expiresAt)) {
        return
      }

      if (expiresAt <= now) {
        expiredIds.push(String(entry._id))
        return
      }

      const timeoutMs = Math.max(0, expiresAt - now + 50)
      const timer = setTimeout(() => {
        setPasswords((prev) => prev.filter((p) => String(p._id) !== String(entry._id)))
      }, timeoutMs)
      timers.push(timer)
    })

    if (expiredIds.length) {
      setPasswords((prev) => prev.filter((p) => !expiredIds.includes(String(p._id))))
    }

    return () => {
      timers.forEach((timer) => clearTimeout(timer))
    }
  }, [passwords, isSignedIn, isVaultUnlocked, fetchPasswords])

  useEffect(() => {
    if (!isVaultUnlocked || !activeKey || !userPrivateKey || isFetchingRef.current) return

    const hasPossiblyUndecryptedEntries = (passwords || []).some((entry) => {
      if (entry?.decryptFailed) return false
      const hasCiphertext = Boolean(entry?.encryptedData && entry?.iv && entry?.authTag)
      const hasPlainFields = Boolean(entry?.username || entry?.password)
      return hasCiphertext && !hasPlainFields
    })

    if (hasPossiblyUndecryptedEntries) {
      fetchPasswords({ silent: true })
    }
  }, [userPrivateKey, isVaultUnlocked, activeKey, passwords, fetchPasswords])

  const recoverVaultKeysIfNeeded = useCallback(async () => {
    if (!isLoaded || !isSignedIn || !userId || !isVaultUnlocked || !activeKey || !userPrivateKey) return
    if (recoveryAttemptedRef.current || recoveryInFlightRef.current) return
    if (!hasFetched) return

    const recoveryAttemptKey = getVaultRecoveryAttemptKey(userId)
    const alreadyAttempted = sessionStorage.getItem(recoveryAttemptKey) === 'true'
    if (alreadyAttempted) {
      recoveryAttemptedRef.current = true
      return
    }

    const hasPendingRecoveryEntries = passwords.some((entry) => entry?.syncRequired === true)
    if (!hasPendingRecoveryEntries) {
      recoveryAttemptedRef.current = true
      sessionStorage.setItem(recoveryAttemptKey, 'true')
      return
    }

    recoveryInFlightRef.current = true
    try {
      const response = await apiClient.post('/api/user/recover-password-keys')
      const recovered = Number(response?.data?.data?.recovered || 0)
      recoveryAttemptedRef.current = true
      sessionStorage.setItem(recoveryAttemptKey, 'true')

      if (response?.data?.success && recovered > 0) {
        await fetchPasswords({ silent: true })
      }
    } catch (error) {
      const statusCode = error?.response?.status
      // Missing public key can happen briefly while keypair update propagates.
      if (statusCode !== 409) {
        recoveryAttemptedRef.current = true
        sessionStorage.setItem(recoveryAttemptKey, 'true')
      }
    } finally {
      recoveryInFlightRef.current = false
    }
  }, [isLoaded, isSignedIn, userId, isVaultUnlocked, activeKey, userPrivateKey, apiClient, fetchPasswords, passwords])

  useEffect(() => {
    recoverVaultKeysIfNeeded()
  }, [recoverVaultKeysIfNeeded])

  useEffect(() => {
    if (!isSignedIn || !lastMessage || lastMessage.type !== 'vaultSecurityEvent') return

    const pendingTs = Number(sessionStorage.getItem(VAULT_CHANGE_PENDING_KEY) || 0)
    if (pendingTs && (Date.now() - pendingTs) < 15000) {
      return
    }

    const payload = lastMessage.data || {}
    if (
      payload.type !== 'masterPasswordChanged'
      && payload.type !== 'masterPasswordSet'
      && payload.type !== 'masterPasswordResetByAdmin'
      && payload.type !== 'vaultRecoveryCompleted'
    ) return

    if (payload.type === 'vaultRecoveryCompleted') {
      if (isVaultUnlocked && activeKey) {
        fetchPasswords({ silent: true })
      }
      return
    }

    if (payload.type === 'masterPasswordResetByAdmin' && userId) {
      sessionStorage.removeItem(getVaultRecoveryAttemptKey(userId))
      recoveryAttemptedRef.current = false
      recoveryInFlightRef.current = false
    }

    // Relay over localStorage so all tabs are forced to re-verify, even if a tab misses a socket event.
    localStorage.setItem(VAULT_FORCE_REVERIFY_KEY, JSON.stringify({
      userId,
      title: 'Vault Re-Verification Required',
      text: payload.message || 'Vault security settings changed. Verify your master password to unlock vault.',
      ts: Date.now()
    }))

    const eventTs = Number(payload.ts) || Date.now()
    forceVaultReverify(payload.message, 'Vault Re-Verification Required', eventTs)
  }, [isSignedIn, lastMessage, forceVaultReverify, userId, isVaultUnlocked, activeKey, fetchPasswords])

  /**
   * Create a new encrypted password entry
   * Encrypt client-side before sending to server
   */
  const createPassword = useCallback(
    async (passwordData) => {
      if (!activeKey) {
        throw new Error('Encryption key not initialized. Vault must be unlocked.')
      }

      try {
        const payload = pickDecryptedFields(passwordData)
        const escrowOptions = await getEscrowOptions()
        const encrypted = await prepareVaultEntryPayload(payload, activeKey, escrowOptions)

        let folderMemberEncryptedKeys = null
        const folderId = String(passwordData?.folder || '').trim()

        if (folderId) {
          const folderAccessResponse = await apiClient.get(`/api/folder/access/${folderId}`)
          if (!folderAccessResponse?.data?.success) {
            return {
              success: false,
              message: folderAccessResponse?.data?.message || 'Failed to load folder sharing recipients'
            }
          }

          const recipients = Array.isArray(folderAccessResponse?.data?.data?.recipients)
            ? folderAccessResponse.data.data.recipients
            : []

          if (recipients.length > 0) {
            const entryDataKey = await unwrapDataKeySymmetric(encrypted.encryptedKeyForUser, activeKey)
            const memberEncryptedKeys = {}

            for (const recipient of recipients) {
              const recipientUserId = String(recipient?.userId || '').trim()
              const recipientEmail = String(recipient?.email || '').trim().toLowerCase()

              if (!recipientUserId || !recipientEmail || recipientUserId === String(userId || '')) {
                continue
              }

              const publicKeyResponse = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(recipientEmail)}`)
              if (!publicKeyResponse?.data?.success) {
                return {
                  success: false,
                  message: publicKeyResponse?.data?.message || `Failed to fetch public key for ${recipientEmail}`
                }
              }

              const recipientPublicKeyB64 = String(publicKeyResponse?.data?.data?.publicKey || '').trim()
              if (!recipientPublicKeyB64) {
                return {
                  success: false,
                  message: `Recipient vault key missing for ${recipientEmail}`
                }
              }

              const recipientPublicKey = await importPublicKeyBase64(recipientPublicKeyB64)
              memberEncryptedKeys[recipientUserId] = await wrapDataKeyAsymmetric(entryDataKey, recipientPublicKey)
            }

            if (Object.keys(memberEncryptedKeys).length > 0) {
              folderMemberEncryptedKeys = memberEncryptedKeys
            }
          }
        }

        // Send encrypted blob to server
        const response = await apiClient.post('/api/password/create', {
          title: passwordData.title,
          ...encrypted,
          icon: passwordData.icon,
          color: passwordData.color,
          folder: passwordData.folder,
          tags: passwordData.tags,
          folderMemberEncryptedKeys
        })

        if (response.data.success) {
          // Keep server canonical relations (tags/folder) and merge only decrypted fields for UI.
          const result = {
            ...response.data.data,
            ...pickDecryptedFields(passwordData)
          }
          // Update local state immediately for instant UI feedback.
          setPasswords(prev => {
            const exists = prev.some(p => p._id === result._id)
            if (exists) {
              return prev.map(p => (p._id === result._id ? result : p))
            }
            return [result, ...prev]
          })

          // Return in format expected by passwordform.jsx
          return {
            success: true,
            data: result
          }
        } else {
          return {
            success: false,
            message: response.data.message || 'Failed to create password'
          }
        }
      } catch (error) {
        console.error('Error creating password:', error)
        return {
          success: false,
          message: getReadableErrorMessage(error, 'Failed to create password')
        }
      }
    },
    [activeKey, apiClient, getEscrowOptions, userId]
  )

  /**
   * Update an existing password entry
   * Encrypt client-side before sending to server
   */
  const updatePassword = useCallback(
    async (id, updatedData) => {
      if (!activeKey) {
        throw new Error('Encryption key not initialized. Vault must be unlocked.')
      }

      try {
        const payload = pickDecryptedFields(updatedData)

      const existingEntry = passwords.find((p) => String(p._id || p.id) === String(id))

        let encrypted
        if (existingEntry && String(existingEntry.userId || '') === String(userId || '') && existingEntry.encryptedKeyForUser) {
          const existingDataKey = await unwrapEntryDataKey(existingEntry)
          const encryptedPayload = await encryptPayloadWithDataKey(existingDataKey, payload)

          encrypted = {
            ...encryptedPayload,
            encryptedKeyForUser: existingEntry.encryptedKeyForUser,
            encryptedKeyForEscrow: existingEntry.encryptedKeyForEscrow || null,
            escrowKeyId: existingEntry.escrowKeyId || null
          }
        } else {
          const escrowOptions = await getEscrowOptions()
          encrypted = await prepareVaultEntryPayload(payload, activeKey, escrowOptions)
        }

        // Send encrypted blob to server
        const response = await apiClient.patch(`/api/password/update/${id}`, {
          title: updatedData.title,
          ...encrypted,
          icon: updatedData.icon,
          color: updatedData.color,
          folder: updatedData.folder,
          tags: updatedData.tags
        })

        if (response.data.success) {
          // Keep server canonical relations (tags/folder) and merge only decrypted fields for UI.
          const result = {
            ...response.data.data,
            ...pickDecryptedFields(updatedData)
          }
          setPasswords(prev =>
            prev.map(p => (p._id === id ? result : p))
          )
          return {
            success: true,
            data: result
          }
        }

        return {
          success: false,
          message: response.data.message || 'Failed to update password'
        }
      } catch (error) {
        console.error('Error updating password:', error)
        return {
          success: false,
          message: getReadableErrorMessage(error, 'Failed to update password')
        }
      }
  }, [activeKey, apiClient, getEscrowOptions, passwords, userId, unwrapEntryDataKey]
  )

  /**
   * Share a password with another user (Zero-Knowledge)
   */
  const sharePasswordEntry = useCallback(
    async (id, sharePayload, options = {}) => {
      if (!activeKey) throw new Error('Encryption key not initialized. Vault must be unlocked.');

      try {
        const recipientType = String(sharePayload?.recipientType || 'user').trim().toLowerCase();
        const targetEmail = String(sharePayload?.email || '').trim().toLowerCase();
        const targetTeamId = String(sharePayload?.teamId || '').trim();
        const skipRefresh = options?.skipRefresh === true;

      const password = passwords.find(p => p._id === id);
        if (!password) return { success: false, message: 'Password not found.' };
        if (password.userId && password.userId !== userId) {
          return { success: false, message: 'You cannot share a password that was shared with you.' };
        }

        const dataKey = await unwrapEntryDataKey(password);
        let shareRes;

        if (recipientType === 'team') {
          let resolvedTeamRecipients = Array.isArray(sharePayload?.resolvedTeamRecipients)
            ? sharePayload.resolvedTeamRecipients
                .map((entry) => ({
                  userId: String(entry?.userId || '').trim(),
                  publicKey: String(entry?.publicKey || '').trim()
                }))
                .filter((entry) => entry.userId && entry.publicKey && entry.userId !== String(userId))
            : [];

          if (!resolvedTeamRecipients.length) {
            if (!targetTeamId) {
              return { success: false, message: 'Team is required.' };
            }

            const membersRes = await apiClient.get(`/api/team/members/${targetTeamId}`);
            if (!membersRes.data?.success) {
              return { success: false, message: membersRes.data?.message || 'Failed to load team members.' };
            }

            const members = Array.isArray(membersRes.data?.data?.members) ? membersRes.data.data.members : [];

            const resolvedResults = await Promise.all(
              members.map(async (member) => {
                const memberUserId = String(member?.userId || '').trim();
                if (!memberUserId || memberUserId === String(userId) || !member?.hasPublicKey) {
                  return null;
                }

                const memberKeyResult = await resolveRecipientPublicKey(member.email);
                if (!memberKeyResult.success) {
                  return null;
                }

                if (String(memberKeyResult.userId) !== memberUserId) {
                  return null;
                }

                return {
                  userId: memberUserId,
                  publicKey: String(memberKeyResult.publicKey || '').trim()
                };
              })
            );

            resolvedTeamRecipients = resolvedResults.filter(Boolean);
          }

          const memberEncryptedEntries = await Promise.all(
            resolvedTeamRecipients.map(async (recipient) => {
              const recipientPublicKey = await importPublicKeyBase64(recipient.publicKey);
              const encryptedKey = await wrapDataKeyAsymmetric(dataKey, recipientPublicKey);
              return [recipient.userId, encryptedKey];
            })
          );

          const memberEncryptedKeys = Object.fromEntries(memberEncryptedEntries.filter(Boolean));

          if (!Object.keys(memberEncryptedKeys).length) {
            return { success: false, message: 'No team members with initialized vault keys were found.' };
          }

          shareRes = await apiClient.post(`/api/password/share-team/${id}`, {
            teamId: targetTeamId,
            memberEncryptedKeys,
            validityExpiresAt: sharePayload?.validityExpiresAt || null,
            message: String(sharePayload?.message || '').trim()
          });
        } else {
          const resolvedRecipient = sharePayload?.resolvedRecipient && typeof sharePayload.resolvedRecipient === 'object'
            ? {
                userId: String(sharePayload.resolvedRecipient.userId || '').trim(),
                publicKey: String(sharePayload.resolvedRecipient.publicKey || '').trim()
              }
            : null;

          let targetUserId = String(resolvedRecipient?.userId || '').trim();
          let targetPublicKeyB64 = String(resolvedRecipient?.publicKey || '').trim();

          if (!targetUserId || !targetPublicKeyB64) {
            if (!targetEmail) {
              return { success: false, message: 'Recipient email is required.' };
            }

            const keyResult = await resolveRecipientPublicKey(targetEmail);
            if (!keyResult.success) {
              return { success: false, message: keyResult.message || 'Failed to fetch user public key.' };
            }

            targetUserId = String(keyResult.userId || '').trim();
            targetPublicKeyB64 = String(keyResult.publicKey || '').trim();
          }

          if (targetUserId === String(userId)) {
            return { success: false, message: 'You cannot share with yourself.' };
          }

          const recipientPublicKey = await importPublicKeyBase64(targetPublicKeyB64);
          const encryptedKeyForTarget = await wrapDataKeyAsymmetric(dataKey, recipientPublicKey);

          shareRes = await apiClient.post(`/api/password/share/${id}`, {
            targetUserId,
            encryptedKeyForTarget,
            validityExpiresAt: sharePayload?.validityExpiresAt || null,
            message: String(sharePayload?.message || '').trim()
          });
        }

        if (shareRes.data?.success) {
          if (!skipRefresh) {
            await fetchPasswords();
          }
          return {
            success: true,
            message: recipientType === 'team'
              ? 'Password shared with team successfully'
              : 'Password shared successfully'
          };
        } else {
          return { success: false, message: shareRes.data?.message || 'Failed to share password' };
        }
      } catch (err) {
        const status = Number(err?.response?.status || 0);
        if (!status || status >= 500) {
          console.error('Error sharing password:', err);
        }
        return { success: false, message: getReadableErrorMessage(err, 'Failed to share password') };
      }
  }, [activeKey, passwords, userId, unwrapEntryDataKey, fetchPasswords, resolveRecipientPublicKey]
  );

  const getPasswordAccessList = useCallback(
    async (passwordId, options = {}) => {
      try {
        const ownerUserId = String(options?.ownerUserId || '').trim()
        const response = await apiClient.get(`/api/password/access/${passwordId}`, {
          params: ownerUserId ? { ownerUserId } : undefined
        })
        if (response?.data?.success) {
          return {
            success: true,
            data: response.data.data
          }
        }

        return {
          success: false,
          message: response?.data?.message || 'Failed to load access list'
        }
      } catch (error) {
        return {
          success: false,
          message: getReadableErrorMessage(error, 'Failed to load access list')
        }
      }
    },
    [apiClient]
  )

  const revokePasswordAccess = useCallback(
    async (passwordId, targetUserId, options = {}) => {
      try {
        const ownerUserId = String(options?.ownerUserId || '').trim()
        const response = await apiClient.delete(`/api/password/access/${passwordId}/${targetUserId}`, {
          params: ownerUserId ? { ownerUserId } : undefined
        })
        if (response?.data?.success) {
          await fetchPasswords({ silent: true })
          return {
            success: true,
            message: response?.data?.message || 'Access revoked successfully'
          }
        }

        return {
          success: false,
          message: response?.data?.message || 'Failed to revoke access'
        }
      } catch (error) {
        return {
          success: false,
          message: getReadableErrorMessage(error, 'Failed to revoke access')
        }
      }
    },
    [apiClient, fetchPasswords]
  )

  /**
   * Delete a password entry
   */
  const deletePassword = useCallback(
    async (id) => {
      try {
        const response = await apiClient.delete(`/api/password/delete/${id}`)
        if (response.data.success) {
          setPasswords(prev => prev.filter(p => p._id !== id))
          return true
        }
      } catch (error) {
        console.error('Error deleting password:', error)
        throw error
      }
    },
    [apiClient]
  )

  /**
   * Handle WebSocket events for real-time updates
   */
  useEffect(() => {
    const handleUpdate = async (data) => {
      if (!activeKey) return

      if (!data || typeof data !== 'object') {
        return null
      }

      // Ignore socket payloads for another user unless this password is explicitly shared to current user.
      const hasActiveShareForCurrentUser = Array.isArray(data?.shares)
        ? data.shares.some((share) => String(share?.userId) === String(userId || ''))
        : false

      if (data.userId && String(data.userId) !== String(userId) && !hasActiveShareForCurrentUser) {
        return null
      }

      // When sync is pending, ciphertext may not match current vault key yet.
      if (data.syncRequired === true) {
        fetchPasswords({ force: true })
        return null
      }

      if (!data.encryptedData || !data.iv || !data.authTag) {
        return data
      }

      try {
        // Decrypt received encrypted data
        const dataKey = await unwrapEntryDataKey(data);
        const decryptedData = await decryptPayloadWithDataKey(
          data.encryptedData,
          data.iv,
          data.authTag,
          dataKey
        );
        return {
          ...data,
          ...decryptedData,
          isSharedWithMe: String(data?.userId || '') !== String(userId || ''),
          myShare: Array.isArray(data?.shares)
            ? data.shares.find((s) => String(s?.userId) === String(userId || '')) || null
            : null
        }
      } catch (error) {
        // Do not surface noisy decrypt logs for non-owning/admin-broadcast payloads.
        return null
      }
    }

    if (lastMessage && activeKey) {
      switch (lastMessage.type) {
        case 'passwordCreated':
          handleUpdate(lastMessage.data).then(decrypted => {
            if (!decrypted) {
              fetchPasswords({ force: true })
              return
            }
            setPasswords(prev => {
              const index = prev.findIndex(p => p._id === decrypted._id)
              if (index !== -1) {
                const updated = [...prev]
                updated[index] = { ...updated[index], ...decrypted }
                return updated
              }
              return [decrypted, ...prev]
            })
          })
          break
        case 'passwordUpdated':
        case 'passwordRestored':
          handleUpdate(lastMessage.data).then(decrypted => {
            if (!decrypted) {
              fetchPasswords({ force: true })
              return
            }
            setPasswords(prev => {
              const index = prev.findIndex(p => p._id === decrypted._id)
              if (index !== -1) {
                const updated = [...prev]
                updated[index] = decrypted
                return updated
              }
              return [...prev, decrypted]
            })
          })
          break
        case 'passwordDeleted':
        case 'passwordPermanentlyDeleted':
          if (lastMessage?.data?.userId && String(lastMessage.data.userId) !== String(userId)) {
            break
          }
          setPasswords(prev => prev.filter(p => p._id !== (lastMessage.id || lastMessage?.data?.id)))
          break
        case 'tagCreated':
        case 'tagUpdated':
        case 'tagDeleted':
        case 'folderCreated':
        case 'folderUpdated':
        case 'folderDeleted':
          fetchPasswords({ force: true })
          break
        case 'sharedDataChanged':
          fetchPasswords({ force: true })
          break
      }
    }
  }, [lastMessage, activeKey, fetchPasswords, unwrapEntryDataKey, userId])



  return (
    <PasswordContext.Provider
      value={{
        passwords,
        loading,
        fetchPasswords,
        createPassword,
        updatePassword,
        sharePasswordEntry,
        getPasswordAccessList,
        revokePasswordAccess,
        deletePassword,
        setPasswords,
        hasFetched,
        isVaultUnlocked,
        derivedKey: activeKey,
        unwrapEntryDataKey
      }}
    >
      {children}
    </PasswordContext.Provider>
  )
}