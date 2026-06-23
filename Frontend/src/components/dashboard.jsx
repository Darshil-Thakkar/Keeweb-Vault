import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext';
import { alpha } from '@mui/material/styles'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Divider from '@mui/material/Divider'
import ListItemAvatar from '@mui/material/ListItemAvatar'
import Avatar from '@mui/material/Avatar'
import FolderIcon from '@mui/icons-material/Folder'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import CircularProgress from '@mui/material/CircularProgress'
import Chip from '@mui/material/Chip'
import Skeleton from '@mui/material/Skeleton'
import Stack from '@mui/material/Stack'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import WarningIcon from '@mui/icons-material/Warning'
import ErrorIcon from '@mui/icons-material/Error'
import PeopleAltIcon from '@mui/icons-material/PeopleAlt'
import QueryStatsIcon from '@mui/icons-material/QueryStats'
import PersonOffIcon from '@mui/icons-material/PersonOff'
import DeleteForeverIcon from '@mui/icons-material/DeleteForever'
import TimelineIcon from '@mui/icons-material/Timeline'
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts'
import GroupsIcon from '@mui/icons-material/Groups'
import PasswordDetailsDrawer from './passworddetailsdrawer'
import { usePasswords } from '../context/usePasswords'
import { useFolders } from '../context/FolderContext'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import { checkPasswordValidity } from '../utils/dateUtils'
import { getIcon } from '../utils/iconUtils'
import { useAdminAnalytics } from '../hooks/useAdminQueries'
const box = '/box.svg'
const folderSvg = '/folder.svg'

const getEntityId = (value) => {
  if (!value) return null
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return String(value._id || value.id || '') || null
}

const getPasswordFolderId = (password) => {
  if (!password) return null
  return getEntityId(password.folder)
}

const getFolderParentId = (folder) => {
  if (!folder) return null
  return getEntityId(folder.parentId)
}

