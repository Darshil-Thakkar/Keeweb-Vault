import React, { useMemo } from 'react'
import { alpha } from '@mui/material/styles'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import Avatar from '@mui/material/Avatar'
import Divider from '@mui/material/Divider'
import Typography from '@mui/material/Typography'
import Checkbox from '@mui/material/Checkbox'
import useMediaQuery from '@mui/material/useMediaQuery'
import { getIcon } from '../utils/iconUtils'

const PasswordList = ({ passwords, onPasswordClick, selectable = false, selectedIds = [], onToggleSelect }) => {
  const isMobile = useMediaQuery((theme) => theme.breakpoints.down('sm'))
  const longPressTimerRef = React.useRef(null)
  const longPressMetaRef = React.useRef({ triggered: false, itemId: '' })

  const safePasswords = useMemo(
    () => (Array.isArray(passwords) ? passwords.filter((item) => item && typeof item === 'object') : []),
    [passwords]
  )

  const selectedIdSet = useMemo(() => new Set((selectedIds || []).map((id) => String(id))), [selectedIds])
  const mobileLongPressSelection = selectable && isMobile
  const hasSelection = selectedIdSet.size > 0

  React.useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current)
      }
    }
  }, [])

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  const handleRowTouchStart = (itemId, isChecked) => {
    if (!mobileLongPressSelection) return
    clearLongPressTimer()
    longPressMetaRef.current = { triggered: false, itemId: String(itemId) }
    longPressTimerRef.current = setTimeout(() => {
      longPressMetaRef.current = { triggered: true, itemId: String(itemId) }
      if (onToggleSelect) {
        onToggleSelect(itemId, !isChecked)
      }
    }, 420)
  }

  const handleRowTouchEnd = () => {
    clearLongPressTimer()
  }

  const handleRowClick = (pwd, itemId, isChecked) => {
    if (mobileLongPressSelection) {
      const lastLongPress = longPressMetaRef.current
      if (lastLongPress.triggered && String(lastLongPress.itemId) === String(itemId)) {
        longPressMetaRef.current = { triggered: false, itemId: '' }
        return
      }

      if (hasSelection) {
        if (onToggleSelect) onToggleSelect(itemId, !isChecked)
        return
      }
    }

    onPasswordClick(pwd)
  }

  const sortedPasswords = useMemo(() => {
    return [...safePasswords].sort((a, b) => {
      const dateA = new Date(a.updatedAt || a.createdAt || 0)
      const dateB = new Date(b.updatedAt || b.createdAt || 0)
      return dateB - dateA
    })
  }, [safePasswords])

  return (
    <List sx={{ py: 0 }}>
      {sortedPasswords.map((pwd, index) => (
        <React.Fragment key={pwd._id || pwd.id || `pwd-${index}`}>
          {(() => {
            const itemId = String(pwd._id || pwd.id)
            const isChecked = selectedIdSet.has(itemId)
            const safeTitle = String(pwd.title || 'Untitled')
            const safeUsername = String(pwd.username || '')
            return (
          <ListItem 
            sx={{ 
              py: 0.5, 
              px: 3, 
              bgcolor: isChecked ? (theme) => alpha(theme.palette.primary.main, 0.14) : 'transparent',
              borderLeft: isChecked ? '3px solid' : '3px solid transparent',
              borderLeftColor: isChecked ? 'primary.main' : 'transparent',
              '&:hover': {
                bgcolor: isChecked
                  ? (theme) => alpha(theme.palette.primary.main, 0.2)
                  : 'action.hover',
                cursor: 'pointer'
              },
              transition: 'background-color 0.2s',
              '& .row-select': {
                opacity: isChecked ? 1 : 0,
                transition: 'opacity 0.2s'
              },
              '&:hover .row-select': {
                opacity: 1
              }
            }}
            onClick={() => handleRowClick(pwd, itemId, isChecked)}
            onTouchStart={() => handleRowTouchStart(itemId, isChecked)}
            onTouchEnd={handleRowTouchEnd}
            onTouchCancel={handleRowTouchEnd}
            onTouchMove={handleRowTouchEnd}
            secondaryAction={
              selectable && !mobileLongPressSelection ? (
                <Checkbox
                  className="row-select"
                  edge="end"
                  checked={isChecked}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onToggleSelect && onToggleSelect(itemId, e.target.checked)}
                />
              ) : null
            }
          >
            <ListItemAvatar>
              <Avatar sx={{ bgcolor: (theme) => alpha(theme.palette.primary.main, 0.1), color: pwd.color || 'primary.main', width: 40, height: 40 }}>
                {getIcon(pwd.icon, { fontSize: 'small' })}
              </Avatar>
            </ListItemAvatar>
            <ListItemText 
              primary={<Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'text.primary' }}>{safeTitle}</Typography>} 
              secondary={<Typography variant="body2" sx={{ color: 'text.secondary' }}>{safeUsername}</Typography>} 
            />
          </ListItem>
            )
          })()}
          {index < sortedPasswords.length - 1 && <Divider component="li" variant="inset" />}
        </React.Fragment>
      ))}
    </List>
  )
}

export default PasswordList
