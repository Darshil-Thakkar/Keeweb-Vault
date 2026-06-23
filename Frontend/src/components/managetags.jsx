import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext';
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
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import TextField from '@mui/material/TextField'
import LocalOfferIcon from '@mui/icons-material/LocalOffer'
import EditIcon from '@mui/icons-material/Edit'
import DeleteIcon from '@mui/icons-material/Delete'
import AddIcon from '@mui/icons-material/Add'
import SearchIcon from '@mui/icons-material/Search'
import InputAdornment from '@mui/material/InputAdornment'
import DialogContentText from '@mui/material/DialogContentText'
import Skeleton from '@mui/material/Skeleton'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import { csrfFetch } from '../utils/csrf'
const tagSvg = '/tag.svg'
import CachedSvg from './CachedSvg'

const normalizeTagRef = (value) => {
  if (!value) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim().toLowerCase()
  if (typeof value === 'object') {
    const id = value._id || value.id
    const title = value.title || value.name
    return String(id || title || '').trim().toLowerCase()
  }
  return ''
}

const getTagKeys = (tag) => {
  const keys = new Set()
  const idKey = normalizeTagRef(tag?._id || tag?.id)
  const titleKey = normalizeTagRef(tag?.title || tag?.name)
  if (idKey) keys.add(idKey)
  if (titleKey) keys.add(titleKey)
  return keys
}

const passwordHasTag = (password, tag) => {
  const refs = Array.isArray(password?.tags) ? password.tags : []
  if (!refs.length) return false

  const keys = getTagKeys(tag)
  if (!keys.size) return false

  return refs.some((ref) => keys.has(normalizeTagRef(ref)))
}

