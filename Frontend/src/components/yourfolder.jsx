import React, { useState, useEffect, useCallback, useMemo, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext';
import { useTheme, alpha } from '@mui/material/styles'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import IconButton from '@mui/material/IconButton'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Stack from '@mui/material/Stack'
import Breadcrumbs from '@mui/material/Breadcrumbs'
import Link from '@mui/material/Link'
import AddIcon from '@mui/icons-material/Add'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import FileUploadIcon from '@mui/icons-material/FileUpload'
import NavigateNextIcon from '@mui/icons-material/NavigateNext'
import HomeIcon from '@mui/icons-material/Home'
import DeleteIcon from '@mui/icons-material/Delete'
import CircularProgress from '@mui/material/CircularProgress'
import Snackbar from '@mui/material/Snackbar'
import Alert from '@mui/material/Alert'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogActions from '@mui/material/DialogActions'
import FormControlLabel from '@mui/material/FormControlLabel'
import Checkbox from '@mui/material/Checkbox'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import ListItemText from '@mui/material/ListItemText'
import Divider from '@mui/material/Divider'
import Skeleton from '@mui/material/Skeleton'
import GroupIcon from '@mui/icons-material/Group'
import PasswordForm from './passwordform'
import FolderForm from './folderform'
import ShareForm from './shareform'
import PasswordDetailsDrawer from './passworddetailsdrawer'
import PasswordList from './passwordlist'
import FolderList from './folderlist'
import CsvImportDialog from './CsvImportDialog'
import { useFolders } from '../context/FolderContext'
import { usePasswords } from '../context/usePasswords'
import { useTags } from '../context/TagContext'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import { useNetworkStatus } from '../hooks/useNetworkStatus'
import { parsePasswordCsvTable, mapPasswordCsvRows } from '../utils/csvImport'
import { csrfFetch } from '../utils/csrf'
import { importPublicKeyBase64, wrapDataKeyAsymmetric, generateDataKey } from '../utils/cryptoUtils'
const folderSvg = '/folder.svg'
const findSvg = '/find.svg'
import CachedSvg from './CachedSvg'

const getAdaptiveShareConcurrency = () => {
  const cores = Number(globalThis?.navigator?.hardwareConcurrency || 4)
  const baseline = Math.floor(cores / 2)
  return Math.max(2, Math.min(6, Number.isFinite(baseline) ? baseline : 2))
}

const getBreadcrumbs = (folder, allFolders) => {
  const crumbs = []
  let current = folder
  const visited = new Set()
  while (current) {
    const currentId = String(current.id || current._id || '')
    if (currentId && visited.has(currentId)) break
    if (currentId) visited.add(currentId)

    crumbs.unshift(current)
    current = current.parentId ? (allFolders || []).find(f => f.id === current.parentId) : null
  }
  return crumbs
}

const getPasswordFolderId = (password) => {
  if (!password) return null
  if (password.folder && typeof password.folder === 'object') {
    return String(password.folder._id || password.folder.id || '') || null
  }
  if (!password.folder) return null
  return String(password.folder)
}

const getFolderId = (folder) => {
  if (!folder) return null
  if (typeof folder === 'string' || typeof folder === 'number') return String(folder)
  return String(folder._id || folder.id || '') || null
}

const getParentId = (folder) => {
  if (!folder || folder.parentId == null) return null
  if (typeof folder.parentId === 'object') {
    return String(folder.parentId._id || folder.parentId.id || '') || null
  }
  return String(folder.parentId)
}

const getMyActiveFolderShare = (folderDoc, currentUserId) => {
  if (!folderDoc || !Array.isArray(folderDoc.shares)) return null
  const now = Date.now()
  return folderDoc.shares.find((share) => {
    if (String(share?.userId || '') !== String(currentUserId || '')) return false
    if (share?.revokedAt) return false
    if (share?.validityExpiresAt) {
      const expiresAt = new Date(share.validityExpiresAt).getTime()
      if (Number.isFinite(expiresAt) && expiresAt <= now) return false
    }
    return true
  }) || null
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

const FolderDetail = ({ folder, folders = [], passwords = [], onNavigate, onBack, onAddSub, onAddPwd, onImport, onEdit, onDelete, onPwdClick, onShareFolderRow, onManageAccess, isReadOnly = false, rootLabel = 'Your Folders', currentUserId = '', embedded = false, shareExpiryAt = null, isOffline = false }) => {
  const subFolders = folders.filter(f => f.parentId === folder.id)
  const folderPwds = passwords.filter(p => getPasswordFolderId(p) === folder.id)
  const headerRef = useRef(null)
  const [headerOffset, setHeaderOffset] = useState(0)

  useLayoutEffect(() => {
    if (embedded) return undefined

    const updateOffset = () => {
      const height = headerRef.current ? headerRef.current.getBoundingClientRect().height : 0
      setHeaderOffset(Math.ceil(height))
    }

    updateOffset()
    window.addEventListener('resize', updateOffset)
    return () => window.removeEventListener('resize', updateOffset)
  }, [embedded, isReadOnly])

  return (
    <Box sx={{ width: '100%' }}>
      <Box
        ref={headerRef}
        sx={{ 
        display: 'flex', 
        flexDirection: { xs: 'column', sm: 'row' }, 
        justifyContent: 'space-between', 
        gap: 2,
        position: embedded ? 'static' : 'fixed',
        top: embedded ? 'auto' : { xs: 56, sm: 64 },
        left: 0,
        right: 0,
        px: { xs: 2, sm: 3 },
        boxSizing: 'border-box',
        width: '100%',
        zIndex: (theme) => theme.zIndex.appBar - 1,
        bgcolor: 'background.default',
        py: { xs: 2, sm: 2 },
        mb: 1
      }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <IconButton onClick={onBack}><ArrowBackIcon /></IconButton>
          <Breadcrumbs separator={<NavigateNextIcon fontSize="small" />}>
            <Link component="button" variant="h6" underline="hover" color="text.secondary" onClick={() => onNavigate(null)} sx={{ display: 'flex', alignItems: 'center' }}>
              <HomeIcon sx={{ mr: 0.5 }} fontSize="inherit" /> {rootLabel}
            </Link>
            {getBreadcrumbs(folder, folders).map((crumb, i, arr) => (
              <Link key={crumb.id} component="button" variant="h6" underline="hover" 
                color={i === arr.length - 1 ? 'text.primary' : 'text.secondary'}
                fontWeight={i === arr.length - 1 ? 'bold' : 'normal'}
                onClick={() => i < arr.length - 1 && onNavigate(crumb)}
              >
                {crumb.title}
              </Link>
            ))}
          </Breadcrumbs>
        </Box>
        {!isReadOnly ? (
          <Box sx={{ display: 'flex', gap: 1, width: { xs: '100%', sm: 'auto' }, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Button variant="contained" startIcon={<AddIcon />} onClick={onAddSub} disabled={isOffline} sx={{ width: { xs: '100%', sm: 'auto' }, textTransform: 'none', borderRadius: 2 }}>Add Subfolder</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={onAddPwd} disabled={isOffline} sx={{ width: { xs: '100%', sm: 'auto' }, textTransform: 'none', borderRadius: 2 }}>Add Password</Button>
            <Button component="label" variant="outlined" startIcon={<FileUploadIcon />} disabled={isOffline} sx={{ bgcolor: 'background.paper', width: { xs: '100%', sm: 'auto' }, textTransform: 'none', borderRadius: 2 }}>
              Import CSV <input type="file" hidden accept=".csv" onChange={onImport} disabled={isOffline} />
            </Button>
          </Box>
        ) : null}
      </Box>

      {isReadOnly ? (
        <Box sx={{ mt: 1, px: { xs: 2, sm: 0 } }}>
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Read-only shared folder access. Valid until: {formatExactDateTime(shareExpiryAt)}
          </Alert>
        </Box>
      ) : null}

      <Box sx={{ mt: embedded ? 2 : `${headerOffset + 16}px` }}>
        {subFolders.length === 0 && folderPwds.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <CachedSvg src={findSvg} sx={{ width: 150, height: 150, mb: 2 }} alt="No items found" />
            <Typography color="text.secondary">No items found</Typography>
          </Box>
        ) : (
          <>
            {subFolders.length > 0 && (
              <Card sx={{ mb: 3, borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
                <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                    <FolderList
                    folders={subFolders}
                    onFolderClick={onNavigate}
                    onEdit={isReadOnly ? undefined : onEdit}
                    onDelete={isReadOnly ? undefined : onDelete}
                    onShare={isReadOnly ? undefined : onShareFolderRow}
                    onManageAccess={isReadOnly ? undefined : onManageAccess}
                      isOffline={isOffline}
                    canManageFolder={(folderItem) => String(folderItem?.ownerUserId || '') === String(currentUserId || '')}
                  />
                </CardContent>
              </Card>
            )}
            {folderPwds.length > 0 && (
              <Card sx={{ borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
                <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                  <PasswordList passwords={folderPwds} onPasswordClick={onPwdClick} />
                </CardContent>
              </Card>
            )}
          </>
        )}
      </Box>
    </Box>
  )
}

const YourFolder = ({ folders: propFolders, loading: propLoading, fetchFolders: propFetchFolders, viewMode = 'owned', embedded = false, hideTopHeader = false }) => {
  const location = useLocation()
  const { isLoaded, isSignedIn, userId, user, apiClient } = useAuth()
  const isOnline = useNetworkStatus()
  const [folders, setFolders] = useState([])
  const [passwords, setPasswords] = useState([])
  const [selectedFolder, setSelectedFolder] = useState(() => {
    return null
  })
  const [selectedPassword, setSelectedPassword] = useState(null)
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [folderModalOpen, setFolderModalOpen] = useState(false)
  const [editingFolder, setEditingFolder] = useState(null)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [folderToDelete, setFolderToDelete] = useState(null)
  const [deleteContents, setDeleteContents] = useState(false)
  
  const {
    folders: contextFolders,
    fetchFolders: contextFetchFolders,
    loading: contextLoading,
    hasFetched: foldersFetched
  } = useFolders() || {}
  const passwordContext = usePasswords()
  const {
    passwords: contextPasswords,
    fetchPasswords,
    createPassword,
    sharePasswordEntry,
    loading: passwordsLoading
  } = passwordContext || {}
  
  const { tags = [], fetchTags: contextFetchTags } = useTags() || {}
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [csvDialogOpen, setCsvDialogOpen] = useState(false)
  const [csvHeaders, setCsvHeaders] = useState([])
  const [csvRows, setCsvRows] = useState([])
  const [csvMapping, setCsvMapping] = useState({})
  const [csvImporting, setCsvImporting] = useState(false)
  const [trashTitles, setTrashTitles] = useState([])
  const [importNotice, setImportNotice] = useState({ open: false, message: '', severity: 'success' })
  const [shareFolderOpen, setShareFolderOpen] = useState(false)
  const [shareTargetFolder, setShareTargetFolder] = useState(null)
  const [folderAccessOpen, setFolderAccessOpen] = useState(false)
  const [folderAccessLoading, setFolderAccessLoading] = useState(false)
  const [folderAccessError, setFolderAccessError] = useState('')
  const [folderAccessTarget, setFolderAccessTarget] = useState(null)
  const [folderAccessRecipients, setFolderAccessRecipients] = useState([])
  const [revokingFolderAccessUserId, setRevokingFolderAccessUserId] = useState('')
  const [teams, setTeams] = useState([])
  const [currentFolderPage, setCurrentFolderPage] = useState(1)
  const hasFolderPageChangedRef = React.useRef(false)
  const handledLocationFolderRef = useRef(null)
  const FOLDER_PAGE_SIZE = 20
  const { lastMessage } = useKeeWebWebSocket()
  const theme = useTheme()

  const getInitials = (nameOrEmail) => {
    const value = String(nameOrEmail || '').trim()
    if (!value) return 'U'

    const words = value.split(/\s+/).filter(Boolean)
    if (words.length >= 2) {
      return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase()
    }

    return value.slice(0, 2).toUpperCase()
  }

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

  const showImportNotice = (message, severity = 'info') => {
    setImportNotice({ open: true, message, severity })
  }

  const effectiveFolders = propFolders || contextFolders
  const fetchFolders = propFetchFolders || contextFetchFolders
  const isLoading = propLoading || contextLoading
  const isSharedView = viewMode === 'shared'
  const rootLabel = isSharedView ? 'Shared Folders' : 'Your Folders'
  const locationFolderId = location.state?.folderId || null
  const hasInitialFolderFetchCompleted = typeof foldersFetched === 'boolean' ? foldersFetched : true
  const scopedEffectiveFolderCount = useMemo(() => {
    if (!Array.isArray(effectiveFolders)) return 0
    return effectiveFolders.filter((folderItem) => {
      const isOwner = String(folderItem?.userId || '') === String(userId || '')
      return isSharedView ? !isOwner : isOwner
    }).length
  }, [effectiveFolders, userId, isSharedView])

  const hasHydratedOnceRef = React.useRef(false)
  if (folders.length > 0 || (hasInitialFolderFetchCompleted && !isLoading && scopedEffectiveFolderCount === 0)) {
    hasHydratedOnceRef.current = true
  }
  const isHydratingFolderList = hasInitialFolderFetchCompleted && !isLoading && scopedEffectiveFolderCount > 0 && !hasHydratedOnceRef.current
  const hasRenderableData = folders.length > 0 || passwords.length > 0
  const shouldShowLoadingState =
    !hasInitialFolderFetchCompleted ||
    isHydratingFolderList ||
    ((isLoading || (Boolean(passwordContext) && Boolean(passwordsLoading))) && !hasRenderableData)
  const ownedPasswordsForFolderForm = useMemo(() => {
    return (passwords || []).filter((password) => {
      const ownerId = String(password?.userId || '').trim()
      if (!ownerId) return true
      return ownerId === String(userId || '')
    })
  }, [passwords, userId])
  const isSharedOnlyUser = user?.accessPolicy?.isSharedOnlyRecipient === true || (
    Array.isArray(contextPasswords)
      ? contextPasswords.length > 0 && contextPasswords.every((p) => String(p?.userId || '') !== String(userId || ''))
      : false
  )
  const isSelectedFolderReadOnly = Boolean(selectedFolder && String(selectedFolder.ownerUserId || '') !== String(userId || ''))

  const fetchData = useCallback(async () => {
    if (!isLoaded || !isSignedIn || !userId) return
    try {
      const apiUrl = import.meta.env.VITE_API_URL
      if (!apiUrl) return
      
      const promises = []
      if (fetchFolders) promises.push(fetchFolders({ force: true }))
      if (fetchPasswords) promises.push(fetchPasswords({ force: true }))
      if (contextFetchTags) promises.push(contextFetchTags({ force: true }))
      
      await Promise.all(promises)
    } catch (error) {
      console.error('Error fetching data:', error)
    }
  }, [isLoaded, isSignedIn, userId, fetchFolders, fetchPasswords])

  const loadTeams = useCallback(async () => {
    try {
      const response = await apiClient.get('/api/team/get')
      const data = response?.data || {}
      if (data?.success && Array.isArray(data?.data)) {
        setTeams(data.data)
      } else {
        setTeams([])
      }
    } catch {
      setTeams([])
    }
  }, [apiClient])

  useEffect(() => {
    if (!isSharedView) return

    const interval = setInterval(() => {
      fetchData()
    }, 30000)

    return () => clearInterval(interval)
  }, [isSharedView, fetchData])

  useEffect(() => {
    if (Array.isArray(effectiveFolders)) {
      const scopedFolders = effectiveFolders.filter((f) => {
        const isOwner = String(f?.userId || '') === String(userId || '')
        return isSharedView ? !isOwner : isOwner
      })

      const loadedFolders = scopedFolders.map(f => {
        const myActiveShare = getMyActiveFolderShare(f, userId)
        return ({
        id: getFolderId(f),
        ownerUserId: String(f?.userId || ''),
        title: f.title,
        count: 0,
        passwordCount: 0,
        subfolderCount: 0,
        shareExpiryAt: myActiveShare?.validityExpiresAt || null,
        parentId: getParentId(f),
        createdAt: f.createdAt,
        updatedAt: f.updatedAt
      })
      })

      loadedFolders.forEach(f => {
        f.subfolderCount = scopedFolders.filter(sub => getParentId(sub) === f.id).length
      })

      if (contextPasswords) {
        const scopedPasswords = contextPasswords.filter((p) => {
          const isOwner = String(p?.userId || '') === String(userId || '')
          return isSharedView ? !isOwner : isOwner
        })
        loadedFolders.forEach(f => {
          const pwdCount = scopedPasswords.filter(p => getPasswordFolderId(p) === f.id).length
          f.count = pwdCount
          f.passwordCount = pwdCount
        })
        setPasswords(scopedPasswords)
      }
      
      loadedFolders.sort((a, b) => {
        const dateA = new Date(a.updatedAt || a.createdAt || 0)
        const dateB = new Date(b.updatedAt || b.createdAt || 0)
        return dateB - dateA
      })
      
      setFolders(loadedFolders)
    }
    }, [effectiveFolders, contextPasswords, userId, isSharedView])

  useEffect(() => {
    if (!locationFolderId || !Array.isArray(folders) || folders.length === 0) return

    const locationKey = String(locationFolderId || '').trim().toLowerCase()
    if (!locationKey) return

    if (String(handledLocationFolderRef.current || '') === locationKey) return

    const matchedFolder = folders.find((folder) => {
      const idKey = String(folder?.id || '').trim().toLowerCase()
      const titleKey = String(folder?.title || '').trim().toLowerCase()
      return idKey === locationKey || titleKey === locationKey
    })

    if (matchedFolder && String(selectedFolder?.id || '') !== String(matchedFolder.id || '')) {
      handledLocationFolderRef.current = locationKey
      setSelectedFolder(matchedFolder)
    }
  }, [locationFolderId, folders, selectedFolder])

  useEffect(() => {
    setCurrentFolderPage(1)
  }, [isSharedView])





  useEffect(() => {
    if (shareFolderOpen) {
      loadTeams()
    }
  }, [shareFolderOpen, loadTeams])

  useEffect(() => {
    if (selectedFolder) {
      const updated = folders.find(f => f.id === selectedFolder.id)
      if (updated && updated !== selectedFolder) setSelectedFolder(updated)
    }
  }, [folders, selectedFolder])

  useEffect(() => {
    if (selectedPassword) {
      const updated = passwords.find(p => (p._id || p.id) === (selectedPassword._id || selectedPassword.id))
      if (updated) {
        if (updated !== selectedPassword) setSelectedPassword(updated)
      } else {
        setSelectedPassword(null)
      }
    }
  }, [passwords, selectedPassword])

  const handleDelete = (id) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to delete folders.', 'error')
      return
    }
    const folder = folders.find(f => f.id === id)
    if (folder && String(folder.ownerUserId || '') !== String(userId || '')) {
      showImportNotice('Shared folders are read-only. Delete is not allowed.', 'error')
      return
    }
    setFolderToDelete(folder || { id })
    setDeleteContents(false)
    setDeleteDialogOpen(true)
  }

  const confirmDelete = async () => {
    if (!folderToDelete?.id) return
    
    const folderId = folderToDelete.id
    const delContents = deleteContents
    
    setDeleteDialogOpen(false)
    setFolderToDelete(null)
    setDeleteContents(false)

    try {
      const apiUrl = import.meta.env.VITE_API_URL
      await csrfFetch(`${apiUrl}/api/folder/delete/${folderId}?deleteContents=${delContents}`, {
        method: 'DELETE',
        headers: {
          'Accept': 'application/json'
        }
      }, apiUrl)
      if (fetchFolders) fetchFolders({ silent: true })
      showImportNotice('Folder deleted successfully', 'success')
    } catch (error) {
      console.error('Error deleting folder:', error)
      showImportNotice('Failed to delete folder', 'error')
    }
  }

  const handleEdit = (id) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to edit folders.', 'error')
      return
    }
    const folder = folders.find((f) => f.id === id)
    if (folder && String(folder.ownerUserId || '') !== String(userId || '')) {
      showImportNotice('Shared folders are read-only. Edit is not allowed.', 'error')
      return
    }
    if (folder) {
      const associatedPwdIds = passwords.filter((p) => (p.folder?.id || p.folder) === folder.id).map((p) => p.id)
      setEditingFolder({ ...folder, associatedPwdIds })
      setFolderModalOpen(true)
    }
  }

  const handleDeletePassword = async (id) => {
    const apiUrl = import.meta.env.VITE_API_URL
    setPasswords((prev) => prev.filter((item) => (item._id || item.id) !== id))
    if ((selectedPassword?._id || selectedPassword?.id) === id) setSelectedPassword(null)

    try {
      await csrfFetch(`${apiUrl}/api/password/delete/${id}`, {
        method: 'DELETE',
        headers: { 
          'Accept': 'application/json'
        }
      }, apiUrl)
      if (fetchPasswords) fetchPasswords({ force: true })
      showImportNotice('Password deleted successfully', 'success')
    } catch (error) {
      console.error(error)
      showImportNotice('Failed to delete password', 'error')
    }
  }

  const handlePasswordUpdate = (updatedPassword) => {
    if (updatedPassword && typeof updatedPassword === 'object') {
      setPasswords(prev => {
        const exists = prev.find(p => (p._id || p.id) === (updatedPassword._id || updatedPassword.id))
        if (exists) {
          return prev.map(p => (p._id || p.id) === (updatedPassword._id || updatedPassword.id) ? updatedPassword : p)
        }
        return [updatedPassword, ...prev]
      })
      if (selectedPassword) {
        setSelectedPassword(updatedPassword)
      }
    }
  }

  const handleShare = async (id, payload) => {
    if (typeof sharePasswordEntry !== 'function') {
      return { success: false, message: 'Share service unavailable.' }
    }
    return sharePasswordEntry(id, payload)
  }

  const handleShareFolder = async (payload) => {
    const targetFolder = shareTargetFolder || selectedFolder
    if (!targetFolder?.id) {
      return { success: false, message: 'No folder selected.' }
    }

    const subtreeFolderIds = new Set()
    const queue = [String(targetFolder.id)]
    while (queue.length > 0) {
      const currentFolderId = queue.shift()
      if (!currentFolderId || subtreeFolderIds.has(currentFolderId)) continue

      subtreeFolderIds.add(currentFolderId)

      const childFolders = (folders || []).filter((folderItem) => String(folderItem?.parentId || '') === currentFolderId)
      childFolders.forEach((childFolder) => {
        if (childFolder?.id) {
          queue.push(String(childFolder.id))
        }
      })
    }

    try {
      const apiUrl = import.meta.env.VITE_API_URL
      if (!apiUrl) {
        return { success: false, message: 'Unable to authenticate request.' }
      }

      const recipientType = String(payload?.recipientType || 'user').trim().toLowerCase()
      const validityExpiresAt = payload?.validityExpiresAt || null
      const message = String(payload?.message || '').trim()
      let resolvedRecipient = null
      let resolvedTeamRecipients = null

      if (recipientType === 'team') {
        const teamId = String(payload?.teamId || '').trim()
        if (!teamId) return { success: false, message: 'Team is required.' }

        const membersRes = await apiClient.get(`/api/team/members/${teamId}`)
        const membersData = membersRes?.data || {}
        if (!membersData?.success) {
          return { success: false, message: membersData?.message || 'Failed to load team members.' }
        }

        const resolvedMembers = await Promise.all(
          (membersData?.data?.members || []).map(async (member) => {
            const memberEmail = String(member?.email || '').toLowerCase()
            const memberUserId = String(member?.userId || '')
            if (!memberEmail || !memberUserId || memberUserId === String(userId)) return null

            let pubData = {}
            try {
              const pubRes = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(memberEmail)}`)
              pubData = pubRes?.data || {}
            } catch {
              pubData = {}
            }

            if (!pubData?.success || !pubData?.data?.publicKey) return null

            return {
              userId: memberUserId,
              publicKey: String(pubData.data.publicKey || '').trim()
            }
          })
        )

        resolvedTeamRecipients = resolvedMembers.filter(Boolean)

        if (!resolvedTeamRecipients.length) {
          return { success: false, message: 'No team members with vault keys are available for sharing.' }
        }

        for (const fId of Array.from(subtreeFolderIds)) {
          const folderKey = await generateDataKey()
          const encryptedEntries = await Promise.all(
            resolvedTeamRecipients.map(async (recipient) => {
              const pubKey = await importPublicKeyBase64(recipient.publicKey)
              const encryptedFolderKey = await wrapDataKeyAsymmetric(folderKey, pubKey)
              return [recipient.userId, encryptedFolderKey]
            })
          )

          const memberEncryptedFolderKeys = Object.fromEntries(encryptedEntries.filter(Boolean))

          if (!Object.keys(memberEncryptedFolderKeys).length) continue

          const response = await csrfFetch(`${apiUrl}/api/folder/share-team/${fId}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify({ teamId, memberEncryptedFolderKeys, role: 'viewer', validityExpiresAt, message })
          }, apiUrl)

          const data = await response.json().catch(() => ({}))
          if (!data?.success && fId === String(targetFolder.id)) {
             return { success: false, message: data?.message || 'Failed to share primary folder with team.' }
          }
        }
      } else {
        const email = String(payload?.email || '').trim().toLowerCase()
        if (!email) return { success: false, message: 'Recipient email is required.' }

        let pubData = {}
        try {
          const pubRes = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(email)}`)
          pubData = pubRes?.data || {}
        } catch (error) {
          const status = Number(error?.response?.status || 0)
          if (status === 401) {
            return { success: false, message: 'Session expired. Please sign in again.' }
          }
          pubData = error?.response?.data || {}
        }
        if (!pubData?.success || !pubData?.data?.publicKey || !pubData?.data?.userId) {
          return { success: false, message: pubData?.message || 'Failed to fetch recipient key.' }
        }

        resolvedRecipient = {
          userId: String(pubData.data.userId || '').trim(),
          publicKey: String(pubData.data.publicKey || '').trim()
        }

        const recipientPublicKey = await importPublicKeyBase64(pubData.data.publicKey)
        
        for (const fId of Array.from(subtreeFolderIds)) {
          const folderKey = await generateDataKey()
          const encryptedFolderKey = await wrapDataKeyAsymmetric(folderKey, recipientPublicKey)

          const response = await csrfFetch(`${apiUrl}/api/folder/share/${fId}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify({
              targetUserId: pubData.data.userId,
              encryptedFolderKey,
              role: 'viewer',
              validityExpiresAt,
              message
            })
          }, apiUrl)

          const data = await response.json().catch(() => ({}))
          if (!data?.success && fId === String(targetFolder.id)) {
            return { success: false, message: data?.message || 'Failed to share primary folder.' }
          }
        }
      }



      const ownedPasswordIds = (passwords || [])
        .filter((entry) => String(entry?.userId || '') === String(userId || ''))
        .filter((entry) => subtreeFolderIds.has(String(getPasswordFolderId(entry) || '')))
        .map((entry) => String(entry?._id || entry?.id || ''))
        .filter(Boolean)

      if (ownedPasswordIds.length && typeof sharePasswordEntry === 'function') {
        let successCount = 0
        const CONCURRENCY_LIMIT = getAdaptiveShareConcurrency()
        const queue = [...ownedPasswordIds]

        const worker = async () => {
          while (queue.length > 0) {
            const passwordId = queue.shift()
            if (!passwordId) continue

            const shareResult = await sharePasswordEntry(
              passwordId,
              {
                recipientType,
                email: payload?.email,
                teamId: payload?.teamId,
                validityExpiresAt,
                message,
                resolvedRecipient,
                resolvedTeamRecipients
              },
              { skipRefresh: true }
            )

            if (shareResult?.success) {
              successCount += 1
            }
          }
        }

        const workers = Array.from({ length: Math.min(CONCURRENCY_LIMIT, queue.length) }, () => worker())
        await Promise.all(workers)

        if (successCount > 0 && typeof fetchPasswords === 'function') {
          await fetchPasswords({ force: true })
        }

        if (successCount < ownedPasswordIds.length) {
          return {
            success: true,
            message: `Folder shared. ${successCount}/${ownedPasswordIds.length} passwords were shared successfully.`
          }
        }
      }

      return { success: true, message: 'Folder shared successfully.' }
    } catch (error) {
      return { success: false, message: error?.message || 'Failed to share folder.' }
    }
  }

  const handleImportCSV = async (event) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to import CSV.', 'error')
      event.target.value = ''
      return
    }
    const file = event.target.files[0]
    if (file && selectedFolder) {
      const reader = new FileReader()
      try {
        const trashResponse = await fetch(`${import.meta.env.VITE_API_URL}/api/password/trash`, { credentials: 'include' })
        const trashData = await trashResponse.json().catch(() => ({}))
        if (trashData?.success && Array.isArray(trashData?.data)) {
          setTrashTitles(trashData.data.map((item) => item?.title).filter(Boolean))
        }
      } catch {}
      reader.onload = (e) => {
        try {
          const csvText = String(e.target.result || '')
          const table = parsePasswordCsvTable(csvText)
          if (!table.rows.length) {
            showImportNotice('Invalid CSV format or empty file.', 'error')
            return
          }

          setCsvHeaders(table.headers)
          setCsvRows(table.rows)
          setCsvMapping(table.suggestedMapping)
          setCsvDialogOpen(true)
        } catch (error) {
          showImportNotice('Error parsing CSV file.', 'error')
        }
      }
      reader.readAsText(file)
    }
    event.target.value = ''
  }

  const handleCsvMappingChange = (columnIndex, value) => {
    setCsvMapping(prev => ({ ...prev, [columnIndex]: value }))
  }

  const handleConfirmCsvImport = async (validRowIndexes = null) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to import CSV.', 'error')
      return
    }
    const selectedRows = Array.isArray(validRowIndexes)
      ? csvRows.filter((_, index) => validRowIndexes.includes(index))
      : csvRows
    const entries = mapPasswordCsvRows({ headers: csvHeaders, rows: selectedRows, mapping: csvMapping })

    if (!entries.length) {
      showImportNotice('No valid entries found after applying mapping.', 'error')
      return
    }

    if (!selectedFolder?.id) {
      showImportNotice('Please open a folder before importing CSV.', 'error')
      return
    }

    setCsvImporting(true)
    let successCount = 0
    let failureCount = 0

    try {
      for (const entry of entries) {
        try {
          if (typeof createPassword !== 'function') {
            failureCount += 1
            continue
          }

          const payload = {
            ...entry,
            folder: selectedFolder.id
          }

          const result = await createPassword(payload)
          if (result?.success) successCount += 1
          else failureCount += 1
        } catch {
          failureCount += 1
        }
      }

      await fetchData()
      setCsvDialogOpen(false)
      showImportNotice(
        `CSV import complete. Success: ${successCount}, Failed: ${failureCount}`,
        failureCount > 0 ? 'warning' : 'success'
      )
    } finally {
      setCsvImporting(false)
    }
  }

  const handleAddFolder = async (name, selectedIds) => {
    if (isSubmitting) return
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to save folders.', 'error')
      return
    }
    if (isSharedView) {
      showImportNotice('Shared folders are read-only. Add is not allowed.', 'error')
      return
    }
    if (selectedFolder && String(selectedFolder.ownerUserId || '') !== String(userId || '')) {
      showImportNotice('Shared folders are read-only. Add is not allowed.', 'error')
      return
    }

    const currentEditing = editingFolder
    setFolderModalOpen(false)
    setEditingFolder(null)

    const apiUrl = import.meta.env.VITE_API_URL
    const headers = { 
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }

    try {
      let targetFolderId = null

      if (currentEditing) {
        const patchPayload = { title: name }
        await csrfFetch(`${apiUrl}/api/folder/update/${currentEditing.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(patchPayload)
        }, apiUrl)
        targetFolderId = currentEditing.id
        showImportNotice('Folder updated successfully', 'success')
      } else {
        const payload = { title: name }
        if (selectedFolder) {
          payload.parentId = selectedFolder.id
        }
        const res = await csrfFetch(`${apiUrl}/api/folder/create`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        }, apiUrl)
        const data = await res.json()
        if (data.success) {
          targetFolderId = data.data._id
          showImportNotice('Folder created successfully', 'success')
        } else {
          showImportNotice(data.message || 'Failed to create folder', 'error')
        }
      }

      if (targetFolderId && selectedIds && selectedIds.length > 0) {
        for (const id of selectedIds) {
          await csrfFetch(`${apiUrl}/api/password/update/${id}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ folder: targetFolderId })
          }, apiUrl)
        }
      }

      if (fetchFolders) fetchFolders({ silent: true })
    } catch (error) {
      console.error('Error saving folder:', error)
      showImportNotice('An error occurred while saving folder', 'error')
    }
  }

  const handleBack = () => {
    if (selectedFolder?.parentId) {
      const parent = folders.find(f => f.id === selectedFolder.parentId)
      setSelectedFolder(parent || null)
    } else {
      setSelectedFolder(null)
    }
  }

  const getFolderPath = (folder) => {
    if (!folder) return ''
    const crumbs = getBreadcrumbs(folder, folders)
    return crumbs.map(c => c.title).join('/')
  }

  const handleOpenShareFolder = (folder) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to share folders.', 'error')
      return
    }
    if (!folder?.id) return
    if (String(folder.ownerUserId || '') !== String(userId || '')) {
      showImportNotice('Shared folders are read-only. Re-sharing is not allowed.', 'error')
      return
    }
    setShareTargetFolder(folder)
    setShareFolderOpen(true)
  }

  const openFolderAccessDialog = async (folder) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to manage access.', 'error')
      return
    }
    if (!folder?.id) return
    if (String(folder.ownerUserId || '') !== String(userId || '')) {
      showImportNotice('Shared folders are read-only. Manage access is not allowed.', 'error')
      return
    }

    setFolderAccessTarget(folder)
    setFolderAccessOpen(true)
    setFolderAccessLoading(true)
    setFolderAccessError('')

    try {
      const response = await apiClient.get(`/api/folder/access/${folder.id}`)
      const data = response?.data || {}
      if (!data?.success) {
        throw new Error(data?.message || 'Failed to load folder access list.')
      }
      setFolderAccessRecipients(Array.isArray(data?.data?.recipients) ? data.data.recipients : [])
    } catch (error) {
      setFolderAccessRecipients([])
      setFolderAccessError(error?.response?.data?.message || error?.message || 'Failed to load folder access list.')
    } finally {
      setFolderAccessLoading(false)
    }
  }

  const closeFolderAccessDialog = () => {
    setFolderAccessOpen(false)
    setFolderAccessTarget(null)
    setFolderAccessRecipients([])
    setFolderAccessLoading(false)
    setFolderAccessError('')
    setRevokingFolderAccessUserId('')
  }

  const revokeFolderRecipientAccess = async (recipientUserId) => {
    const folderId = String(folderAccessTarget?.id || '')
    const targetUserId = String(recipientUserId || '').trim()
    if (!folderId || !targetUserId) return

    setRevokingFolderAccessUserId(targetUserId)
    setFolderAccessError('')
    try {
      const response = await apiClient.delete(`/api/folder/access/${folderId}/${targetUserId}`)
      const data = response?.data || {}
      if (!data?.success) {
        throw new Error(data?.message || 'Failed to revoke access.')
      }

      setFolderAccessRecipients((prev) => prev.filter((item) => String(item?.userId) !== targetUserId))
      showImportNotice(data?.message || 'Folder access revoked successfully.', 'success')
      await fetchData()
    } catch (error) {
      const message = error?.response?.data?.message || error?.message || 'Failed to revoke access.'
      setFolderAccessError(message)
      showImportNotice(message, 'error')
    } finally {
      setRevokingFolderAccessUserId('')
    }
  }

  const rootFolders = useMemo(() => {
    if (!Array.isArray(folders) || !folders.length) return []
    if (!isSharedView) {
      return folders.filter((f) => !f.parentId)
    }

    const visibleFolderIds = new Set(folders.map((f) => String(f.id || '')).filter(Boolean))
    return folders.filter((f) => {
      const parentId = String(f.parentId || '')
      if (!parentId) return true
      return !visibleFolderIds.has(parentId)
    })
  }, [folders, isSharedView])

  // Sort root folders by updatedAt/createdAt DESC before paginating
  const filteredRootFolders = useMemo(() => {
    const locationFolderKey = String(locationFolderId || '').trim().toLowerCase()
    let base = rootFolders
    if (!locationFolderKey) return base.slice().sort((a, b) => {
      const dateA = new Date(a.updatedAt || a.createdAt || 0)
      const dateB = new Date(b.updatedAt || b.createdAt || 0)
      return dateB - dateA
    })

    const matched = folders.find((folder) => {
      const idKey = String(folder?.id || '').trim().toLowerCase()
      const titleKey = String(folder?.title || '').trim().toLowerCase()
      return idKey === locationFolderKey || titleKey === locationFolderKey
    })

    return matched ? [matched] : []
  }, [rootFolders, folders, locationFolderId])

  const folderTotalPages = Math.max(1, Math.ceil(filteredRootFolders.length / FOLDER_PAGE_SIZE))
  const paginatedRootFolders = filteredRootFolders.slice((currentFolderPage - 1) * FOLDER_PAGE_SIZE, currentFolderPage * FOLDER_PAGE_SIZE)

  useEffect(() => {
    setCurrentFolderPage((prev) => Math.min(Math.max(prev, 1), folderTotalPages))
  }, [folderTotalPages])

  useEffect(() => {
    if (!hasFolderPageChangedRef.current) {
      hasFolderPageChangedRef.current = true
      return
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [currentFolderPage])

  return (
    <Box sx={{ width: '100%', p: { xs: 2, sm: 3 }, bgcolor: 'background.default', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {selectedFolder ? (
        shouldShowLoadingState ? (
          <Card sx={{ mt: 2, width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
            <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
              <List sx={{ py: 0 }}>
                {[1, 2, 3].map((item, index) => (
                  <React.Fragment key={item}>
                    <ListItem sx={{ py: 1.5, px: 3 }}>
                      <ListItemAvatar>
                        <Skeleton variant="circular" width={40} height={40} />
                      </ListItemAvatar>
                      <ListItemText
                        primary={<Skeleton variant="text" width="50%" height={24} sx={{ mb: 0.5 }} />}
                        secondary={<Skeleton variant="text" width="30%" height={20} />}
                      />
                    </ListItem>
                    {index < 2 && <Divider component="li" variant="inset" />}
                  </React.Fragment>
                ))}
              </List>
            </CardContent>
          </Card>
        ) : (
          <FolderDetail 
            folder={selectedFolder} 
            folders={folders} 
            passwords={passwords} 
            isReadOnly={isSelectedFolderReadOnly}
            rootLabel={rootLabel}
            currentUserId={userId}
            embedded={embedded}
            shareExpiryAt={selectedFolder?.shareExpiryAt || null}
            isOffline={!isOnline}
            onNavigate={setSelectedFolder} 
            onBack={handleBack}
            onAddSub={() => { setEditingFolder(null); setFolderModalOpen(true) }}
            onAddPwd={() => { setSelectedPassword(null); setEditModalOpen(true) }}
            onImport={handleImportCSV}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onPwdClick={setSelectedPassword}
            onShareFolderRow={handleOpenShareFolder}
            onManageAccess={openFolderAccessDialog}
          />
        )
      ) : (
        <>
          {!hideTopHeader ? (
            <Box sx={{ 
              width: '100%', 
              display: 'flex', 
              justifyContent: 'space-between', 
              alignItems: 'center', 
              position: embedded ? 'static' : 'fixed',
              top: embedded ? 'auto' : { xs: 56, sm: 64 },
              left: 0,
              right: 0,
              px: { xs: 2, sm: 3 },
              boxSizing: 'border-box',
              zIndex: (theme) => theme.zIndex.appBar - 1,
              bgcolor: 'background.default',
              py: { xs: 2, sm: 2 },
              mb: 1
            }}>
              <Typography variant="h4" sx={{ fontWeight: 'bold', color: 'text.primary', fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>{rootLabel}</Typography>
              {!isSharedView && !isSharedOnlyUser ? (
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setEditingFolder(null); setFolderModalOpen(true) }} disabled={!isOnline}>Add Folder</Button>
              ) : null}
            </Box>
          ) : null}
          {shouldShowLoadingState ? (
            <Card sx={{ mt: embedded ? (hideTopHeader ? 0 : 2) : { xs: 13, sm: 11 }, width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
              <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                <List sx={{ py: 0 }}>
                  {[1, 2, 3, 4, 5].map((item, index) => (
                    <React.Fragment key={item}>
                      <ListItem sx={{ py: 1.5, px: 3 }}>
                        <ListItemAvatar>
                          <Skeleton variant="circular" width={40} height={40} />
                        </ListItemAvatar>
                        <ListItemText
                          primary={<Skeleton variant="text" width="50%" height={24} sx={{ mb: 0.5 }} />}
                          secondary={<Skeleton variant="text" width="30%" height={20} />}
                        />
                      </ListItem>
                      {index < 4 && <Divider component="li" variant="inset" />}
                    </React.Fragment>
                  ))}
                </List>
              </CardContent>
            </Card>
          ) : filteredRootFolders.length > 0 ? (
            <Card sx={{ mt: embedded ? (hideTopHeader ? 0 : 2) : { xs: 13, sm: 11 }, width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
              <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                <FolderList
                  folders={paginatedRootFolders}
                  onFolderClick={setSelectedFolder}
                  onEdit={isSharedView || isSharedOnlyUser ? undefined : handleEdit}
                  onDelete={isSharedView || isSharedOnlyUser ? undefined : handleDelete}
                  onShare={isSharedView || isSharedOnlyUser ? undefined : handleOpenShareFolder}
                  onManageAccess={isSharedView || isSharedOnlyUser ? undefined : openFolderAccessDialog}
                  isOffline={!isOnline}
                  canManageFolder={(folderItem) => String(folderItem?.ownerUserId || '') === String(userId || '')}
                />
              </CardContent>
            </Card>
          ) : (
            <Box sx={{ mt: embedded ? (hideTopHeader ? 0 : 2) : { xs: 13, sm: 11 }, p: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <CachedSvg src={folderSvg} sx={{ width: 150, height: 150, mb: 2 }} alt="No folders" />
              <Typography color="text.secondary">No folders found</Typography>
            </Box>
          )}

          {filteredRootFolders.length > FOLDER_PAGE_SIZE ? (
            <Box sx={{ width: '100%', mt: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Button variant="outlined" size="small" disabled={currentFolderPage <= 1} onClick={() => setCurrentFolderPage((prev) => Math.max(1, prev - 1))}>
                Previous
              </Button>
              <Typography variant="body2" color="text.secondary">Page {currentFolderPage} of {folderTotalPages}</Typography>
              <Button variant="outlined" size="small" disabled={currentFolderPage >= folderTotalPages} onClick={() => setCurrentFolderPage((prev) => Math.min(folderTotalPages, prev + 1))}>
                Next
              </Button>
            </Box>
          ) : null}
        </>
      )}
      <PasswordDetailsDrawer open={Boolean(selectedPassword)} onClose={() => setSelectedPassword(null)} password={selectedPassword} onShare={handleShare} onDelete={handleDeletePassword} onUpdate={handlePasswordUpdate} />
      <PasswordForm 
        open={editModalOpen} 
        handleClose={() => setEditModalOpen(false)} 
        initialData={selectedPassword || (selectedFolder ? { folder: getFolderPath(selectedFolder) } : null)} 
        onSuccess={(updatedPassword) => {
          handlePasswordUpdate(updatedPassword)
          showImportNotice(selectedPassword ? 'Password updated successfully' : 'Password created successfully', 'success')
        }}
        tags={tags}
        folders={effectiveFolders}
      />
      <FolderForm 
        open={folderModalOpen} 
        handleClose={() => { setFolderModalOpen(false); setEditingFolder(null) }} 
        onSave={handleAddFolder}
        passwords={ownedPasswordsForFolderForm}
        initialData={editingFolder}
        isSubmitting={isSubmitting}
      />
      <Dialog 
        open={deleteDialogOpen} 
        onClose={() => setDeleteDialogOpen(false)}
        PaperProps={{ sx: { width: '100%', maxWidth: 400, overflow: 'hidden' } }}
      >
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: 'error.main', color: 'white' }}>
          Delete Folder
          <DeleteIcon sx={{ color: 'white' }} />
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <DialogContentText sx={{ color: 'text.primary', fontWeight: 500, mb: 2 }}>
            Are you sure you want to delete "{folderToDelete?.title}"?
          </DialogContentText>
          <FormControlLabel
            control={<Checkbox checked={deleteContents} onChange={(e) => setDeleteContents(e.target.checked)} color="error" />}
            label={<Typography variant="body2">Delete all contained items</Typography>}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 3 }}>
          <Button onClick={() => setDeleteDialogOpen(false)} color="inherit" disabled={isSubmitting}>Cancel</Button>
          <Button onClick={confirmDelete} color="error" variant="contained" autoFocus disabled={isSubmitting}>
            {isSubmitting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      <CsvImportDialog
        open={csvDialogOpen}
        title={selectedFolder ? `Import CSV to ${selectedFolder.title}` : 'Import CSV'}
        headers={csvHeaders}
        rows={csvRows}
        mapping={csvMapping}
        existingTitles={[
          ...(passwords || []).map((item) => item?.title),
          ...trashTitles
        ]}
        onMappingChange={handleCsvMappingChange}
        importing={csvImporting}
        onClose={() => setCsvDialogOpen(false)}
        onConfirm={handleConfirmCsvImport}
      />

      <ShareForm
        open={shareFolderOpen}
        handleClose={() => {
          setShareFolderOpen(false)
          setShareTargetFolder(null)
        }}
        passwordTitle={(shareTargetFolder || selectedFolder)?.title}
        targetLabel="folder"
        teams={teams}
        onSubmit={async (payload) => {
          const result = await handleShareFolder(payload)
          showImportNotice(result?.message || 'Share request completed.', result?.success ? 'success' : 'error')
          if (result?.success) {
            setShareFolderOpen(false)
            setShareTargetFolder(null)
          }
          return result
        }}
      />

      <Dialog
        open={folderAccessOpen}
        onClose={closeFolderAccessDialog}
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
                  {String(folderAccessTarget?.title || 'Folder')}
                </Typography>
              </Box>
            </Box>
            <Chip
              size="small"
              label={`${folderAccessRecipients.length} people`}
              color="primary"
              variant="outlined"
            />
          </Box>
        </DialogTitle>
        <DialogContent dividers>

          {folderAccessLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
              <CircularProgress size={24} />
            </Box>
          ) : folderAccessError ? (
            <Alert severity="error">{folderAccessError}</Alert>
          ) : folderAccessRecipients.length === 0 ? (
            <Alert severity="info">No active shared access found for this folder.</Alert>
          ) : (
            <Stack spacing={1.25}>
              {folderAccessRecipients.map((entry) => (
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
                    disabled={revokingFolderAccessUserId === String(entry.userId)}
                    onClick={() => revokeFolderRecipientAccess(entry.userId)}
                  >
                    {revokingFolderAccessUserId === String(entry.userId) ? 'Revoking...' : 'Revoke'}
                  </Button>
                </Box>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeFolderAccessDialog}>Close</Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={importNotice.open}
        autoHideDuration={5000}
        onClose={() => setImportNotice(prev => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          severity={importNotice.severity}
          variant="filled"
          onClose={() => setImportNotice(prev => ({ ...prev, open: false }))}
          sx={{ width: '100%' }}
        >
          {importNotice.message}
        </Alert>
      </Snackbar>
    </Box>
  )
}

export default YourFolder
