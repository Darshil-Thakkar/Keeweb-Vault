import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useLocation } from 'react-router-dom';
import { alpha } from '@mui/material/styles'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Tabs from '@mui/material/Tabs'
import Tab from '@mui/material/Tab'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import Avatar from '@mui/material/Avatar'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Divider from '@mui/material/Divider'
import EditIcon from '@mui/icons-material/Edit'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import WarningIcon from '@mui/icons-material/Warning'
import ErrorIcon from '@mui/icons-material/Error'
import PasswordForm from './passwordform'
import PasswordDetailsDrawer from './passworddetailsdrawer'
import { usePasswords } from '../context/usePasswords'
import { useAuth } from '../context/AuthContext'
import { formatDate, checkPasswordValidity } from '../utils/dateUtils'
import { getIcon } from '../utils/iconUtils'

const DisplayValidity = () => {
  const { passwords = [], fetchPasswords, sharePasswordEntry } = usePasswords() || {}
  const { userId } = useAuth()
  const location = useLocation()
  const [value, setValue] = useState(location.state?.initialTab || 0)
  const [editOpen, setEditOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [selectedPasswordId, setSelectedPasswordId] = useState(null)

  useEffect(() => {
    const requestedTab = Number(location.state?.initialTab)
    if (Number.isInteger(requestedTab) && requestedTab >= 0 && requestedTab <= 2) {
      setValue(requestedTab)
    }
  }, [location.state?.initialTab])

  const ownedPasswords = useMemo(() => {
    return passwords.filter((password) => {
      const ownerId = String(password?.userId || '').trim()
      if (!ownerId) return true
      return ownerId === String(userId || '')
    })
  }, [passwords, userId])

  const selectedPassword = useMemo(() => {
    if (!selectedPasswordId) return null
    return ownedPasswords.find((p) => (p._id || p.id) === selectedPasswordId) || null
  }, [ownedPasswords, selectedPasswordId])

  const handleChange = (event, newValue) => {
    setValue(newValue)
  }



  const handleEdit = (e, password) => {
    e.stopPropagation()
    setSelectedPasswordId(password._id || password.id)
    setEditOpen(true)
  }

  const handlePasswordClick = (password) => {
    setSelectedPasswordId(password._id || password.id)
    setDetailsOpen(true)
  }

  const handlePasswordSaved = useCallback((updatedPassword) => {
    const updatedId = updatedPassword?._id || updatedPassword?.id
    if (updatedId) {
      setSelectedPasswordId(updatedId)
    }
    if (fetchPasswords) {
      fetchPasswords()
    }
  }, [fetchPasswords])

  const handleShare = async (id, payload) => {
    if (typeof sharePasswordEntry !== 'function') {
      return { success: false, message: 'Share service unavailable.' }
    }
    return sharePasswordEntry(id, payload)
  }

  const filteredPasswords = ownedPasswords.filter(p => {
    const category = checkPasswordValidity(p.expires)
    if (value === 0) return category === 'valid'
    if (value === 1) return category === 'expiring'
    if (value === 2) return category === 'expired'
    return false
  })

  return (
    <Box sx={{ width: '100%', p: { xs: 2, sm: 3 }, bgcolor: 'background.default', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
       <Typography variant="h4" sx={{ mb: 1.5, fontWeight: 'bold', color: 'text.primary', width: '100%', textAlign: 'left', fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>
        Password Validity
      </Typography>
      
      <Box sx={{ width: '100%', mb: 3 }}>
        <Tabs 
          value={value} 
          onChange={handleChange} 
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{ 
            bgcolor: 'background.paper', 
            borderRadius: 2,
            boxShadow: '0 2px 10px rgba(0,0,0,0.05)'
          }}
        >
          <Tab icon={<CheckCircleIcon color="success" />} iconPosition="start" label="Valid" />
          <Tab icon={<WarningIcon color="warning" />} iconPosition="start" label="Expiring Soon" />
          <Tab icon={<ErrorIcon color="error" />} iconPosition="start" label="Expired" />
        </Tabs>
      </Box>

      <Card sx={{ width: '100%', borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden', mt: 1 }}>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          {filteredPasswords.length > 0 ? (
            <List sx={{ py: 0 }}>
              {filteredPasswords.map((pwd, index) => (
                <React.Fragment key={pwd._id || pwd.id}>
                  <ListItem
                    secondaryAction={
                      <Button 
                        variant="outlined" 
                        size="small" 
                        startIcon={<EditIcon />}
                        onClick={(e) => handleEdit(e, pwd)}
                      >
                        Change
                      </Button>
                    }
                    sx={{ py: 0.5, px: 3, '&:hover': { bgcolor: 'action.hover', cursor: 'pointer' } }}
                    onClick={() => handlePasswordClick(pwd)}
                  >
                    <ListItemAvatar>
                      <Avatar sx={{ bgcolor: (theme) => alpha(theme.palette.primary.main, 0.1), color: pwd.color || 'primary.main', width: 32, height: 32 }}>
                        {getIcon(pwd.icon, { fontSize: 'small' })}
                      </Avatar>
                    </ListItemAvatar>
                    <ListItemText
                      primary={<Typography variant="subtitle1" fontWeight={600}>{pwd.title}</Typography>}
                      secondary={
                        <Box component="span" sx={{ display: 'flex', flexDirection: 'column' }}>
                          <Typography component="span" variant="body2" color="text.secondary">{pwd.username}</Typography>
                          <Typography component="span" variant="caption" color={value === 0 ? 'success.main' : value === 1 ? 'warning.main' : 'error.main'}>
                            Expires: {formatDate(pwd.expires)}
                          </Typography>
                        </Box>
                      }
                    />
                  </ListItem>
                  {index < filteredPasswords.length - 1 && <Divider variant="inset" component="li" />}
                </React.Fragment>
              ))}
            </List>
          ) : (
             <Box sx={{ p: 4, textAlign: 'center' }}>
              <Typography color="text.secondary">No passwords found in this category</Typography>
            </Box>
          )}
        </CardContent>
      </Card>

      <PasswordForm
        open={editOpen}
        handleClose={() => setEditOpen(false)}
        initialData={selectedPassword}
        onSuccess={handlePasswordSaved}
      />

      <PasswordDetailsDrawer
        open={detailsOpen}
        onClose={() => {
          setDetailsOpen(false)
          setSelectedPasswordId(null)
        }}
        password={selectedPassword}
        onShare={handleShare}
        onUpdate={handlePasswordSaved}
      />
    </Box>
  )
}

export default DisplayValidity