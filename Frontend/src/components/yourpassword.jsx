import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext';
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import AddIcon from '@mui/icons-material/Add'
import FileUploadIcon from '@mui/icons-material/FileUpload'
import DeleteIcon from '@mui/icons-material/Delete'
import CircularProgress from '@mui/material/CircularProgress'
import Snackbar from '@mui/material/Snackbar'
import Alert from '@mui/material/Alert'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogActions from '@mui/material/DialogActions'
import Skeleton from '@mui/material/Skeleton'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import ListItemText from '@mui/material/ListItemText'
import Divider from '@mui/material/Divider'
import PasswordForm from './passwordform'
import PasswordDetailsDrawer from './passworddetailsdrawer'
import PasswordList from './passwordlist'
import CsvImportDialog from './CsvImportDialog'
import { usePasswords } from '../context/usePasswords'
import { useFolders } from '../context/FolderContext'
import { useTags } from '../context/TagContext'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import { useNetworkStatus } from '../hooks/useNetworkStatus'
import { parsePasswordCsvTable, mapPasswordCsvRows } from '../utils/csvImport'
import { csrfFetch } from '../utils/csrf'
const boxSvg = '/box.svg'
import CachedSvg from './CachedSvg'

const EMPTY_PASSWORDS = []

const Yourpassword = ({ passwords: propPasswords, loading, fetchPasswords: propFetchPasswords, viewMode = 'all', title = 'Your Passwords', embedded = false, hideTopHeader = false }) => {
  const { isLoaded, isSignedIn, userId } = useAuth()
  const location = useLocation()
  const isOnline = useNetworkStatus()
  
  const { passwords: contextPasswords, fetchPasswords: contextFetchPasswords, loading: contextLoading, deletePassword, createPassword, sharePasswordEntry } = usePasswords() || {}
  const { folders, fetchFolders } = useFolders() || {}

  const [selectedPassword, setSelectedPassword] = useState(null)
  const [localPasswords, setLocalPasswords] = useState([])
  const [editModalOpen, setEditModalOpen] = useState(false)
  const { tags = [], fetchTags: contextFetchTags } = useTags() || {}
  const [csvDialogOpen, setCsvDialogOpen] = useState(false)
  const [csvHeaders, setCsvHeaders] = useState([])
  const [csvRows, setCsvRows] = useState([])
  const [csvMapping, setCsvMapping] = useState({})
  const [csvImporting, setCsvImporting] = useState(false)
  const [trashTitles, setTrashTitles] = useState([])
  const [importNotice, setImportNotice] = useState({ open: false, message: '', severity: 'success' })
  const [selectedPasswordIds, setSelectedPasswordIds] = useState([])
  const [bulkDeleteDialogOpen, setBulkDeleteDialogOpen] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [focusedPasswordId, setFocusedPasswordId] = useState('')
  const hasPageChangedRef = React.useRef(false)
  const PAGE_SIZE = 20
  const SHARED_PAGE_SIZE = 10
  const { lastMessage } = useKeeWebWebSocket()

  const showImportNotice = (message, severity = 'info') => {
    setImportNotice({ open: true, message, severity })
  }

  const allPasswords = useMemo(() => {
    if (Array.isArray(propPasswords)) return propPasswords
    if (Array.isArray(contextPasswords)) return contextPasswords
    return EMPTY_PASSWORDS
  }, [propPasswords, contextPasswords])
  const passwords = useMemo(() => {
    const normalizedList = Array.isArray(allPasswords)
      ? allPasswords.filter((item) => item && typeof item === 'object')
      : EMPTY_PASSWORDS

    if (viewMode === 'shared') {
      return normalizedList.filter((item) => String(item?.userId || '') !== String(userId || ''))
    }
    return normalizedList.filter((item) => String(item?.userId || '') === String(userId || ''))
  }, [allPasswords, viewMode, userId])
  const isLoading = Boolean(loading ?? contextLoading)

  const fetchPasswords = useCallback(async () => {
    if (propFetchPasswords) return propFetchPasswords({ silent: true })
    if (contextFetchPasswords) return contextFetchPasswords({ silent: true })
  }, [propFetchPasswords, contextFetchPasswords])

  useEffect(() => {
    if (viewMode !== 'shared') return

    const interval = setInterval(() => {
      fetchPasswords()
    }, 30000)

    return () => clearInterval(interval)
  }, [viewMode, fetchPasswords])

  useEffect(() => {
    if (Array.isArray(passwords)) {
      setLocalPasswords(passwords)
    } else {
      setLocalPasswords([])
    }
  }, [passwords])

  useEffect(() => {
    setCurrentPage(1)
  }, [viewMode])




  useEffect(() => {
    if (selectedPassword) {
      const updated = localPasswords.find(p => (p._id || p.id) === (selectedPassword._id || selectedPassword.id))
      if (updated) {
        if (updated !== selectedPassword) setSelectedPassword(updated)
      } else {
        setSelectedPassword(null)
      }
    }
  }, [localPasswords, selectedPassword])

  useEffect(() => {
    const validIds = new Set((localPasswords || []).map((p) => String(p._id || p.id)))
    setSelectedPasswordIds((prev) => prev.filter((id) => validIds.has(String(id))))
  }, [localPasswords])

  useEffect(() => {
    const deepPasswordId = String(location.state?.passwordId || '').trim()
    setFocusedPasswordId(deepPasswordId)
    // Clicking a search result should not auto-open details.
    setSelectedPassword(null)
    setCurrentPage(1)
  }, [location.key])

  const visiblePasswords = useMemo(() => {
    if (!focusedPasswordId) return localPasswords
    return localPasswords.filter((pwd) => String(pwd?._id || pwd?.id || '') === focusedPasswordId)
  }, [localPasswords, focusedPasswordId])

  const activePageSize = viewMode === 'shared' ? SHARED_PAGE_SIZE : PAGE_SIZE

  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(visiblePasswords.length / activePageSize))
    setCurrentPage((prev) => Math.min(Math.max(prev, 1), totalPages))
  }, [visiblePasswords.length, activePageSize])

  useEffect(() => {
    if (!hasPageChangedRef.current) {
      hasPageChangedRef.current = true
      return
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [currentPage])

  // Sort by updatedAt/createdAt DESC before paginating
  const paginatedPasswords = useMemo(() => {
    const sorted = [...visiblePasswords].sort((a, b) => {
      const dateA = new Date(a.updatedAt || a.createdAt || 0)
      const dateB = new Date(b.updatedAt || b.createdAt || 0)
      return dateB - dateA
    })
    const startIndex = (currentPage - 1) * activePageSize
    return sorted.slice(startIndex, startIndex + activePageSize)
  }, [visiblePasswords, currentPage, activePageSize])

  const totalPages = Math.max(1, Math.ceil(visiblePasswords.length / activePageSize))

  const handleShare = async (id, sharePayload) => {
    if (typeof sharePasswordEntry !== 'function') {
      return { success: false, message: 'Share service unavailable.' }
    }

    const result = await sharePasswordEntry(id, sharePayload)
    showImportNotice(result?.message || 'Share request completed.', result?.success ? 'success' : 'error')
    return result
  }

  const handlePasswordUpdate = (updatedPassword) => {
    if (!updatedPassword || typeof updatedPassword !== 'object') return

    setLocalPasswords(prev => {
      const index = prev.findIndex(p => (p._id || p.id) === (updatedPassword._id || updatedPassword.id))
      if (index !== -1) {
        const next = [...prev]
        next[index] = { ...next[index], ...updatedPassword }
        return next
      }
      return [updatedPassword, ...prev]
    })

    if (selectedPassword && (selectedPassword._id || selectedPassword.id) === (updatedPassword._id || updatedPassword.id)) {
      setSelectedPassword(prev => ({ ...prev, ...updatedPassword }))
    }
  }

  const handleDelete = async (id) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to delete passwords.', 'error')
      return
    }
    setLocalPasswords(prev => prev.filter(p => (p._id || p.id) !== id))
    if (selectedPassword?._id === id || selectedPassword?.id === id) setSelectedPassword(null)

    try {
      if (deletePassword) {
        await deletePassword(id)
        showImportNotice('Password deleted successfully', 'success')
      }
    } catch (error) {
      console.error('Error deleting password:', error)
      showImportNotice('Failed to delete password', 'error')
    }
  }

  const handleToggleSelectPassword = (id, checked) => {
    const normalizedId = String(id)
    setSelectedPasswordIds((prev) => {
      if (checked) {
        if (prev.includes(normalizedId)) return prev
        return [...prev, normalizedId]
      }
      return prev.filter((item) => item !== normalizedId)
    })
  }

  const handleConfirmBulkDelete = async () => {
    if (!selectedPasswordIds.length) return
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to delete passwords.', 'error')
      return
    }
    
    const idsToDelete = [...selectedPasswordIds]
    
    setBulkDeleteDialogOpen(false)
    setSelectedPasswordIds([])
    
    try {
      idsToDelete.forEach(id => handleDelete(id))
      showImportNotice(`Moved ${idsToDelete.length} password(s) to trash.`, 'success')
      if (propFetchPasswords) propFetchPasswords({ silent: true })
      else if (contextFetchPasswords) contextFetchPasswords({ silent: true })
    } catch (error) {
      console.error('Error during bulk delete:', error)
      showImportNotice('Failed to delete some passwords.', 'error')
    }
  }

  const handlePasswordClick = (pwd) => {
    // Check if the password is deleted before setting it as selected
    if (pwd.isDeleted) {
      setSelectedPassword(null) // Ensure drawer doesn't open
      return
    } else {
        setSelectedPassword(pwd)
    }

  }

  const handleCloseDetail = () => {
    setSelectedPassword(null)
  }

  const handleImport = async (event) => {
    if (!isOnline) {
      showImportNotice('You are offline. Connect to the internet to import CSV.', 'error')
      event.target.value = ''
      return
    }
    const file = event.target.files[0]
    if (file) {
      const reader = new FileReader()
      try {
        const response = await fetch(`${import.meta.env.VITE_API_URL}/api/password/trash`, { credentials: 'include' })
        const data = await response.json().catch(() => ({}))
        if (data?.success && Array.isArray(data?.data)) {
          setTrashTitles(data.data.map((item) => item?.title).filter(Boolean))
        }
      } catch {}
      
      reader.onload = async (e) => {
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

  const normalizeFolderName = (value) => String(value || '').trim()

  const isValidFolderName = (value) => {
    const folderName = normalizeFolderName(value)
    return folderName.length > 0 && folderName.length <= 120
  }

  const ensureUserFolderId = async (folderName, folderCache) => {
    const normalized = normalizeFolderName(folderName)
    if (!normalized) return null

    if (!isValidFolderName(normalized)) {
      throw new Error('Folder name must be between 1 and 120 characters.')
    }

    const key = normalized.toLowerCase()
    if (folderCache[key]) return folderCache[key]

    const existing = (folders || []).find((folder) => String(folder?.title || '').trim().toLowerCase() === key && !folder?.parentId)
    if (existing?._id) {
      folderCache[key] = existing._id
      return existing._id
    }

    const response = await csrfFetch(`${import.meta.env.VITE_API_URL}/api/folder/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ title: normalized, parentId: null })
    }, import.meta.env.VITE_API_URL)

    const data = await response.json().catch(() => ({}))
    if (response.ok && data?.success && data?.data?._id) {
      folderCache[key] = data.data._id
      return data.data._id
    }

    // If folder already exists, fetch list and resolve by title.
    if (response.status === 400 || response.status === 409) {
      const fallback = await fetch(`${import.meta.env.VITE_API_URL}/api/folder/get`, {
        credentials: 'include'
      })
      const fallbackData = await fallback.json().catch(() => ({}))
      const found = Array.isArray(fallbackData?.data)
        ? fallbackData.data.find((folder) => String(folder?.title || '').trim().toLowerCase() === key && !folder?.parentId)
        : null
      if (found?._id) {
        folderCache[key] = found._id
        return found._id
      }
    }

    throw new Error(data?.message || 'Failed to create folder during import')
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

    setCsvImporting(true)
    let successCount = 0
    let failureCount = 0
    const folderCache = {}

    try {
      for (const entry of entries) {
        try {
          const folderId = entry?.folder ? await ensureUserFolderId(entry.folder, folderCache) : null
          const payload = { ...entry, folder: folderId || null }

          if (typeof createPassword === 'function') {
            const result = await createPassword(payload)
            if (result?.success) successCount += 1
            else failureCount += 1
          } else {
            failureCount += 1
          }
        } catch {
          failureCount += 1
        }
      }

      await fetchPasswords()
      if (typeof fetchFolders === 'function') {
        await fetchFolders({ silent: true })
      }
      setCsvDialogOpen(false)
      const severity = failureCount > 0 ? 'warning' : 'success'
      showImportNotice(`CSV import complete. Success: ${successCount}, Failed: ${failureCount}`, severity)
    } finally {
      setCsvImporting(false)
    }
  }

  return (
    <Box sx={{ width: '100%', p: { xs: 2, sm: 3 }, bgcolor: 'background.default', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {!hideTopHeader ? (
        <Box sx={{ 
          width: '100%', 
          display: 'flex', 
          flexDirection: { xs: 'column', sm: 'row' }, 
          justifyContent: 'space-between', 
          alignItems: 'center', 
          gap: 2,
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
          <Typography variant="h4" sx={{ fontWeight: 'bold', color: 'text.primary', width: { xs: '100%', sm: 'auto' }, textAlign: { xs: 'center', sm: 'left' }, fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>
            {title}
          </Typography>
          <Box
            sx={{
              display: 'flex',
              gap: { xs: 1, sm: 2 },
              width: { xs: '100%', sm: 'auto' },
              justifyContent: { xs: 'center', sm: 'flex-end' },
              flexWrap: { xs: selectedPasswordIds.length > 0 ? 'wrap' : 'nowrap', sm: 'nowrap' }
            }}
          >
            {viewMode !== 'shared' && selectedPasswordIds.length > 0 ? (
              <Button
                variant="outlined"
                color="error"
                startIcon={<DeleteIcon />}
                onClick={() => setBulkDeleteDialogOpen(true)}
                disabled={!isOnline}
                sx={{
                  flex: { xs: '1 0 100%', sm: 'initial' },
                  width: { xs: '100%', sm: 'auto' },
                  borderRadius: 2,
                  textTransform: 'none',
                  fontWeight: 600
                }}
              >
                Move To Trash ({selectedPasswordIds.length})
              </Button>
            ) : null}
            {viewMode !== 'shared' ? (
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={() => { setSelectedPassword(null); setEditModalOpen(true) }}
                disabled={!isOnline}
                sx={{
                  flex: { xs: selectedPasswordIds.length > 0 ? '1 1 calc(50% - 4px)' : 1, sm: 'initial' },
                  borderRadius: 2,
                  textTransform: 'none',
                  fontWeight: 600,
                  minWidth: 0
                }}
              >
                Add Password
              </Button>
            ) : null}
            {viewMode !== 'shared' ? (
              <Button
                component="label"
                variant="outlined"
                startIcon={<FileUploadIcon />}
                disabled={!isOnline}
                sx={{
                  flex: { xs: selectedPasswordIds.length > 0 ? '1 1 calc(50% - 4px)' : 1, sm: 'initial' },
                  borderRadius: 2,
                  textTransform: 'none',
                  fontWeight: 600,
                  bgcolor: 'background.paper',
                  minWidth: 0
                }}
              >
                Import CSV
                <input type="file" hidden accept=".csv" onChange={handleImport} disabled={!isOnline} />
              </Button>
            ) : null}
          </Box>
        </Box>
      ) : null}
      
      {isLoading ? (
        <Card sx={{ mt: embedded ? 2 : (hideTopHeader ? 0 : { xs: 15, sm: 11 }), width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <List sx={{ py: 0 }}>
              {[1, 2, 3, 4, 5].map((item, index) => (
                <React.Fragment key={item}>
                  <ListItem sx={{ py: 1.5, px: 3 }}>
                    <ListItemAvatar>
                      <Skeleton variant="circular" width={40} height={40} />
                    </ListItemAvatar>
                    <ListItemText
                      primary={<Skeleton variant="text" width="40%" height={24} sx={{ mb: 0.5 }} />}
                      secondary={<Skeleton variant="text" width="25%" height={20} />}
                    />
                  </ListItem>
                  {index < 4 && <Divider component="li" variant="inset" />}
                </React.Fragment>
              ))}
            </List>
          </CardContent>
        </Card>
      ) : visiblePasswords.length > 0 ? (
        <Card sx={{ mt: embedded ? 2 : (hideTopHeader ? 0 : { xs: 15, sm: 11 }), width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <PasswordList
              passwords={paginatedPasswords}
              onPasswordClick={handlePasswordClick}
              selectable={viewMode !== 'shared'}
              selectedIds={selectedPasswordIds}
              onToggleSelect={handleToggleSelectPassword}
            />
          </CardContent>
        </Card>
      ) : (
        <Box sx={{ mt: embedded ? 2 : (hideTopHeader ? 0 : { xs: 15, sm: 11 }), p: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <CachedSvg src={boxSvg} sx={{ width: 150, height: 150, mb: 2 }} alt="No passwords" />
          <Typography color="text.secondary">{focusedPasswordId ? 'No matching password found' : (viewMode === 'shared' ? 'No shared passwords found' : 'No passwords found')}</Typography>
        </Box>
      )}

      {visiblePasswords.length > activePageSize ? (
        <Box sx={{ width: '100%', mt: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Button variant="outlined" size="small" disabled={currentPage <= 1} onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}>
            Previous
          </Button>
          <Typography variant="body2" color="text.secondary">Page {currentPage} of {totalPages}</Typography>
          <Button variant="outlined" size="small" disabled={currentPage >= totalPages} onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}>
            Next
          </Button>
        </Box>
      ) : null}

      <PasswordDetailsDrawer
        open={Boolean(selectedPassword)}
        onClose={handleCloseDetail}
        password={selectedPassword}
        onShare={handleShare}
        onUpdate={handlePasswordUpdate}
        onDelete={handleDelete}
      />
      {viewMode !== 'shared' ? (
        <PasswordForm 
          open={editModalOpen} 
          handleClose={() => setEditModalOpen(false)} 
          initialData={selectedPassword} 
          onSuccess={(updatedPassword) => {
            handlePasswordUpdate(updatedPassword)
            showImportNotice(selectedPassword ? 'Password updated successfully' : 'Password created successfully', 'success')
          }}
          tags={tags}
          folders={folders}
        />
      ) : null}
      <CsvImportDialog
        open={csvDialogOpen}
        title="Import Passwords From CSV"
        headers={csvHeaders}
        rows={csvRows}
        mapping={csvMapping}
        existingTitles={[
          ...(passwords || []).filter((item) => !item?.isDeleted).map((item) => item?.title),
          ...trashTitles
        ]}
        onMappingChange={handleCsvMappingChange}
        importing={csvImporting}
        onClose={() => setCsvDialogOpen(false)}
        onConfirm={handleConfirmCsvImport}
      />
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

      <Dialog
        open={bulkDeleteDialogOpen}
        onClose={() => setBulkDeleteDialogOpen(false)}
        PaperProps={{ sx: { width: '100%', maxWidth: 400, overflow: 'hidden' } }}
      >
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: 'error.main', color: 'white' }}>
          Delete Password
          <DeleteIcon sx={{ color: 'white' }} />
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <DialogContentText sx={{ color: 'text.primary', fontWeight: 500 }}>
            Are you sure you want to move selected password(s) to trash?
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 3 }}>
          <Button onClick={() => setBulkDeleteDialogOpen(false)} color="inherit" disabled={bulkDeleting}>Cancel</Button>
          <Button onClick={handleConfirmBulkDelete} color="error" variant="contained" autoFocus disabled={bulkDeleting || !isOnline}>
            {bulkDeleting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

    </Box>
  )
}

export default Yourpassword
