import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import { alpha } from '@mui/material/styles'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import Avatar from '@mui/material/Avatar'
import IconButton from '@mui/material/IconButton'
import CircularProgress from '@mui/material/CircularProgress'
import Divider from '@mui/material/Divider'
import Tooltip from '@mui/material/Tooltip'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogActions from '@mui/material/DialogActions'
import Snackbar from '@mui/material/Snackbar'
import Alert from '@mui/material/Alert'
import RestoreFromTrashIcon from '@mui/icons-material/RestoreFromTrash'
import DeleteForeverIcon from '@mui/icons-material/DeleteForever'
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import PasswordDetailsDrawer from './passworddetailsdrawer'
import { formatDate } from '../utils/dateUtils.jsx'
import { getIcon } from '../utils/iconUtils.jsx'
import { decryptPayloadWithDataKey, unwrapDataKeyAsymmetric, unwrapDataKeySymmetric } from '../utils/cryptoUtils'
import { csrfFetch } from '../utils/csrf'
const trashSvg = '/trash.svg'
import CachedSvg from './CachedSvg'

const DisplayTrash = () => {
  const location = useLocation()
  const { isLoaded, isSignedIn, userId } = useAuth()
  const { isVaultUnlocked, encryptionKey, userPrivateKey } = useVault()
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState([])
  const [selectedItem, setSelectedItem] = useState(null)
  const [processingId, setProcessingId] = useState(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false)
  const [notice, setNotice] = useState({ open: false, message: '', severity: 'info' })
  const lastHandledLocationKeyRef = useRef(null)

  const resolveTrashEntryDataKey = useCallback(async (entry) => {
    if (!encryptionKey) throw new Error('Vault is locked')

    const isSharedEntry = String(entry?.userId || '') !== String(userId || '')
    if (isSharedEntry) {
      const myShare = Array.isArray(entry?.shares)
        ? entry.shares.find((share) => String(share?.userId || '') === String(userId || ''))
        : null

      if (myShare?.encryptedKey && userPrivateKey) {
        return unwrapDataKeyAsymmetric(myShare.encryptedKey, userPrivateKey)
      }
      throw new Error('Missing share key for shared trash entry')
    }

    if (entry?.encryptedKeyForUser) {
      try {
        return await unwrapDataKeySymmetric(entry.encryptedKeyForUser, encryptionKey)
      } catch {
        if (userPrivateKey) {
          return unwrapDataKeyAsymmetric(entry.encryptedKeyForUser, userPrivateKey)
        }
        throw new Error('Missing vault key material for trash entry decryption')
      }
    }

    return encryptionKey
  }, [encryptionKey, userId, userPrivateKey])

  const fetchTrash = useCallback(async () => {
    if (!isLoaded || !isSignedIn || !userId) return
    setLoading(true)
    try {
      const apiUrl = import.meta.env.VITE_API_URL
      if (!apiUrl) return
      
      const response = await fetch(`${apiUrl}/api/password/trash`, { credentials: 'include' })
      const data = await response.json()

      if (data.success) {
        const decryptedItems = await Promise.all(
          data.data.map(async (item) => {
            if (!isVaultUnlocked || !encryptionKey || !item.encryptedData || !item.iv) {
              return { ...item, type: 'password' }
            }

            try {
              const dataKey = await resolveTrashEntryDataKey(item)
              const decryptedData = await decryptPayloadWithDataKey(
                item.encryptedData,
                item.iv,
                item.authTag,
                dataKey
              )

              return { ...item, ...decryptedData, type: 'password' }
            } catch (error) {
              console.warn('Failed to decrypt trash item:', item._id)
              return { ...item, type: 'password' }
            }
          })
        )

        setItems(decryptedItems)
      }
    } catch (error) {
      console.error('Error fetching trash:', error)
    } finally {
      setLoading(false)
    }
  }, [isLoaded, isSignedIn, userId, isVaultUnlocked, encryptionKey, resolveTrashEntryDataKey])

  useEffect(() => {
    fetchTrash()
  }, [fetchTrash])

  useEffect(() => {
    if (!Array.isArray(items) || items.length === 0) return
    if (lastHandledLocationKeyRef.current === location.key) return

    const deepPasswordId = String(location.state?.passwordId || '').trim()
    if (!deepPasswordId) return

    const found = items.find((item) => String(item?._id || item?.id || '') === deepPasswordId)
    if (found) {
      setSelectedItem(found)
      lastHandledLocationKeyRef.current = location.key
    }
  }, [items, location.key, location.state])

  const handleRestore = async (id) => {
    if (processingId) return
    setProcessingId(id)
    try {
      const endpoint = `/api/password/restore/${id}`

      const response = await csrfFetch(`${import.meta.env.VITE_API_URL}${endpoint}`, {
        method: 'PATCH'
      }, import.meta.env.VITE_API_URL)
      const data = await response.json()
      if (data.success) {
        fetchTrash()
        if (selectedItem?._id === id) setSelectedItem(null)
      }
    } catch (error) {
      console.error('Error restoring item:', error)
    } finally {
      setProcessingId(null)
    }
  }

  const handleDeleteForever = async (id) => {
    if (processingId) return
    setProcessingId(id)
    try {
      const endpoint = `/api/password/permanent-delete/${id}`

      const response = await csrfFetch(`${import.meta.env.VITE_API_URL}${endpoint}`, {
        method: 'DELETE'
      }, import.meta.env.VITE_API_URL)
      const data = await response.json()
      if (data.success) {
        fetchTrash()
        if (selectedItem?._id === id) setSelectedItem(null)
        setNotice({ open: true, message: 'Password permanently deleted.', severity: 'success' })
      } else {
        setNotice({
          open: true,
          message: data?.message || 'Failed to permanently delete password.',
          severity: 'error'
        })
      }
    } catch (error) {
      console.error('Error deleting item forever:', error)
      const message = String(error?.message || '').trim() || 'Failed to permanently delete password.'
      setNotice({ open: true, message, severity: 'error' })
    } finally {
      setProcessingId(null)
    }
  }

  const handleEmptyTrash = async () => {
    try {
      const apiUrl = import.meta.env.VITE_API_URL

      await Promise.all(items.map(item => 
        csrfFetch(`${apiUrl}/api/password/permanent-delete/${item._id}`, {
          method: 'DELETE'
        }, apiUrl)
      ))

      fetchTrash()
      setSelectedItem(null)
    } catch (error) {
      console.error('Error emptying trash:', error)
    }
  }

  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, bgcolor: 'background.default', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <Box sx={{ 
        width: '100%', 
        display: 'flex', 
        flexDirection: { xs: 'column', sm: 'row' },
        justifyContent: 'space-between', 
        alignItems: 'center',
        gap: 2,
        position: 'fixed',
        top: { xs: 56, sm: 64 },
        left: 0,
        right: 0,
        px: { xs: 2, sm: 3 },
        boxSizing: 'border-box',
        zIndex: (theme) => theme.zIndex.appBar - 1,
        bgcolor: 'background.default',
        py: { xs: 1, sm: 1 }, // reduced from 2
        mb: 0.5 // reduced from 1
      }}>
        <Typography variant="h4" sx={{ fontWeight: 'bold', color: 'text.primary', width: { xs: '100%', sm: 'auto' }, textAlign: { xs: 'center', sm: 'left' }, fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>
          Trash
        </Typography>
        {items.length > 0 && (
          <Button 
            variant="contained" 
            color="error" 
            startIcon={<DeleteSweepIcon />}
            onClick={() => setConfirmEmptyOpen(true)}
            sx={{ 
              borderRadius: 2, 
              textTransform: 'none', 
              fontWeight: 600,
            }}
          >
            Empty Trash
          </Button>
        )}
      </Box>

      {loading ? (
        <Box sx={{ mt: { xs: 15, sm: 11 }, p: 4, display: 'flex', justifyContent: 'center', width: '100%' }}>
          <CircularProgress />
        </Box>
      ) : items.length > 0 ? (
        <Card sx={{ mt: { xs: 10, sm: 7 }, width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <List sx={{ py: 0 }}>
              {items.map((item, index) => (
                <React.Fragment key={item._id || item.id}>
                  <ListItem
                    secondaryAction={
                      <Box>
                        <Tooltip title="Restore">
                          <IconButton onClick={(e) => { e.stopPropagation(); handleRestore(item._id) }} color="primary" sx={{ mr: 1 }} disabled={processingId === item._id}>
                            <RestoreFromTrashIcon />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete Forever">
                          <IconButton onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(item._id) }} color="error" disabled={processingId === item._id}>
                            <DeleteForeverIcon />
                          </IconButton>
                        </Tooltip>
                      </Box>
                    }
                    sx={{ py: 1, px: 3, '&:hover': { bgcolor: 'action.hover', cursor: 'pointer' } }}
                    onClick={() => setSelectedItem(item)}
                  >
                    <ListItemAvatar>
                      <Avatar sx={{ bgcolor: (theme) => alpha(theme.palette.primary.main, 0.1), color: item.color || 'primary.main' }}>
                        {getIcon(item.icon)}
                      </Avatar>
                    </ListItemAvatar>
                    <ListItemText 
                      primary={<Typography variant="subtitle1" fontWeight={600}>{item.title}</Typography>}
                      secondary={`Deleted: ${formatDate(item.deletedAt, '')}`}
                    />
                  </ListItem>
                  {index < items.length - 1 && <Divider variant="inset" component="li" />}
                </React.Fragment>
              ))}
            </List>
          </CardContent>
        </Card>
      ) : (
          <Box sx={{ mt: { xs: 15, sm: 11 }, p: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <CachedSvg src={trashSvg} sx={{ width: 150, height: 150, mb: 2 }} alt="Trash empty" />
          <Typography color="text.secondary">No passwords in trash</Typography>
        </Box>
      )}

      <PasswordDetailsDrawer
        open={Boolean(selectedItem)}
        onClose={() => setSelectedItem(null)}
        password={selectedItem}
        customActions={
          <>
            <Button variant="outlined" startIcon={<RestoreFromTrashIcon />} onClick={() => handleRestore(selectedItem._id)} fullWidth disabled={!!processingId}>
              Restore
            </Button>
            <Button variant="outlined" color="error" startIcon={<DeleteForeverIcon />} onClick={() => setConfirmDeleteId(selectedItem._id)} fullWidth disabled={!!processingId}>
              Delete Forever
            </Button>
          </>
        }
      />

      <Dialog
        open={Boolean(confirmDeleteId)}
        onClose={() => setConfirmDeleteId(null)}
        PaperProps={{ sx: { width: '100%', maxWidth: 400, overflow: 'hidden', borderRadius: 3 } }}
      >
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: 'error.main', color: 'white' }}>
          Permanently Delete Password
          <DeleteForeverIcon sx={{ color: 'white' }} />
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <WarningAmberRoundedIcon color="warning" fontSize="small" />
            <DialogContentText sx={{ color: 'text.primary', fontWeight: 500, m: 0 }}>
              Are you sure you want to permanently delete this password from trash?
            </DialogContentText>
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 3 }}>
          <Button onClick={() => setConfirmDeleteId(null)} disabled={Boolean(processingId)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            startIcon={<DeleteForeverIcon />}
            disabled={!confirmDeleteId || Boolean(processingId)}
            onClick={async () => {
              const id = confirmDeleteId
              setConfirmDeleteId(null)
              if (id) await handleDeleteForever(id)
            }}
          >
            Permanently Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmEmptyOpen} onClose={() => setConfirmEmptyOpen(false)}>
        <DialogTitle>Empty Trash</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This will permanently delete all items in trash and cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmEmptyOpen(false)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={async () => {
              setConfirmEmptyOpen(false)
              await handleEmptyTrash()
            }}
          >
            Permanently Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice.open}
        autoHideDuration={5000}
        onClose={() => setNotice((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          severity={notice.severity}
          variant="filled"
          onClose={() => setNotice((prev) => ({ ...prev, open: false }))}
          sx={{ width: '100%' }}
        >
          {notice.message}
        </Alert>
      </Snackbar>
    </Box>
  )
}

export default DisplayTrash