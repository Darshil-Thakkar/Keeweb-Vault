import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useAuth } from '../context/AuthContext';
import { useTheme, alpha } from '@mui/material/styles'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import IconButton from '@mui/material/IconButton'
import Button from '@mui/material/Button'
import AppBar from '@mui/material/AppBar'
import Toolbar from '@mui/material/Toolbar'
import Drawer from '@mui/material/Drawer'
import Stack from '@mui/material/Stack'
import Chip from '@mui/material/Chip'
import Tooltip from '@mui/material/Tooltip'
import CloseIcon from '@mui/icons-material/Close'
import GroupIcon from '@mui/icons-material/Group'
import EditIcon from '@mui/icons-material/Edit'
import CircularProgress from '@mui/material/CircularProgress'
import ShareIcon from '@mui/icons-material/Share'
import DeleteIcon from '@mui/icons-material/Delete'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import AttachFileIcon from '@mui/icons-material/AttachFile'
import DownloadIcon from '@mui/icons-material/Download'
import RefreshIcon from '@mui/icons-material/Refresh'
import PasswordForm from './passwordform'
import ShareForm from './shareform'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import Snackbar from '@mui/material/Snackbar'
import Alert from '@mui/material/Alert'
import { formatDate } from '../utils/dateUtils'
import { getIcon } from '../utils/iconUtils'
import { useFolders } from '../context/FolderContext'
import { usePasswords } from '../context/usePasswords'
import { parseTotpInput, generateLocalTotpCode } from '../utils/totp'
import { csrfFetch } from '../utils/csrf'
import { useNetworkStatus } from '../hooks/useNetworkStatus'

const viewedPasswordsSession = new Set()

