import React from 'react'
import { alpha } from '@mui/material/styles'
import Box from '@mui/material/Box'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import Avatar from '@mui/material/Avatar'
import Divider from '@mui/material/Divider'
import Typography from '@mui/material/Typography'
import IconButton from '@mui/material/IconButton'
import FolderIcon from '@mui/icons-material/Folder'
import EditIcon from '@mui/icons-material/Edit'
import DeleteIcon from '@mui/icons-material/Delete'
import ShareIcon from '@mui/icons-material/Share'
import GroupIcon from '@mui/icons-material/Group'
import MoreVertIcon from '@mui/icons-material/MoreVert'

const FolderList = ({ folders = [], onFolderClick, onEdit, onDelete, onShare, onManageAccess, compactRows = false, canManageFolder, isOffline = false }) => {
  const safeFolders = Array.isArray(folders) ? folders : []
  const [expandedActionsFolderId, setExpandedActionsFolderId] = React.useState(null)

  const formatExactDateTime = (value) => {
    if (!value) return ''
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) return ''
    const day = String(parsed.getDate()).padStart(2, '0')
    const month = String(parsed.getMonth() + 1).padStart(2, '0')
    const year = String(parsed.getFullYear())
    const hours = String(parsed.getHours()).padStart(2, '0')
    const minutes = String(parsed.getMinutes()).padStart(2, '0')
    const seconds = String(parsed.getSeconds()).padStart(2, '0')
    return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`
  }

  const getSecondaryText = (folder) => {
    const subfolderCount = Number(folder?.subfolderCount || 0)
    const passwordCount = Number(folder?.passwordCount || 0)
    const expiryLabel = formatExactDateTime(folder?.shareExpiryAt)
    if (subfolderCount === 0 && passwordCount === 0) {
      return expiryLabel ? `Empty folder • Expires ${expiryLabel}` : 'Empty folder'
    }
    const base = `${subfolderCount} subfolder${subfolderCount !== 1 ? 's' : ''} • ${passwordCount} password${passwordCount !== 1 ? 's' : ''}`
    return expiryLabel ? `${base} • Expires ${expiryLabel}` : base
  }

  return (
    <List sx={{ py: 0, mt: 1 }}>
      {safeFolders.map((folder, index) => (
        <React.Fragment key={folder.id}>
          {(() => {
            const canManage = typeof canManageFolder === 'function' ? Boolean(canManageFolder(folder)) : true
            const hasActions = canManage && (typeof onManageAccess === 'function' || typeof onShare === 'function' || typeof onEdit === 'function' || typeof onDelete === 'function')
            const isActionsExpanded = String(expandedActionsFolderId || '') === String(folder.id || '')
            return (
          <ListItem 
            sx={{ 
              py: compactRows ? 0.5 : 1,
              px: compactRows ? 1.25 : 3,
              '&:hover': { bgcolor: 'action.hover', cursor: 'pointer' },
              transition: 'background-color 0.2s'
            }}
            onClick={() => {
              if (typeof onFolderClick === 'function') onFolderClick(folder)
            }}
            secondaryAction={
              hasActions ? (
                <Box sx={{ display: 'flex', alignItems: 'center' }}>
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: { xs: 0.35, sm: compactRows ? 0.35 : 0.55 },
                      overflow: 'hidden',
                      maxWidth: isActionsExpanded ? 220 : 0,
                      opacity: isActionsExpanded ? 1 : 0,
                      transform: isActionsExpanded ? 'translateX(0)' : 'translateX(20px)',
                      transition: 'max-width 240ms ease, opacity 220ms ease, transform 240ms ease',
                      pointerEvents: isActionsExpanded ? 'auto' : 'none'
                    }}
                  >
                      {typeof onShare === 'function' ? (
                        <IconButton
                          size={compactRows ? 'small' : 'medium'}
                          disabled={isOffline}
                          onClick={(e) => {
                            e.stopPropagation()
                            if (isOffline) return
                            onShare(folder)
                            setExpandedActionsFolderId(null)
                          }}
                          sx={{ color: 'info.main', p: { xs: 0.7, sm: compactRows ? 0.7 : 1 } }}
                        >
                          <ShareIcon />
                        </IconButton>
                      ) : null}
                      {typeof onManageAccess === 'function' ? (
                        <IconButton
                          size={compactRows ? 'small' : 'medium'}
                          disabled={isOffline}
                          onClick={(e) => {
                            e.stopPropagation()
                            if (isOffline) return
                            onManageAccess(folder)
                            setExpandedActionsFolderId(null)
                          }}
                          sx={{ color: 'primary.main', p: { xs: 0.7, sm: compactRows ? 0.7 : 1 } }}
                        >
                          <GroupIcon />
                        </IconButton>
                      ) : null}
                      {typeof onEdit === 'function' ? (
                        <IconButton
                          size={compactRows ? 'small' : 'medium'}
                          disabled={isOffline}
                          onClick={(e) => {
                            e.stopPropagation()
                            if (isOffline) return
                            onEdit(folder.id)
                            setExpandedActionsFolderId(null)
                          }}
                          sx={{ color: 'primary.main', p: { xs: 0.7, sm: compactRows ? 0.7 : 1 } }}
                        >
                          <EditIcon />
                        </IconButton>
                      ) : null}
                      {typeof onDelete === 'function' ? (
                        <IconButton
                          size={compactRows ? 'small' : 'medium'}
                          disabled={isOffline}
                          onClick={(e) => {
                            e.stopPropagation()
                            if (isOffline) return
                            onDelete(folder.id)
                            setExpandedActionsFolderId(null)
                          }}
                          sx={{ color: 'error.main', p: { xs: 0.7, sm: compactRows ? 0.7 : 1 } }}
                        >
                          <DeleteIcon />
                        </IconButton>
                      ) : null}
                  </Box>

                  <IconButton
                    size={compactRows ? 'small' : 'medium'}
                    disabled={isOffline}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (isOffline) return
                      setExpandedActionsFolderId((prev) => String(prev || '') === String(folder.id || '') ? null : String(folder.id || ''))
                    }}
                    sx={{ color: isActionsExpanded ? 'primary.main' : 'text.secondary', ml: compactRows ? 0.25 : 0.5 }}
                  >
                    <MoreVertIcon />
                  </IconButton>
                </Box>
              ) : null
            }
          >
            <ListItemAvatar>
              <Avatar sx={{ bgcolor: (theme) => alpha(theme.palette.success.main, 0.1), color: 'success.main', width: compactRows ? 30 : 40, height: compactRows ? 30 : 40 }}>
                <FolderIcon sx={{ fontSize: compactRows ? 18 : 20 }} />
              </Avatar>
            </ListItemAvatar>
            <ListItemText 
              primary={<Typography variant={compactRows ? 'body1' : 'subtitle1'} sx={{ fontWeight: 600, color: 'text.primary' }}>{folder.title}</Typography>} 
              secondary={<Typography variant={compactRows ? 'caption' : 'body2'} sx={{ color: 'text.secondary' }}>{getSecondaryText(folder)}</Typography>} 
            />
          </ListItem>
            )
          })()}
          {index < safeFolders.length - 1 && <Divider component="li" variant="inset" />}
        </React.Fragment>
      ))}
    </List>
  )
}

export default FolderList