const Managetags = ({
  tags: propTags,
  passwords: propPasswords,
  loading: propLoading,
  fetchTags: propFetchTags,
  refreshTrigger,
  titleText = 'Manage Tags',
  tagsPath = '/api/tag',
  passwordsPath = '/api/password/get',
  onRequestCreateTag = null,
  embeddedMode = false,
  compactRows = false,
  maxVisibleTags = null
}) => {
  const { isLoaded, isSignedIn } = useAuth()
  const location = useLocation()
  const { lastMessage } = useKeeWebWebSocket()
  const [localTags, setLocalTags] = useState([])
  const [localPasswords, setLocalPasswords] = useState([])
  const [localLoading, setLocalLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [currentTag, setCurrentTag] = useState(null)
  const [tagName, setTagName] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [pendingDeleteTag, setPendingDeleteTag] = useState(null)
  const [tagPage, setTagPage] = useState(1)
  const isSubmittingRef = useRef(false)
  const lastAppliedLocationKeyRef = useRef(null)

  const tags = propTags !== undefined ? propTags : localTags
  const passwords = propPasswords !== undefined ? propPasswords : localPasswords
  const isLoading = propLoading !== undefined ? propLoading : localLoading

  const fetchData = useCallback(async () => {
    if (propTags !== undefined) {
      if (propFetchTags) propFetchTags({ silent: true })
      return
    }

    if (!isLoaded || !isSignedIn) {
      setLocalLoading(false)
      return
    }
    try {
      const apiUrl = import.meta.env.VITE_API_URL
      if (!apiUrl) {
        setLocalLoading(false)
        return
      }

      let resolvedTags = []
      let resolvedPasswords = []
      let nextLoadError = ''

      const tagsPromise = fetch(`${apiUrl}${tagsPath}/get`, { credentials: 'include' })
        .then(res => res.json())
        .then(tagsData => {
          if (tagsData?.success && Array.isArray(tagsData.data)) {
            resolvedTags = tagsData.data
          } else {
            nextLoadError = tagsData?.message || 'Failed to load tags'
          }
        })
        .catch(() => {
          nextLoadError = 'Failed to load tags'
        })

      const pwdsPromise = fetch(`${apiUrl}${passwordsPath}`, { credentials: 'include' })
        .then(res => res.json())
        .then(pwdsData => {
          if (pwdsData?.success && Array.isArray(pwdsData.data)) {
            resolvedPasswords = pwdsData.data
          }
        })
        .catch(() => {})

      await Promise.all([tagsPromise, pwdsPromise])

      setLocalTags(resolvedTags)
      setLocalPasswords(resolvedPasswords)
      setLoadError(nextLoadError)
    } catch (error) {
      console.error('Error fetching data:', error)
      setLoadError('Failed to load tags')
    } finally {
      setLocalLoading(false)
    }
  }, [isLoaded, isSignedIn, tagsPath, passwordsPath, propTags, propFetchTags])

  useEffect(() => {
    fetchData()
  }, [fetchData, refreshTrigger])

  useEffect(() => {
    if (lastAppliedLocationKeyRef.current === location.key) return
    const deepTagTitle = String(location.state?.tagTitle || '').trim()
    if (deepTagTitle) {
      setSearchQuery(deepTagTitle)
      lastAppliedLocationKeyRef.current = location.key
    }
  }, [location.key, location.state])

  useEffect(() => {
    const eventType = String(lastMessage?.type || '')
    if (!eventType) return

    if (
      eventType.startsWith('tag') ||
      eventType === 'passwordCreated' ||
      eventType === 'passwordUpdated' ||
      eventType === 'passwordDeleted' ||
      eventType === 'passwordRestored' ||
      eventType === 'passwordPermanentlyDeleted'
    ) {
      fetchData()
    }
  }, [lastMessage, fetchData])

  const handleOpen = async (tag = null) => {
    isSubmittingRef.current = false
    setIsSubmitting(false)
    if (!tag && typeof onRequestCreateTag === 'function') {
      const allowed = await Promise.resolve(onRequestCreateTag())
      if (!allowed) return
    }
    if (tag) {
      setCurrentTag(tag)
      setTagName(tag.title)
    } else {
      setCurrentTag(null)
      setTagName('')
    }
    setOpen(true)
  }

  const handleClose = () => {
    setOpen(false)
    setCurrentTag(null)
    setTagName('')
  }

  const handleDialogClose = (event, reason) => {
    if (isSubmitting || isSubmittingRef.current) return
    handleClose()
  }

  const handleSave = async () => {
    if (!tagName.trim() || isSubmitting || isSubmittingRef.current) return
    isSubmittingRef.current = true
    setIsSubmitting(true)

    const tagTitle = tagName
    const tagToEdit = currentTag

    handleClose()
    setIsSubmitting(false)
    isSubmittingRef.current = false

    try {
      const apiUrl = import.meta.env.VITE_API_URL
      const headers = { 'Content-Type': 'application/json' }

      let response
      if (tagToEdit) {
        response = await csrfFetch(`${apiUrl}${tagsPath}/update/${tagToEdit._id || tagToEdit.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ title: tagTitle })
        }, apiUrl)
      } else {
        response = await csrfFetch(`${apiUrl}${tagsPath}/create`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ title: tagTitle, color: '#ff9800' })
        }, apiUrl)
      }
      const data = await response.json()
      if (data.success) {
        if (propFetchTags) propFetchTags({ silent: true })
        else fetchData()
      } else {
        alert(data.message || 'Failed to save tag')
      }
    } catch (error) {
      console.error('Error saving tag:', error)
    }
  }

  const handleDelete = (tag) => {
    setPendingDeleteTag(tag)
    setConfirmDeleteOpen(true)
  }

  const confirmDeleteTag = async () => {
    if (!pendingDeleteTag?._id && !pendingDeleteTag?.id) return
    const tagId = pendingDeleteTag._id || pendingDeleteTag.id
    
    setConfirmDeleteOpen(false)
    setPendingDeleteTag(null)

    try {
      const apiUrl = import.meta.env.VITE_API_URL
      await csrfFetch(`${apiUrl}${tagsPath}/delete/${tagId}`, {
        method: 'DELETE'
      }, apiUrl)
      if (propFetchTags) propFetchTags({ silent: true })
      else fetchData()
    } catch (error) {
      console.error('Error deleting tag:', error)
    }
  }

  const closeDeleteDialog = () => {
    setConfirmDeleteOpen(false)
    setPendingDeleteTag(null)
  }

  const filteredTags = tags.filter(tag => 
    tag.title.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const tagsPerPage = typeof maxVisibleTags === 'number' ? Math.max(1, maxVisibleTags) : null
  const tagTotalPages = tagsPerPage ? Math.max(1, Math.ceil(filteredTags.length / tagsPerPage)) : 1
  const visibleTags = tagsPerPage
    ? filteredTags.slice((tagPage - 1) * tagsPerPage, (tagPage - 1) * tagsPerPage + tagsPerPage)
    : filteredTags

  useEffect(() => {
    setTagPage(1)
  }, [searchQuery, tagsPerPage])

  useEffect(() => {
    if (tagPage > tagTotalPages) {
      setTagPage(tagTotalPages)
    }
  }, [tagPage, tagTotalPages])

  const rootSx = embeddedMode
    ? { p: 0, bgcolor: 'transparent', minHeight: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }
    : { p: { xs: 2, sm: 3 }, bgcolor: 'background.default', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }

  const headerSx = embeddedMode
    ? {
        width: '100%',
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        justifyContent: 'space-between',
        alignItems: { xs: 'stretch', sm: 'center' },
        gap: 1.25,
        pb: 1.25
      }
    : {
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
      }

  const contentTopSpace = embeddedMode ? 0 : { xs: 15, sm: 11 }

  return (
    <Box sx={rootSx}>
      <Box sx={headerSx}>
        <Typography variant={embeddedMode ? 'h6' : 'h4'} sx={{ fontWeight: 'bold', color: 'text.primary', width: { xs: '100%', sm: 'auto' }, textAlign: { xs: embeddedMode ? 'left' : 'center', sm: 'left' }, fontSize: embeddedMode ? undefined : { xs: '1.5rem', sm: '2.125rem' } }}>
          {titleText}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, width: { xs: '100%', sm: 'auto' }, justifyContent: { xs: 'center', sm: 'flex-end' }, flexDirection: { xs: 'column', sm: 'row' } }}>
          <TextField
            size="small"
            placeholder="Search tags..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon color="action" />
                </InputAdornment>
              ),
            }}
            sx={{ bgcolor: 'background.paper', borderRadius: 1, width: { xs: '100%', sm: 240 } }}
          />
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpen()} sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 600, width: { xs: '100%', sm: 'auto' } }}>
            Add Tag
          </Button>
        </Box>
      </Box>

      {loadError ? (
        <Typography variant="body2" color="error" sx={{ mb: 1 }}>
          {loadError}
        </Typography>
      ) : null}

      {isLoading ? (
        <Card sx={{ mt: embeddedMode ? 0 : { xs: 10, sm: 7 }, width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <List sx={{ py: 0 }}>
              {[1, 2, 3, 4, 5].map((item, index) => (
                <React.Fragment key={`skeleton-${item}`}>
                  <ListItem sx={{ py: compactRows ? 0.5 : 1, px: compactRows ? 1.25 : 2 }}>
                    <ListItemAvatar>
                      <Skeleton variant="circular" width={compactRows ? 30 : 40} height={compactRows ? 30 : 40} />
                    </ListItemAvatar>
                    <ListItemText
                      primary={<Skeleton variant="text" width="40%" height={24} sx={{ mb: 0.5 }} />}
                      secondary={<Skeleton variant="text" width="20%" height={16} />}
                    />
                  </ListItem>
                  {index < 4 && <Divider variant="inset" component="li" />}
                </React.Fragment>
              ))}
            </List>
          </CardContent>
        </Card>
      ) : visibleTags.length > 0 ? (
        <Card sx={{ mt: embeddedMode ? 0 : { xs: 10, sm: 7 }, width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <List sx={{ py: 0 }}>
              {visibleTags.map((tag, index) => {
                const count = passwords.filter((p) => passwordHasTag(p, tag)).length
                return (
                  <React.Fragment key={tag._id || tag.id}>
                    <ListItem
                      secondaryAction={
                        <Box>
                          <IconButton size={compactRows ? 'small' : 'medium'} onClick={() => handleOpen(tag)} sx={{ color: 'primary.main', mr: compactRows ? 0.5 : 1 }}>
                            <EditIcon />
                          </IconButton>
                          <IconButton size={compactRows ? 'small' : 'medium'} onClick={() => handleDelete(tag)} sx={{ color: 'error.main' }}>
                            <DeleteIcon />
                          </IconButton>
                        </Box>
                      }
                      sx={{ py: compactRows ? 0.5 : 1, px: compactRows ? 1.25 : 2, '&:hover': { bgcolor: 'action.hover' } }}
                    >
                      <ListItemAvatar>
                        <Avatar sx={{ width: compactRows ? 30 : 40, height: compactRows ? 30 : 40, bgcolor: (theme) => alpha(theme.palette.warning.main, 0.1), color: 'warning.main' }}>
                          <LocalOfferIcon sx={{ fontSize: compactRows ? 18 : 24 }} />
                        </Avatar>
                      </ListItemAvatar>
                      <ListItemText
                        primary={<Typography variant={compactRows ? 'body1' : 'subtitle1'} fontWeight={600}>{tag.title}</Typography>}
                        secondary={<Typography variant={compactRows ? 'caption' : 'body2'} color="text.secondary">{count} items</Typography>}
                      />
                    </ListItem>
                    {index < visibleTags.length - 1 && <Divider variant="inset" component="li" />}
                  </React.Fragment>
                )
              })}
            </List>
          </CardContent>
        </Card>
      ) : (
        <Box sx={{ mt: contentTopSpace, p: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <CachedSvg src={tagSvg} sx={{ width: 150, height: 150, mb: 2 }} alt="No tags" />
          <Typography color="text.secondary">No tags found</Typography>
        </Box>
      )}

      {tagsPerPage && filteredTags.length > tagsPerPage ? (
        <Box sx={{ mt: 1, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 1 }}>
          <Typography variant="caption" color="text.secondary">
            Page {tagPage} of {tagTotalPages}
          </Typography>
          <Button
            size="small"
            variant="outlined"
            disabled={tagPage <= 1}
            onClick={() => setTagPage((prev) => Math.max(1, prev - 1))}
          >
            Previous
          </Button>
          <Button
            size="small"
            variant="contained"
            disabled={tagPage >= tagTotalPages}
            onClick={() => setTagPage((prev) => Math.min(tagTotalPages, prev + 1))}
          >
            Next
          </Button>
        </Box>
      ) : null}

      <Dialog open={open} onClose={handleDialogClose} fullWidth maxWidth="sm">
        <DialogTitle sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', display: 'flex', alignItems: 'center', gap: 1 }}>
          <LocalOfferIcon />
          {currentTag ? 'Edit Tag' : 'Add Tag'}
        </DialogTitle>
        <DialogContent>
          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Tag Name</Typography>
            <TextField
              autoFocus
              placeholder="e.g. Personal, Work"
              type="text"
              fullWidth
              variant="outlined"
              size="small"
              value={tagName}
              onChange={(e) => setTagName(e.target.value)}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={handleClose} color="inherit" disabled={isSubmitting}>Cancel</Button>
          <Button onClick={handleSave} variant="contained" disabled={!tagName.trim() || isSubmitting}>
            {isSubmitting ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmDeleteOpen} onClose={closeDeleteDialog} fullWidth maxWidth="xs">
        <DialogTitle sx={{ bgcolor: 'error.main', color: 'error.contrastText', display: 'flex', alignItems: 'center', gap: 1 }}>
          <DeleteIcon />
          Delete Tag
        </DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mt: 2, color: 'text.primary' }}>
            Are you sure you want to delete
            {pendingDeleteTag ? ` "${pendingDeleteTag.title}"` : ' this tag'}?
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={closeDeleteDialog} color="inherit">Cancel</Button>
          <Button onClick={confirmDeleteTag} color="error" variant="contained" autoFocus>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default Managetags