const Dashboard = () => {
  const { isAdmin, apiClient, userId } = useAuth() // Use custom useAuth hook
  const navigate = useNavigate()
  const { passwords, loading: passwordsLoading, fetchPasswords, setPasswords, deletePassword, sharePasswordEntry } = usePasswords() || { passwords: [], loading: true, setPasswords: () => {}, deletePassword: async () => false, sharePasswordEntry: async () => ({ success: false }) }
  const { folders: contextFolders, loading: foldersLoading } = useFolders() || { folders: [], loading: true }


  const ownedPasswords = useMemo(
    () => (passwords || []).filter((p) => String(p?.userId || '') === String(userId || '')),
    [passwords, userId]
  )
  const folders = useMemo(() => {
    if (!contextFolders) return []
    const ownedFolders = contextFolders.filter((f) => String(f?.userId || '') === String(userId || ''))
    return ownedFolders.filter((f) => !getFolderParentId(f)).map(f => {
      const folderId = getEntityId(f)
      const passwordCount = ownedPasswords.filter((p) => getPasswordFolderId(p) === folderId).length
      const subfolderCount = ownedFolders.filter((sub) => getFolderParentId(sub) === folderId).length
      return {
        id: folderId,
        title: f.title,
        passwordCount,
        subfolderCount,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt
      }
    }).sort((a, b) => {
      const dateA = new Date(a.updatedAt || a.createdAt || 0)
      const dateB = new Date(b.updatedAt || b.createdAt || 0)
      return dateB - dateA
    })
  }, [contextFolders, ownedPasswords])
  const [selectedPassword, setSelectedPassword] = useState(null)
  const [validityCounts, setValidityCounts] = useState({ valid: 0, expiring: 0, expired: 0 })
  const [securityScore, setSecurityScore] = useState(0)
  const [securityBreakdown, setSecurityBreakdown] = useState({
    averageStrength: 0,
    uniqueRatio: 0,
    strongRatio: 0,
    weakRatio: 0,
    reusedCount: 0,
    averageEntropyBits: 0,
    weakCrackTimeRatio: 0
  })
  const { data: adminOverview, isLoading: adminOverviewLoading } = useAdminAnalytics(apiClient, isAdmin)
  const hasDashboardData = (ownedPasswords && ownedPasswords.length > 0) || (folders && folders.length > 0)
  const isLoading = (passwordsLoading || foldersLoading) && !hasDashboardData

  useEffect(() => {
    if (ownedPasswords.length >= 0) {
      // Calculate Validity Counts
      let valid = 0, expiring = 0, expired = 0
      
      ownedPasswords.forEach(p => {
          const status = checkPasswordValidity(p.expires)
          if (status === 'valid') valid++
          else if (status === 'expiring') expiring++
          else if (status === 'expired') expired++
      })
      setValidityCounts({ valid, expiring, expired })

      // Calculate Security Score using entropy, pattern penalties, and reuse factors.
      const timer = setTimeout(() => {
        import('../utils/passwordAssessment').then(({ calculatePortfolioPasswordScore }) => {
          calculatePortfolioPasswordScore(ownedPasswords).then(a => {
            setSecurityScore(a.score)
            setSecurityBreakdown(a.details)
          })
        })
      }, 3000) // fires 3s after mount, after dashboard is visible
      return () => clearTimeout(timer)
    }
  }, [ownedPasswords])

  useEffect(() => {
    if (selectedPassword) {
      const updated = ownedPasswords.find(p => (p._id || p.id) === (selectedPassword._id || selectedPassword.id))
      if (updated) {
        if (updated !== selectedPassword) setSelectedPassword(updated)
      } else {
        setSelectedPassword(null)
      }
    }
  }, [ownedPasswords, selectedPassword])

  const visiblePasswords = useMemo(() => {
    return [...ownedPasswords]
      .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
      .slice(0, 3)
  }, [ownedPasswords])

  const visibleFolders = useMemo(() => {
    return [...folders]
      .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
      .slice(0, 3)
  }, [folders])

  const getSecurityStatus = (score) => {
      if (score >= 85) return { text: 'Strong', color: '#2e7d32' }
      if (score >= 60) return { text: 'Medium', color: '#ed6c02' }
      return { text: 'Weak', color: '#d32f2f' }
  }
  const securityStatus = getSecurityStatus(securityScore)

  const getSecurityNarrative = (details) => {
    if (!details) return 'Add passwords to receive a full security assessment.'

    if (details.weakRatio >= 30) {
      return 'Several passwords are weak. Prioritize replacing passwords with low crack-time resistance.'
    }
    if (details.reusedCount > 0) {
      return 'Password reuse detected. Using unique passwords per account will raise your security posture quickly.'
    }
    if (details.averageEntropyBits < 55) {
      return 'Entropy is moderate. Longer passphrases with mixed character classes will improve resilience.'
    }
    return 'Your vault shows strong password hygiene with good uniqueness and crack-time resistance.'
  }

  const getFolderSecondaryText = (folder) => {
    const subfolderCount = Number(folder?.subfolderCount || 0)
    const passwordCount = Number(folder?.passwordCount || 0)
    if (subfolderCount === 0 && passwordCount === 0) {
      return 'Empty folder'
    }
    return `${subfolderCount} subfolder${subfolderCount !== 1 ? 's' : ''} • ${passwordCount} password${passwordCount !== 1 ? 's' : ''}`
  }

  const handlePasswordUpdate = (updatedPassword) => {
    if (updatedPassword && typeof updatedPassword === 'object') {
      setPasswords(prev => prev.map(p => (p._id || p.id) === (updatedPassword._id || updatedPassword.id) ? updatedPassword : p))
      setSelectedPassword(updatedPassword)
    }
  }

  const handleDelete = async (id) => {
    try {
      const success = await deletePassword(id)
      if (success) setSelectedPassword(null)
    } catch (error) {
      console.error('Error deleting password:', error)
    }
  }

  const handleShare = async (id, payload) => {
    return sharePasswordEntry(id, payload)
  }

  const adminInactiveUsers = Math.max(
    0,
    (adminOverview?.users?.total ?? 0) - (adminOverview?.users?.active ?? 0) - (adminOverview?.users?.deleted ?? 0)
  )

  return (
    <Box sx={{ p: 3, bgcolor: 'background.default', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <Typography
        variant="h4"
        sx={{
          mb: 1.25, // reduced from 2
          py: 1,    // reduced from 2
          fontWeight: 'bold',
          color: 'text.primary',
          width: '100%',
          textAlign: 'left',
          position: 'fixed',
          top: { xs: 56, sm: 64 },
          left: 0,
          right: 0,
          px: { xs: 2, sm: 3 },
          boxSizing: 'border-box',
          zIndex: (theme) => theme.zIndex.appBar - 1,
          bgcolor: 'background.default'
        }}
      >
        Dashboard
      </Typography>
      {isLoading ? (
        <Box sx={{ mt: { xs: 10, sm: 9 }, display: 'flex', flexWrap: 'wrap', gap: 3, justifyContent: 'center', width: '100%' }}>
          {isAdmin && (
            <Card sx={{ width: '100%', borderRadius: 3, p: 2, boxShadow: '0 4px 20px rgba(0,0,0,0.05)' }}>
              <Skeleton variant="text" width={200} height={32} sx={{ mb: 2 }} />
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))', lg: 'repeat(8, minmax(0, 1fr))' }, gap: 1.5 }}>
                {Array.from(new Array(8)).map((_, index) => (
                  <Skeleton key={index} variant="rounded" height={80} sx={{ borderRadius: 2 }} />
                ))}
              </Box>
            </Card>
          )}
          
          {Array.from(new Array(2)).map((_, i) => (
            <Card key={`list-skel-${i}`} sx={{ width: { xs: '100%', md: 'calc(50% - 12px)' }, borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.05)' }}>
              <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
                <Skeleton variant="text" width={150} height={32} />
              </Box>
              <Box sx={{ p: 2 }}>
                {Array.from(new Array(3)).map((_, index) => (
                  <Box key={index} sx={{ display: 'flex', alignItems: 'center', mb: index === 2 ? 0 : 2 }}>
                    <Skeleton variant="circular" width={40} height={40} sx={{ mr: 2 }} />
                    <Box sx={{ flexGrow: 1 }}>
                      <Skeleton variant="text" width="60%" height={20} />
                      <Skeleton variant="text" width="40%" height={16} />
                    </Box>
                  </Box>
                ))}
              </Box>
            </Card>
          ))}

          <Card sx={{ width: { xs: '100%', md: 'calc(50% - 12px)' }, borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.05)' }}>
            <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
              <Skeleton variant="text" width={240} height={32} />
            </Box>
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 4 }}>
              <Skeleton variant="circular" width={150} height={150} sx={{ mb: 3 }} />
              <Skeleton variant="text" width="40%" height={32} sx={{ mb: 2 }} />
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'center', maxWidth: 460 }}>
                {Array.from(new Array(6)).map((_, i) => (
                  <Skeleton key={i} variant="rounded" width={80} height={24} sx={{ borderRadius: 4 }} />
                ))}
              </Box>
            </Box>
          </Card>

          <Card sx={{ width: { xs: '100%', md: 'calc(50% - 12px)' }, borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.05)' }}>
            <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
              <Skeleton variant="text" width={180} height={32} />
            </Box>
            <Box sx={{ p: 3 }}>
              {Array.from(new Array(3)).map((_, index) => (
                <Box key={index} sx={{ display: 'flex', alignItems: 'center', mb: index === 2 ? 0 : 3 }}>
                  <Skeleton variant="circular" width={24} height={24} sx={{ mr: 2 }} />
                  <Box sx={{ flexGrow: 1 }}>
                    <Skeleton variant="text" width="50%" height={24} />
                    <Skeleton variant="text" width="30%" height={16} />
                  </Box>
                  <Skeleton variant="rounded" width={30} height={24} />
                </Box>
              ))}
            </Box>
          </Card>
        </Box>
      ) : (
        <Box sx={{ mt: { xs: 10, sm: 9 }, display: 'flex', flexWrap: 'wrap', gap: 3, justifyContent: 'center', width: '100%' }}>
        {isAdmin ? (
          <Card
            sx={{
              width: '100%',
              borderRadius: 3,
              overflow: 'hidden',
              border: '1px solid',
              borderColor: (theme) => alpha(theme.palette.primary.main, 0.18),
              background: (theme) => `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.08)} 0%, ${alpha(theme.palette.background.paper, 1)} 100%)`,
              color: 'text.primary',
              boxShadow: '0 10px 24px rgba(25,118,210,0.10)'
            }}
          >
            <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ xs: 'flex-start', md: 'center' }} justifyContent="space-between">
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                    <ManageAccountsIcon color="primary" />
                    <Typography variant="h6" sx={{ fontWeight: 700, color: 'primary.main' }}>Admin Quick Actions</Typography>
                    <Chip size="small" label="Admin" color="primary" sx={{ fontWeight: 700 }} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    Live operational metrics and quick actions from dashboard.
                  </Typography>
                </Box>
              </Stack>

              <Box sx={{ mt: 2 }}>
                {adminOverviewLoading ? (
                  <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
                    <CircularProgress size={24} />
                  </Box>
                ) : (
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: {
                        xs: 'repeat(2, minmax(0, 1fr))',
                        sm: 'repeat(3, minmax(0, 1fr))',
                        md: 'repeat(4, minmax(0, 1fr))',
                        lg: 'repeat(8, minmax(0, 1fr))'
                      },
                      gap: 1.5,
                      width: '100%'
                    }}
                  >
                    <Paper onClick={() => navigate('/secure/admin/insights/totalUsers')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.primary.main, 0.16), bgcolor: (theme) => alpha(theme.palette.primary.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'primary.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><PeopleAltIcon fontSize="small" color="primary" /><Typography variant="caption" color="text.secondary">Total Users</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{adminOverview?.users?.total ?? 0}</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/insights/activeUsers')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.success.main, 0.16), bgcolor: (theme) => alpha(theme.palette.success.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'success.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><ManageAccountsIcon fontSize="small" color="success" /><Typography variant="caption" color="text.secondary">Active Users</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{adminOverview?.users?.active ?? 0}</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/insights/activeAdmins')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.secondary.main, 0.16), bgcolor: (theme) => alpha(theme.palette.secondary.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'secondary.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><QueryStatsIcon fontSize="small" color="secondary" /><Typography variant="caption" color="text.secondary">Active Admins</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{adminOverview?.users?.activeAdmins ?? 0}</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/insights/inactiveUsers')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.info.main, 0.16), bgcolor: (theme) => alpha(theme.palette.info.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'info.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><PersonOffIcon fontSize="small" color="info" /><Typography variant="caption" color="text.secondary">Inactive Users</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{adminInactiveUsers}</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/insights/deletedUsers')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.error.main, 0.16), bgcolor: (theme) => alpha(theme.palette.error.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'error.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><DeleteForeverIcon fontSize="small" color="error" /><Typography variant="caption" color="text.secondary">Deleted Users</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{adminOverview?.users?.deleted ?? 0}</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/insights/auditEvents7d')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.warning.main, 0.16), bgcolor: (theme) => alpha(theme.palette.warning.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'warning.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><TimelineIcon fontSize="small" color="warning" /><Typography variant="caption" color="text.secondary">Audit Events (7d)</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>{adminOverview?.audit?.events7d ?? 0}</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/manage-users')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.primary.main, 0.16), bgcolor: (theme) => alpha(theme.palette.primary.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'primary.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><ManageAccountsIcon fontSize="small" color="warning" /><Typography variant="caption" color="text.secondary">Manage Users</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>Open</Typography>
                    </Paper>
                    <Paper onClick={() => navigate('/secure/admin/manage-teams')} variant="outlined" sx={{ p: 1.5, width: '100%', borderRadius: 2, cursor: 'pointer', borderColor: (theme) => alpha(theme.palette.info.main, 0.16), bgcolor: (theme) => alpha(theme.palette.info.main, 0.06), color: 'text.primary', transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 3, borderColor: 'info.main' } }}>
                      <Stack direction="row" spacing={1} alignItems="center"><GroupsIcon fontSize="small" color="info" /><Typography variant="caption" color="text.secondary">Manage Teams</Typography></Stack>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>Open</Typography>
                    </Paper>
                  </Box>
                )}
              </Box>
            </CardContent>
          </Card>
        ) : null}
        <Card sx={{ 
          boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
          width: {
            xs: '100%',
            md: 'calc(50% - 12px)',
          },
          borderRadius: 3,
          transition: 'transform 0.2s, box-shadow 0.2s',
          display: 'flex', flexDirection: 'column',
          '&:hover': {
            transform: 'translateY(-4px)',
            boxShadow: '0 12px 24px rgba(0,0,0,0.15)'
          }
        }}>
          <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: 'text.primary' }}>
              Your Passwords
            </Typography>
          </Box>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 }, flexGrow: 1 }}>
            <List sx={{ py: 0, maxHeight: 300, overflow: 'auto' }}>
              {visiblePasswords.length > 0 ? visiblePasswords.map((pwd, index) => (
                <React.Fragment key={pwd._id || pwd.id}>
                  <ListItem 
                    sx={{ py: 1.5, px: 3, '&:hover': { bgcolor: 'action.hover', cursor: 'pointer' }, transition: 'background-color 0.2s' }}
                    onClick={() => setSelectedPassword(pwd)}
                  >
                    <ListItemAvatar>
                      <Avatar sx={{ bgcolor: (theme) => alpha(theme.palette.primary.main, 0.1), color: pwd.color || 'primary.main', width: 40, height: 40 }}>
                        {getIcon(pwd.icon, { fontSize: 'small' })}
                      </Avatar>
                    </ListItemAvatar>
                    <ListItemText 
                      primary={<Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'text.primary' }}>{pwd.title}</Typography>} 
                      secondary={<Typography variant="body2" sx={{ color: 'text.secondary' }}>{pwd.username}</Typography>} 
                    />
                  </ListItem>
                  {index < visiblePasswords.length - 1 && <Divider component="li" variant="inset" />}
                </React.Fragment>
              )) : (
                <Box sx={{ p: 3, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <Box component="img" src={box} sx={{ width: 150, height: 150, mb: 2 }} alt="No passwords" />
                  <Typography color="text.secondary">No passwords yet</Typography>
                </Box>
              )}
            </List>
          </CardContent>
          <Box sx={{ p: 1.5, display: 'flex', justifyContent: 'center', borderTop: 1, borderColor: 'divider' }}>
            <Button 
              variant="text" 
              size="small" 
              endIcon={<ArrowForwardIcon />} 
              sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 2 }}
              onClick={() => navigate('/secure/passwords')}
            >
              View All
            </Button>
          </Box>
        </Card>

        <Card sx={{ 
          boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
          width: {
            xs: '100%',
            md: 'calc(50% - 12px)',
          },
          borderRadius: 3,
          transition: 'transform 0.2s, box-shadow 0.2s',
          display: 'flex', flexDirection: 'column',
          '&:hover': {
            transform: 'translateY(-4px)',
            boxShadow: '0 12px 24px rgba(0,0,0,0.15)'
          }
        }}>
          <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: 'text.primary' }}>
              Your Folders
            </Typography>
          </Box>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 }, flexGrow: 1 }}>
            <List sx={{ py: 0, maxHeight: 300, overflow: 'auto' }}>
              {visibleFolders.length > 0 ? visibleFolders.map((folder, index) => (
                <React.Fragment key={folder.id}>
                  <ListItem 
                    sx={{ py: 1.5, px: 3, '&:hover': { bgcolor: 'action.hover', cursor: 'pointer' }, transition: 'background-color 0.2s' }}
                    onClick={() => navigate('/secure/folders', { state: { folderId: folder.id } })}
                  >
                    <ListItemAvatar>
                      <Avatar sx={{ bgcolor: (theme) => alpha(theme.palette.success.main, 0.1), color: 'success.main', width: 40, height: 40 }}>
                        <FolderIcon fontSize="small" />
                      </Avatar>
                    </ListItemAvatar>
                    <ListItemText 
                      primary={<Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'text.primary' }}>{folder.title}</Typography>} 
                      secondary={<Typography variant="body2" sx={{ color: 'text.secondary' }}>{getFolderSecondaryText(folder)}</Typography>} 
                    />
                  </ListItem>
                  {index < visibleFolders.length - 1 && <Divider component="li" variant="inset" />}
                </React.Fragment>
              )) : (
                <Box sx={{ p: 3, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <Box component="img" src={folderSvg} sx={{ width: 150, height: 150, mb: 2 }} alt="No folders" />
                  <Typography color="text.secondary">No folders yet</Typography>
                </Box>
              )}
            </List>
          </CardContent>
          <Box sx={{ p: 1.5, display: 'flex', justifyContent: 'center', borderTop: 1, borderColor: 'divider' }}>
            <Button variant="text" size="small" endIcon={<ArrowForwardIcon />} sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 2 }} onClick={() => navigate('/secure/folders')}>View All</Button>
          </Box>
        </Card>

        <Card sx={{ 
          boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
          width: {
            xs: '100%',
            md: 'calc(50% - 12px)',
          },
          borderRadius: 3,
          transition: 'transform 0.2s, box-shadow 0.2s',
          '&:hover': {
            transform: 'translateY(-4px)',
            boxShadow: '0 12px 24px rgba(0,0,0,0.15)'
          }
        }}>
          <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: 'text.primary' }}>
              Password Assessment Score
            </Typography>
          </Box>
          <CardContent sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 4 }}>
            <Box sx={{ position: 'relative', display: 'inline-flex' }}>
              <CircularProgress
                variant="determinate"
                sx={{ color: 'action.disabledBackground' }}
                size={150}
                thickness={4}
                value={100}
              />
              <CircularProgress
                variant="determinate"
                value={securityScore}
                size={150}
                thickness={4}
                sx={{
                  color: securityStatus.color,
                  position: 'absolute',
                  left: 0,
                }}
              />
              <Box
                sx={{
                  top: 0,
                  left: 0,
                  bottom: 0,
                  right: 0,
                  position: 'absolute',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Typography variant="h3" component="div" sx={{ fontWeight: 700, color: 'text.primary' }}>
                  {securityScore}%
                </Typography>
              </Box>
            </Box>
            <Typography variant="h6" sx={{ mt: 3, fontWeight: 600, color: securityStatus.color }}>
              Security Status: {securityStatus.text}
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="center" sx={{ mt: 2, maxWidth: 460 }}>
              <Chip label={`Avg Strength ${securityBreakdown.averageStrength}%`} size="small" variant="outlined" />
              <Chip label={`Unique ${securityBreakdown.uniqueRatio}%`} size="small" variant="outlined" />
              <Chip label={`Strong ${securityBreakdown.strongRatio}%`} size="small" variant="outlined" />
              <Chip label={`Weak ${securityBreakdown.weakRatio}%`} size="small" variant="outlined" />
              <Chip label={`Reused ${securityBreakdown.reusedCount}`} size="small" variant="outlined" />
              <Chip label={`Entropy ~${securityBreakdown.averageEntropyBits} bits`} size="small" variant="outlined" />
            </Stack>
            <Typography variant="body2" sx={{ color: 'text.secondary', textAlign: 'center', maxWidth: 400, mt: 1 }}>
              {getSecurityNarrative(securityBreakdown)}
            </Typography>
          </CardContent>
        </Card>

        <Card sx={{ 
          boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
          width: {
            xs: '100%',
            md: 'calc(50% - 12px)',
          },
          borderRadius: 3,
          transition: 'transform 0.2s, box-shadow 0.2s',
          '&:hover': {
            transform: 'translateY(-4px)',
            boxShadow: '0 12px 24px rgba(0,0,0,0.15)'
          }
        }}>
          <Box sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: 'text.primary' }}>
              Password Validity
            </Typography>
          </Box>
          <CardContent sx={{ p: 3 }}>
            <Box 
              onClick={() => navigate('/secure/validity', { state: { initialTab: 0 } })}
              sx={{ display: 'flex', alignItems: 'center', mb: 1, p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
            >
              <CheckCircleIcon color="success" sx={{ mr: 2 }} />
              <Box sx={{ flexGrow: 1 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Valid</Typography>
                <Typography variant="body2" color="text.secondary">Passwords that are safe</Typography>
              </Box>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>{validityCounts.valid}</Typography>
            </Box>
            <Divider sx={{ my: 1 }} />
            <Box 
              onClick={() => navigate('/secure/validity', { state: { initialTab: 1 } })}
              sx={{ display: 'flex', alignItems: 'center', mb: 1, mt: 1, p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
            >
              <WarningIcon color="warning" sx={{ mr: 2 }} />
              <Box sx={{ flexGrow: 1 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Expiring Soon</Typography>
                <Typography variant="body2" color="text.secondary">Change within 7 days</Typography>
              </Box>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>{validityCounts.expiring}</Typography>
            </Box>
            <Divider sx={{ my: 1 }} />
            <Box 
              onClick={() => navigate('/secure/validity', { state: { initialTab: 2 } })}
              sx={{ display: 'flex', alignItems: 'center', mt: 1, p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
            >
              <ErrorIcon color="error" sx={{ mr: 2 }} />
              <Box sx={{ flexGrow: 1 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Expired</Typography>
                <Typography variant="body2" color="text.secondary">Change immediately</Typography>
              </Box>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>{validityCounts.expired}</Typography>
            </Box>
          </CardContent>
        </Card>
      </Box>
      )}
      {selectedPassword && (
        <PasswordDetailsDrawer
          open={Boolean(selectedPassword)}
          onClose={() => setSelectedPassword(null)}
          password={selectedPassword}
          onShare={handleShare}
          onUpdate={handlePasswordUpdate}
          onDelete={handleDelete}
        />
      )}
    </Box>
  )
}

export default Dashboard