const PasswordDetailsDrawer = ({
  open,
  onClose,
  password,
  onShare,
  onDelete,
  customActions,
  onUpdate,
  onSave,
  onSaveStrategy = 'legacy',
  buildAttachmentUrl,
  disableViewAudit = false,
  isLoading = false,
  loadingText = 'Decrypting password...',
  forceOwnerView = false,
  accessOwnerUserId = '',
  onOperationNotice,
  editFolders,
  editTags,
  editCreateFolderPath,
  editUploadAttachmentBase64PathBuilder,
  editDeleteAttachmentPathBuilder,
  editUpdatePasswordPathBuilder
}) => {
  const { userId, apiClient } = useAuth()
  const theme = useTheme()
  const isOnline = useNetworkStatus()
  const { folders = [] } = useFolders() || {}
  const { getPasswordAccessList, revokePasswordAccess } = usePasswords() || {}
  const isViewOnlyShared = !forceOwnerView && Boolean(password?.userId && userId && String(password.userId) !== String(userId))
  const lastLoggedPasswordIdRef = useRef(null)
  const [decryptedPassword, setDecryptedPassword] = useState('')
  const [decryptedTotpSecret, setDecryptedTotpSecret] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewUrl, setPreviewUrl] = useState(null)
  const [previewName, setPreviewName] = useState('')
  const [previewType, setPreviewType] = useState('')
  const [previewFrameLoading, setPreviewFrameLoading] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [totpTimer, setTotpTimer] = useState(0)
  const [totpError, setTotpError] = useState('')
  const [shareNotice, setShareNotice] = useState({ open: false, message: '', severity: 'success' })
  const [manageAccessOpen, setManageAccessOpen] = useState(false)
  const [manageAccessEntries, setManageAccessEntries] = useState([])
  const [manageAccessLoading, setManageAccessLoading] = useState(false)
  const [manageAccessError, setManageAccessError] = useState('')
  const [revokeInProgressUserId, setRevokeInProgressUserId] = useState('')
  const [shareTeams, setShareTeams] = useState([])

  const drawerAttachments = useMemo(() => {
    const attachmentMap = new Map()
    const rawAttachments = Array.isArray(password?.attachments) ? password.attachments : []

    rawAttachments.forEach((attachment, index) => {
      if (!attachment) return
      const rawId = attachment._id || attachment.id
      const attachmentId = rawId ? String(rawId) : ''
      const filename = String(attachment.filename || `Attachment ${index + 1}`)
      const mimetype = String(attachment.mimetype || 'application/octet-stream')
      const mapKey = attachmentId || `name:${filename.toLowerCase()}`

      if (!attachmentMap.has(mapKey)) {
        attachmentMap.set(mapKey, {
          key: mapKey,
          attachmentId,
          filename,
          mimetype
        })
      }
    })

    const fileFields = Array.isArray(password?.customFields)
      ? password.customFields.filter((field) => field?.type === 'file')
      : []

    fileFields.forEach((field, index) => {
      const fieldName = String(field?.value?.name || `Attachment ${index + 1}`)
      const fieldAttachmentId = field?.value?.attachmentId ? String(field.value.attachmentId) : ''

      const byId = fieldAttachmentId
        ? rawAttachments.find((a) => String(a?._id || a?.id || '') === fieldAttachmentId)
        : null
      const byName = !byId && fieldName
        ? rawAttachments.find((a) => String(a?.filename || '') === fieldName)
        : null
      const matchedAttachment = byId || byName

      const attachmentId = matchedAttachment
        ? String(matchedAttachment._id || matchedAttachment.id || '')
        : fieldAttachmentId
      const filename = String(matchedAttachment?.filename || fieldName)
      const mimetype = String(matchedAttachment?.mimetype || 'application/octet-stream')
      const mapKey = attachmentId || `field:${index}:${filename.toLowerCase()}`

      if (!attachmentMap.has(mapKey)) {
        attachmentMap.set(mapKey, {
          key: mapKey,
          attachmentId,
          filename,
          mimetype
        })
      }
    })

    return Array.from(attachmentMap.values())
  }, [password])

  const pushOperationNotice = useCallback((message, severity = 'success') => {
    const payload = { open: true, message: String(message || ''), severity }
    setShareNotice(payload)
    if (typeof onOperationNotice === 'function') {
      onOperationNotice(payload)
    }
  }, [onOperationNotice])

  const formatShareDate = (value) => {
    if (!value) return 'Never expires'
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) return 'Never expires'
    const day = String(parsed.getDate()).padStart(2, '0')
    const month = String(parsed.getMonth() + 1).padStart(2, '0')
    const year = String(parsed.getFullYear())
    const hours = String(parsed.getHours()).padStart(2, '0')
    const minutes = String(parsed.getMinutes()).padStart(2, '0')
    const seconds = String(parsed.getSeconds()).padStart(2, '0')
    return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`
  }

  const formatExactDateTime = (value) => {
    if (!value) return 'No expiry set'
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) return 'No expiry set'
    const day = String(parsed.getDate()).padStart(2, '0')
    const month = String(parsed.getMonth() + 1).padStart(2, '0')
    const year = String(parsed.getFullYear())
    const hours = String(parsed.getHours()).padStart(2, '0')
    const minutes = String(parsed.getMinutes()).padStart(2, '0')
    const seconds = String(parsed.getSeconds()).padStart(2, '0')
    return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`
  }

  const getInitials = (nameOrEmail) => {
    const value = String(nameOrEmail || '').trim()
    if (!value) return 'U'

    const words = value.split(/\s+/).filter(Boolean)
    if (words.length >= 2) {
      return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase()
    }

    return value.slice(0, 2).toUpperCase()
  }

  const getTagLabel = (tag) => {
    if (typeof tag === 'string') return tag
    if (tag && typeof tag === 'object') return tag.title || tag.name || tag._id || ''
    return ''
  }

  const formatTotpCodeForDisplay = (rawCode) => {
    const digits = String(rawCode || '').replace(/\D/g, '')
    if (!digits) return '------'
    const normalized = digits.slice(-6).padStart(6, '0')
    return `${normalized.slice(0, 3)} ${normalized.slice(3)}`
  }

  const getFolderLabel = (folderValue) => {
    if (!folderValue) return ''

    if (typeof folderValue === 'object') {
      return folderValue.title || folderValue.name || folderValue._id || ''
    }

    const matchedFolder = folders.find((f) => (f._id || f.id) === folderValue)
    return matchedFolder?.title || folderValue
  }

  const fetchTotp = useCallback(async () => {
    if (!decryptedTotpSecret) return
    try {
      const parsedTotp = parseTotpInput(decryptedTotpSecret)
      if (!parsedTotp) {
        setTotpCode('')
        setTotpError('Invalid TOTP value')
        return
      }

      if (parsedTotp.unsupported) {
        setTotpCode('')
        setTotpError('TOTP image/file was stored. Paste a base32 secret or otpauth URL to generate codes in vault.')
        return
      }

      const { otp, secondsRemaining } = await generateLocalTotpCode(parsedTotp)
      setTotpCode(otp)
      setTotpTimer(secondsRemaining)
      setTotpError('')
    } catch (err) {
      console.error("Failed to fetch TOTP", err)
      setTotpCode('')
      setTotpError('Unable to generate TOTP code from stored value')
    }
  }, [decryptedTotpSecret])

  // Decrypt password fields when drawer opens
  useEffect(() => {
    setShowPassword(false)
    setEditOpen(false)
    setShareOpen(false)
    setDeleteDialogOpen(false)
    setIsDeleting(false)
    setDecryptedPassword(typeof password?.password === 'string' ? password.password : '')
    setDecryptedTotpSecret(typeof password?.totpSecret === 'string' ? password.totpSecret : '')
    setTotpCode('')
    setTotpTimer(0)
    setTotpError('')
    setManageAccessOpen(false)
    setManageAccessEntries([])
    setManageAccessLoading(false)
    setManageAccessError('')
    setRevokeInProgressUserId('')
    setShareTeams([])
    
  }, [password, open])

  useEffect(() => {
    if (!shareOpen || isViewOnlyShared) return

    let cancelled = false
    const loadTeams = async () => {
      try {
        const response = await apiClient.get('/api/team/get')
        if (!cancelled && response?.data?.success) {
          setShareTeams(Array.isArray(response.data.data) ? response.data.data : [])
        }
      } catch {
        if (!cancelled) {
          setShareTeams([])
        }
      }
    }

    loadTeams()
    return () => { cancelled = true }
  }, [shareOpen, isViewOnlyShared, apiClient])

  useEffect(() => {
    if (!open) {
      lastLoggedPasswordIdRef.current = null
      return
    }

    if (disableViewAudit) return

    const passwordId = password?._id || password?.id
    if (!passwordId) return
    if (password?.isDeleted) return
    if (viewedPasswordsSession.has(String(passwordId))) return

    let cancelled = false

    const auditView = async () => {
      try {
        const apiUrl = import.meta.env.VITE_API_URL
        if (!apiUrl) return

        await csrfFetch(`${apiUrl}/api/password/view/${passwordId}`, {
          method: 'POST'
        }, apiUrl)

        if (!cancelled) {
          viewedPasswordsSession.add(String(passwordId))
          lastLoggedPasswordIdRef.current = passwordId
        }
      } catch {
        // View audit should never block drawer behavior.
      }
    }

    auditView()

    return () => {
      cancelled = true
    }
  }, [open, password, disableViewAudit])

  useEffect(() => {
    if (decryptedTotpSecret) {
      fetchTotp()
    }
  }, [decryptedTotpSecret, fetchTotp])

  useEffect(() => {
    let interval
    if (totpTimer > 0) {
      interval = setInterval(() => {
        setTotpTimer((prev) => prev - 1)
      }, 1000)
    } else if (totpTimer === 0 && totpCode) {
      fetchTotp()
    }
    return () => clearInterval(interval)
  }, [totpTimer, totpCode, fetchTotp])

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text)
    pushOperationNotice('Copied to clipboard!', 'success')
  }

  const handleEdit = () => {
    setEditOpen(true)
  }

  const handleDeleteClick = () => {
    setDeleteDialogOpen(true)
  }

  const handleOpenManageAccess = async () => {
    const passwordId = password?._id || password?.id
    if (!passwordId || typeof getPasswordAccessList !== 'function') {
      pushOperationNotice('Access management is unavailable right now.', 'error')
      return
    }

    setManageAccessOpen(true)
    setManageAccessLoading(true)
    setManageAccessError('')
    setManageAccessEntries([])

    const ownerUserId = String(accessOwnerUserId || '').trim()
    const result = await getPasswordAccessList(passwordId, ownerUserId ? { ownerUserId } : undefined)
    if (result?.success) {
      setManageAccessEntries(Array.isArray(result?.data?.recipients) ? result.data.recipients : [])
    } else {
      setManageAccessError(result?.message || 'Failed to load access list')
    }
    setManageAccessLoading(false)
  }

  const handleRevokeAccess = async (targetUserId) => {
    const passwordId = password?._id || password?.id
    if (!passwordId || !targetUserId || typeof revokePasswordAccess !== 'function') {
      return
    }

    setRevokeInProgressUserId(String(targetUserId))
    const ownerUserId = String(accessOwnerUserId || '').trim()
    const result = await revokePasswordAccess(passwordId, targetUserId, ownerUserId ? { ownerUserId } : undefined)
    if (result?.success) {
      setManageAccessEntries((prev) => prev.filter((entry) => String(entry.userId) !== String(targetUserId)))
      pushOperationNotice(result?.message || 'Access revoked successfully.', 'success')
    } else {
      pushOperationNotice(result?.message || 'Failed to revoke access.', 'error')
    }
    setRevokeInProgressUserId('')
  }

  const handleConfirmDelete = async () => {
    if (isDeleting) return
    const pwdId = password._id || password.id
    
    setDeleteDialogOpen(false)
    onClose()
    
    if (onDelete) {
      onDelete(pwdId).catch(console.error)
    }
  }

  const handleFileClick = async (attachmentId, filename, mimetype) => {
    try {
      const defaultUrl = `${import.meta.env.VITE_API_URL}/api/password/attachment/${password._id || password.id}/${attachmentId}?inline=true`
      const targetUrl = typeof buildAttachmentUrl === 'function'
        ? buildAttachmentUrl(password._id || password.id, attachmentId, true)
        : defaultUrl
      const response = await fetch(targetUrl, {
        credentials: 'include'
      })
      
      if (response.ok) {
        const blob = await response.blob()
        const responseMime = String(response.headers.get('content-type') || '').trim()
        const resolvedMime = String(mimetype || responseMime || blob.type || 'application/octet-stream').trim()
        const fileBlob = new Blob([blob], { type: resolvedMime })
        const url = window.URL.createObjectURL(fileBlob)
        
        setPreviewUrl(url)
        setPreviewName(filename)
        setPreviewType(resolvedMime)
        setPreviewFrameLoading(true)
        setPreviewOpen(true)
      } else {
        const errorText = await response.text()
        console.error('Failed to load file preview', response.status, errorText)
        alert(`Failed to load file preview (${response.status})`)
      }
    } catch (error) {
      console.error('Error loading file:', error)
    }
  }

  const handleClosePreview = () => {
    setPreviewOpen(false)
    if (previewUrl) {
      window.URL.revokeObjectURL(previewUrl)
      setPreviewUrl(null)
    }
    setPreviewName('')
    setPreviewType('')
    setPreviewFrameLoading(false)
  }

  const handleDownload = async (attachmentId, filename) => {
    try {
      const defaultUrl = `${import.meta.env.VITE_API_URL}/api/password/attachment/${password._id || password.id}/${attachmentId}`
      const targetUrl = typeof buildAttachmentUrl === 'function'
        ? buildAttachmentUrl(password._id || password.id, attachmentId, false)
        : defaultUrl
      const response = await fetch(targetUrl, {
        credentials: 'include'
      })
      
      if (response.ok) {
        const blob = await response.blob()
        const url = window.URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        window.URL.revokeObjectURL(url)
      } else {
        const errorText = await response.text()
        console.error('Failed to download file', response.status, errorText)
        alert(`Failed to download file (${response.status})`)
      }
    } catch (error) {
      console.error('Error downloading file:', error)
    }
  }

  if (!password) return null

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{ sx: { width: { xs: '100%', sm: 400 }, p: 3 } }}
    >
      <Box role="presentation">
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, flex: 1, mr: 1 }}>
            <Box component="span" sx={{ color: password.color || 'primary.main', display: 'flex', flexShrink: 0 }}>
              {getIcon(password.icon)}
            </Box>
            <Tooltip title={password.title}>
              <Typography variant="h5" sx={{ fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{password.title}</Typography>
            </Tooltip>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
            {!isViewOnlyShared ? (
              <Tooltip title="Manage Access">
                <span>
                  <IconButton color="primary" onClick={handleOpenManageAccess} disabled={password.isDeleted || !isOnline}>
                    <GroupIcon />
                  </IconButton>
                </span>
              </Tooltip>
            ) : null}
            <IconButton onClick={onClose}>
              <CloseIcon />
            </IconButton>
          </Box>
        </Box>

        {isViewOnlyShared ? (
          <Box
            sx={{
              width: '100%',
              mb: 2,
              p: 1.25,
              borderRadius: 2,
              border: '1px solid',
              borderColor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.75 : 0.45),
              bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.24 : 0.12),
              color: theme.palette.primary.main
            }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              Shared Access (Read-Only)
            </Typography>
            <Typography variant="caption" sx={{ display: 'block', opacity: 0.92 }}>
              {password?.myShare?.validityExpiresAt
                ? `Valid until ${formatExactDateTime(password.myShare.validityExpiresAt)}`
                : 'No expiry set'}
            </Typography>
          </Box>
        ) : null}

        <Stack direction="row" spacing={1} sx={{ mb: isViewOnlyShared ? 4 : 1 }}>
          {customActions ? customActions : (
            <>
              {isViewOnlyShared ? null : (
                <>
                  <Button variant="outlined" startIcon={<EditIcon />} onClick={handleEdit} fullWidth disabled={password.isDeleted || !isOnline}>
                    Edit
                  </Button>
                  <Button variant="outlined" color="success" startIcon={<ShareIcon />} onClick={() => setShareOpen(true)} fullWidth disabled={password.isDeleted || !isOnline}>
                    Share
                  </Button>
                  <Button variant="outlined" color="error" startIcon={<DeleteIcon />} onClick={handleDeleteClick} fullWidth disabled={password.isDeleted || !isOnline}>
                    Delete
                  </Button>
                </>
              )}
            </>
          )}
        </Stack>

        {isLoading ? (
          <Box sx={{ py: 6, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress size={28} />
            <Typography variant="body2" color="text.secondary">{loadingText}</Typography>
          </Box>
        ) : (
        <Stack spacing={3}>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">Username</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, justifyContent: 'space-between' }}>
              <Tooltip title={password.username}>
                <Typography variant="body1" sx={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>{password.username}</Typography>
              </Tooltip>
              <IconButton size="small" onClick={() => handleCopy(password.username)}>
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">Password</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flex: 1, minWidth: 0 }}>
                <Tooltip title={showPassword ? decryptedPassword : ''}>
                  <Typography variant="body1" sx={{ fontFamily: 'monospace', p: 0.5, borderRadius: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                    {showPassword ? decryptedPassword : '••••••••••••'}
                  </Typography>
                </Tooltip>
                <IconButton size="small" onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                </IconButton>
              </Box>
              <IconButton size="small" onClick={() => handleCopy(decryptedPassword)}>
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>
          {password.totpSecret && (
            <Box>
              <Typography variant="subtitle2" color="text.secondary">One-Time Password (TOTP)</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 1 }}>
                {totpCode ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flex: 1 }}>
                    <Typography variant="h5" sx={{ fontFamily: 'monospace', fontWeight: 'bold', letterSpacing: 2, color: 'primary.main' }}>
                      {formatTotpCodeForDisplay(totpCode)}
                    </Typography>
                    <CircularProgress variant="determinate" value={(totpTimer / 30) * 100} size={24} thickness={5} />
                    <IconButton size="small" onClick={() => handleCopy(totpCode)}>
                      <ContentCopyIcon fontSize="small" />
                    </IconButton>
                  </Box>
                ) : (
                  <Button variant="outlined" size="small" onClick={fetchTotp} startIcon={<RefreshIcon />}>
                    Generate Code
                  </Button>
                )}
              </Box>
              {totpError && (
                <Typography variant="caption" color="error" sx={{ display: 'block', mt: 1 }}>
                  {totpError}
                </Typography>
              )}
            </Box>
          )}
          <Box>
            <Typography variant="subtitle2" color="text.secondary">URL</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, justifyContent: 'space-between' }}>
              <Tooltip title={password.url}>
                <Typography variant="body1" component="a" href={password.url} target="_blank" rel="noopener noreferrer" sx={{ color: 'primary.main', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0, display: 'block' }}>
                  {password.url}
                </Typography>
              </Tooltip>
              <IconButton size="small" onClick={() => handleCopy(password.url)}>
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">Expires</Typography>
            <Typography variant="body1">{formatDate(password.expires)}</Typography>
          </Box>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">Folder</Typography>
            <Typography variant="body1">{getFolderLabel(password.folder)}</Typography>
          </Box>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">Tags</Typography>
            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5 }}>
              {password.tags && password.tags
                .map(getTagLabel)
                .filter(Boolean)
                .map((tagLabel, index) => (
                  <Chip key={`${tagLabel}-${index}`} label={tagLabel} size="small" />
                ))}
            </Box>
          </Box>
          {password.customFields && password.customFields.length > 0 && (
            <Box>
              <Stack spacing={2}>
                {password.customFields.map((field, index) => {
                  if (field.type === 'file') return null;
                  return (
                    <Box key={index}>
                      <Typography variant="subtitle2" color="text.secondary">{field.label}</Typography>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Tooltip title={field.value}>
                          <Typography variant="body1" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>{field.value}</Typography>
                        </Tooltip>
                        <IconButton size="small" onClick={() => handleCopy(field.value)}>
                          <ContentCopyIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </Box>
                  );
                })}
              </Stack>
            </Box>
          )}
          {drawerAttachments.length > 0 && (
            <Box>
              <Typography variant="subtitle2" color="text.secondary">Attachments</Typography>
              <Stack spacing={1} sx={{ mt: 0.5 }}>
                {drawerAttachments.map((attachment) => {
                  const attachmentId = attachment.attachmentId || null
                  const displayValue = attachment.filename || 'Attachment'
                  const mimetype = attachment.mimetype

                  return (
                    <Box key={attachment.key} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                      <Button 
                        startIcon={<AttachFileIcon />} 
                        size="small" 
                        onClick={() => attachmentId && handleFileClick(attachmentId, displayValue, mimetype)}
                        sx={{ textTransform: 'none', justifyContent: 'flex-start', p: 0, color: 'text.primary', minWidth: 0, flex: 1, cursor: attachmentId ? 'pointer' : 'default', '&:hover': attachmentId ? { textDecoration: 'underline' } : {} }}
                      >
                        <Tooltip title={displayValue}>
                          <Typography variant="body2" noWrap component="span" sx={{ width: '100%', textAlign: 'left' }}>
                            {displayValue}
                          </Typography>
                        </Tooltip>
                      </Button>
                      <IconButton size="small" onClick={() => attachmentId && handleDownload(attachmentId, displayValue)}>
                        <DownloadIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  )
                })}
              </Stack>
            </Box>
          )}
          <Box>
            <Typography variant="subtitle2" color="text.secondary">Remarks</Typography>
            <Typography variant="body2" sx={{ fontStyle: 'italic' }}>{password.remarks || 'No remarks'}</Typography>
          </Box>
        </Stack>
        )}
      </Box>
      <PasswordForm 
        open={editOpen} 
        handleClose={() => setEditOpen(false)} 
        initialData={password} 
        onSuccess={(data) => {
          if (onUpdate) onUpdate(data);
          pushOperationNotice('Password updated successfully', 'success');
        }}
        onSave={onSave}
        onSaveStrategy={onSaveStrategy}
        folders={Array.isArray(editFolders) ? editFolders : undefined}
        tags={Array.isArray(editTags) ? editTags : undefined}
        createFolderPath={editCreateFolderPath || '/api/folder/create'}
        uploadAttachmentBase64PathBuilder={
          typeof editUploadAttachmentBase64PathBuilder === 'function'
            ? editUploadAttachmentBase64PathBuilder
            : ((id) => `/api/password/upload-base64/${id}`)
        }
        deleteAttachmentPathBuilder={
          typeof editDeleteAttachmentPathBuilder === 'function'
            ? editDeleteAttachmentPathBuilder
            : ((id, attachmentId) => `/api/password/attachment/${id}/${attachmentId}`)
        }
        updatePasswordPathBuilder={
          typeof editUpdatePasswordPathBuilder === 'function'
            ? editUpdatePasswordPathBuilder
            : ((id) => `/api/password/update/${id}`)
        }
      />
      <ShareForm 
        open={shareOpen} 
        handleClose={() => setShareOpen(false)} 
        passwordTitle={password?.title}
        teams={shareTeams}
        onSubmit={async (payload) => {
          if (!onShare) {
            const fallback = { success: false, message: 'Share action is not available.' }
            pushOperationNotice(fallback.message, 'error')
            return fallback
          }

          const result = await onShare(password._id || password.id, payload, password)
          pushOperationNotice(
            result?.message || (result?.success ? 'Password shared successfully.' : 'Failed to share password.'),
            result?.success ? 'success' : 'error'
          )

          if (result?.success) {
            setShareOpen(false)
          }

          return result
        }}
      />
      <Dialog
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        PaperProps={{ sx: { width: '100%', maxWidth: 400, overflow: 'hidden' } }}
      >
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: 'error.main', color: 'white' }}>
          Delete Password
          <DeleteIcon sx={{ color: 'white' }} />
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <DialogContentText sx={{ color: 'text.primary', fontWeight: 500 }}>
            Are you sure you want to move this password to trash?
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 3 }}>
          <Button onClick={() => setDeleteDialogOpen(false)} color="inherit" disabled={isDeleting}>Cancel</Button>
          <Button onClick={handleConfirmDelete} color="error" variant="contained" autoFocus disabled={isDeleting || !isOnline}>
            {isDeleting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={manageAccessOpen}
        onClose={() => {
          setManageAccessOpen(false)
          setManageAccessEntries([])
          setManageAccessError('')
          setRevokeInProgressUserId('')
        }}
        PaperProps={{ sx: { width: '100%', maxWidth: 560 } }}
      >
        <DialogTitle
          sx={{
            pb: 1.25,
            bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.24 : 0.1),
            borderBottom: '1px solid',
            borderBottomColor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.35 : 0.2)
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: alpha(theme.palette.primary.main, 0.14),
                  color: 'primary.main'
                }}
              >
                <GroupIcon fontSize="small" />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                  Manage Access
                </Typography>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {password?.title || 'Password'}
                </Typography>
              </Box>
            </Box>
            <Chip
              size="small"
              label={`${manageAccessEntries.length} people`}
              color="primary"
              variant="outlined"
            />
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          {manageAccessLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
              <CircularProgress size={24} />
            </Box>
          ) : manageAccessError ? (
            <Alert severity="error">{manageAccessError}</Alert>
          ) : manageAccessEntries.length === 0 ? (
            <Alert severity="info">No active shared access found for this password.</Alert>
          ) : (
            <Stack spacing={1.25}>
              {manageAccessEntries.map((entry) => (
                <Box
                  key={entry.userId}
                  sx={{
                    border: '1px solid',
                    borderColor: alpha(theme.palette.primary.main, 0.2),
                    borderRadius: 2,
                    px: 1.5,
                    py: 1.1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1.25,
                    bgcolor: alpha(theme.palette.background.paper, 0.75),
                    transition: 'border-color 0.2s, box-shadow 0.2s',
                    '&:hover': {
                      borderColor: alpha(theme.palette.primary.main, 0.35),
                      boxShadow: `0 0 0 1px ${alpha(theme.palette.primary.main, 0.12)}`
                    }
                  }}
                >
                  <Box sx={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 1.2, flex: 1 }}>
                    <Box
                      sx={{
                        width: 32,
                        height: 32,
                        borderRadius: '50%',
                        flexShrink: 0,
                        display: 'grid',
                        placeItems: 'center',
                        fontSize: 12,
                        fontWeight: 700,
                        color: 'primary.main',
                        bgcolor: alpha(theme.palette.primary.main, 0.14)
                      }}
                    >
                      {getInitials(entry.name || entry.email)}
                    </Box>

                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body1" sx={{ fontWeight: 600 }}>
                        {entry.name || entry.email}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {entry.email}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Expires: {formatShareDate(entry.validityExpiresAt)}
                      </Typography>
                      {entry.sourceTeamName ? (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                          Shared via team: {entry.sourceTeamName}
                        </Typography>
                      ) : null}
                    </Box>
                  </Box>

                  <Button
                    color="error"
                    variant="outlined"
                    size="small"
                    sx={{ borderRadius: 999, minWidth: 88, textTransform: 'none', fontWeight: 600 }}
                    disabled={revokeInProgressUserId === String(entry.userId) || !isOnline}
                    onClick={() => handleRevokeAccess(entry.userId)}
                  >
                    {revokeInProgressUserId === String(entry.userId) ? 'Revoking...' : 'Revoke'}
                  </Button>
                </Box>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setManageAccessOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
      <Dialog
        fullScreen
        open={previewOpen}
        onClose={handleClosePreview}
        PaperProps={{
          sx: {
            bgcolor: 'background.default',
            backgroundImage: 'none'
          }
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <AppBar color="primary" sx={{ 
            position: 'relative', 
            borderBottom: 1, 
            borderColor: 'divider' 
          }} elevation={0}>
            <Toolbar>
              <IconButton
                edge="start"
                color="inherit"
                onClick={handleClosePreview}
                aria-label="close"
              >
                <CloseIcon />
              </IconButton>
              <Typography sx={{ ml: 2, flex: 1 }} variant="h6" component="div" noWrap>
                {previewName}
              </Typography>
              <Button 
                color="inherit" 
                onClick={() => {
                  const link = document.createElement('a')
                  link.href = previewUrl
                  link.download = previewName
                  link.click()
                }}
                startIcon={<DownloadIcon />}
                sx={{ textTransform: 'none' }}
              >
                Download
              </Button>
            </Toolbar>
          </AppBar>
          <Box sx={{ flexGrow: 1, display: 'flex', justifyContent: 'center', alignItems: 'center', bgcolor: 'background.default', overflow: 'hidden', position: 'relative' }}>
             {previewType.startsWith('image/') ? (
               <img src={previewUrl} alt={previewName} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
             ) : previewType.startsWith('video/') ? (
               <video controls src={previewUrl} style={{ maxWidth: '100%', maxHeight: '100%' }} />
             ) : previewType.startsWith('audio/') ? (
               <audio controls src={previewUrl} />
             ) : previewType === 'application/pdf' || previewType === 'text/plain' ? (
               <Box sx={{ width: '100%', height: '100%', position: 'relative' }}>
                 {previewFrameLoading ? (
                   <Box
                     sx={{
                       position: 'absolute',
                       inset: 0,
                       display: 'flex',
                       alignItems: 'center',
                       justifyContent: 'center',
                       bgcolor: 'background.default',
                       zIndex: 1,
                       gap: 1.25,
                       flexDirection: 'column'
                     }}
                   >
                     <CircularProgress size={26} />
                     <Typography variant="body2" color="text.secondary">Loading preview...</Typography>
                   </Box>
                 ) : null}
                 <iframe
                   src={previewUrl}
                   title={previewName}
                   sandbox=""
                   onLoad={() => setPreviewFrameLoading(false)}
                   style={{ width: '100%', height: '100%', border: 'none', backgroundColor: '#fff' }}
                 />
               </Box>
             ) : (
               <Box sx={{ textAlign: 'center', color: 'text.primary' }}>
                 <Typography variant="h6" sx={{ mb: 2 }}>No preview available for this attachment.</Typography>
                 <Typography variant="body2" sx={{ mb: 3, color: 'text.secondary' }}>
                   Download this file to open it in a compatible app.
                 </Typography>
                 <Button 
                   variant="contained" 
                   onClick={() => {
                     const link = document.createElement('a')
                     link.href = previewUrl
                     link.download = previewName
                     link.click()
                   }}
                   startIcon={<DownloadIcon />}
                   sx={{ textTransform: 'none' }}
                 >
                   Download
                 </Button>
               </Box>
             )}
          </Box>
        </Box>
      </Dialog>
      <Snackbar
        open={shareNotice.open}
        autoHideDuration={3200}
        onClose={() => setShareNotice((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          severity={shareNotice.severity}
          variant="filled"
          onClose={() => setShareNotice((prev) => ({ ...prev, open: false }))}
          sx={{ width: '100%' }}
        >
          {shareNotice.message}
        </Alert>
      </Snackbar>
    </Drawer>
  )
}

export default PasswordDetailsDrawer