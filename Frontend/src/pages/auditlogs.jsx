import React, { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import Stack from '@mui/material/Stack'
import FormControl from '@mui/material/FormControl'
import InputLabel from '@mui/material/InputLabel'
import Select from '@mui/material/Select'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Skeleton from '@mui/material/Skeleton'
import Alert from '@mui/material/Alert'
import Divider from '@mui/material/Divider'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import LockOutlinedIcon from '@mui/icons-material/LockOutlined'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined'
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined'
import { usePasswords } from '../context/usePasswords'

const entityTypeOptions = [
  { value: '', label: 'All Entities' },
  { value: 'password', label: 'Passwords' },
  { value: 'folder', label: 'Folders' },
  { value: 'tag', label: 'Tags' }
]

const actionOptions = [
  { value: '', label: 'All Actions' },
  { value: 'view', label: 'View' },
  { value: 'create', label: 'Create' },
  { value: 'update', label: 'Update' },
  { value: 'delete', label: 'Delete' },
  { value: 'restore', label: 'Restore' },
  { value: 'permanent_delete', label: 'Permanent Delete' }
]

const formatAction = (action = '') => {
  if (action === 'attachment_upload' || action === 'attachment_delete') {
    return 'Update'
  }
  return action.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}
const formatDateTime = (value) => {
  if (!value) return 'N/A'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return 'N/A'

  const day = String(parsed.getDate()).padStart(2, '0')
  const month = String(parsed.getMonth() + 1).padStart(2, '0')
  const year = parsed.getFullYear()
  const hours = String(parsed.getHours()).padStart(2, '0')
  const minutes = String(parsed.getMinutes()).padStart(2, '0')
  const seconds = String(parsed.getSeconds()).padStart(2, '0')

  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`
}

const getItemLabel = (log, passwordTitleMap = {}) => {
  const title = log?.metadata?.title
  if (title && typeof title === 'string' && title.trim()) {
    return title
  }

  if (log?.entityType === 'password') {
    const mappedTitle = passwordTitleMap[String(log?.entityId || '')]
    if (mappedTitle && typeof mappedTitle === 'string' && mappedTitle.trim()) {
      return mappedTitle
    }
  }

  if (log?.entityType === 'password') return 'Password item'
  if (log?.entityType === 'folder') return 'Folder item'
  if (log?.entityType === 'tag') return 'Tag item'
  return 'Item'
}

const getActorLabel = (log) => {
  if (log?.actorEmail && typeof log.actorEmail === 'string') {
    return log.actorEmail
  }
  if (log?.metadata?.actorEmail && typeof log.metadata.actorEmail === 'string') {
    return log.metadata.actorEmail
  }
  if (log?.userId && typeof log.userId === 'string') {
    return log.userId
  }
  return 'Unknown user'
}

const getIpLabel = (log) => {
  if (log?.ip && typeof log.ip === 'string') {
    return log.ip
  }
  if (log?.metadata?.ip && typeof log.metadata.ip === 'string') {
    return log.metadata.ip
  }
  return 'N/A'
}

const EntityTypeIcon = ({ entityType }) => {
  if (entityType === 'password') {
    return <LockOutlinedIcon sx={{ fontSize: 18 }} />
  }
  if (entityType === 'folder') {
    return <FolderOutlinedIcon sx={{ fontSize: 18 }} />
  }
  if (entityType === 'tag') {
    return <LocalOfferOutlinedIcon sx={{ fontSize: 18 }} />
  }
  return <DescriptionOutlinedIcon sx={{ fontSize: 18 }} />
}

const AuditLogs = ({ toggleTheme, themeMode }) => {
  const { apiClient, isLoaded, isSignedIn, user } = useAuth()
  const [logs, setLogs] = useState([])
  const { passwords } = usePasswords() || { passwords: [] }
  const [passwordTitleMap, setPasswordTitleMap] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [entityType, setEntityType] = useState('')
  const [action, setAction] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [appliedFilters, setAppliedFilters] = useState({
    entityType: '',
    action: '',
    startDate: '',
    endDate: ''
  })
  const [applyVersion, setApplyVersion] = useState(0)

  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)

  const canLoadPrevious = page > 1
  const canLoadNext = page < totalPages

  const params = useMemo(() => {
    const query = { page, limit: 25 }
    if (appliedFilters.entityType) query.entityType = appliedFilters.entityType
    if (appliedFilters.action) query.action = appliedFilters.action
    if (appliedFilters.startDate) query.startDate = appliedFilters.startDate
    if (appliedFilters.endDate) query.endDate = appliedFilters.endDate
    return query
  }, [page, appliedFilters, applyVersion])

  const fetchLogs = async () => {
    if (!isLoaded || !isSignedIn) return

    setLoading(true)
    setError('')

    try {
      const response = await apiClient.get('/api/user/audit-logs', { params })
      if (response.data?.success) {
        const items = response.data.data || []
        setLogs(items)
        setTotalPages(response.data.pagination?.totalPages || 1)
      } else {
        setError(response.data?.message || 'Failed to load audit logs')
      }
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load audit logs')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    const nextMap = {}
    passwords.forEach((item) => {
      const id = String(item?._id || '').trim()
      const title = String(item?.title || '').trim()
      if (id && title) {
        nextMap[id] = title
      }
    })
    setPasswordTitleMap(nextMap)
  }, [passwords])

  useEffect(() => {
    fetchLogs()
  }, [isLoaded, isSignedIn, params])

  const handleApplyFilters = () => {
    setAppliedFilters({ entityType, action, startDate, endDate })
    setApplyVersion((prev) => prev + 1)
    setPage(1)
  }

  const handleClearFilters = () => {
    setEntityType('')
    setAction('')
    setStartDate('')
    setEndDate('')
    setAppliedFilters({ entityType: '', action: '', startDate: '', endDate: '' })
    setApplyVersion((prev) => prev + 1)
    setPage(1)
  }

  return (
    <div>
      <Box sx={{ p: { xs: 2, sm: 3 }, bgcolor: 'background.default', minHeight: 'calc(100vh - 64px)' }}>
        <Stack spacing={2.5}>
          <Box>
            <Typography variant="h4" sx={{ fontWeight: 600, mb: 0.5, fontSize: { xs: '1.5rem', sm: '2rem' } }}>
              Audit Logs
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Activity history for password, folder, and tag operations.
            </Typography>
          </Box>

          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
              <FormControl size="small" sx={{ minWidth: 170 }}>
                <InputLabel>Entity</InputLabel>
                <Select value={entityType} label="Entity" onChange={(e) => setEntityType(e.target.value)}>
                  {entityTypeOptions.map((option) => (
                    <MenuItem key={option.value || 'all-entity'} value={option.value}>{option.label}</MenuItem>
                  ))}
                </Select>
              </FormControl>

              <FormControl size="small" sx={{ minWidth: 190 }}>
                <InputLabel>Action</InputLabel>
                <Select value={action} label="Action" onChange={(e) => setAction(e.target.value)}>
                  {actionOptions.map((option) => (
                    <MenuItem key={option.value || 'all-action'} value={option.value}>{option.label}</MenuItem>
                  ))}
                </Select>
              </FormControl>

              <TextField
                size="small"
                type="date"
                label="Start Date"
                InputLabelProps={{ shrink: true }}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />

              <TextField
                size="small"
                type="date"
                label="End Date"
                InputLabelProps={{ shrink: true }}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />

              <Stack direction="row" spacing={1} sx={{ ml: { md: 'auto' } }}>
                <Button variant="outlined" onClick={handleClearFilters}>Clear</Button>
                <Button variant="contained" onClick={handleApplyFilters}>Apply</Button>
              </Stack>
            </Stack>
          </Paper>

          <Paper sx={{ borderRadius: 2, overflow: 'hidden' }}>
            {loading ? (
              <Box sx={{ p: 2 }}>
                {[...Array(5)].map((_, i) => (
                  <Stack key={i} direction="row" spacing={2} alignItems="center" sx={{ mb: i === 4 ? 0 : 2 }}>
                    <Skeleton variant="circular" width={28} height={28} />
                    <Skeleton variant="text" width="20%" />
                    <Skeleton variant="text" width="20%" />
                    <Skeleton variant="text" width="15%" />
                    <Skeleton variant="text" width="25%" />
                  </Stack>
                ))}
              </Box>
            ) : error ? (
              <Box sx={{ p: 2 }}>
                <Alert severity="error">{error}</Alert>
              </Box>
            ) : logs.length === 0 ? (
              <Box sx={{ p: 3, textAlign: 'center' }}>
                <Typography color="text.secondary">No audit logs found for the selected filters.</Typography>
              </Box>
            ) : (
              <TableContainer>
                <Table size="small" aria-label="audit logs table" sx={{ minWidth: 760 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Name</TableCell>
                      <TableCell>Performed By</TableCell>
                      <TableCell>Action</TableCell>
                      <TableCell>IP Address</TableCell>
                      <TableCell>Performed At</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {logs.map((log) => (
                      <TableRow key={log._id} hover>
                        <TableCell>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box
                              sx={{
                                width: 28,
                                height: 28,
                                borderRadius: '50%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                bgcolor:
                                  log.entityType === 'password'
                                    ? 'rgba(25, 118, 210, 0.12)'
                                    : log.entityType === 'tag'
                                      ? 'rgba(245, 124, 0, 0.12)'
                                      : 'rgba(46, 125, 50, 0.12)',
                                color:
                                  log.entityType === 'password'
                                    ? 'primary.main'
                                    : log.entityType === 'tag'
                                      ? 'warning.main'
                                      : 'success.main'
                              }}
                            >
                              <EntityTypeIcon entityType={log.entityType} />
                            </Box>
                            <Typography variant="body2">{getItemLabel(log, passwordTitleMap)}</Typography>
                          </Stack>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{getActorLabel(log)}</Typography>
                        </TableCell>
                        <TableCell>
                          <Chip size="small" variant="outlined" label={formatAction(log.action)} />
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                            {getIpLabel(log)}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" color="text.secondary">
                            {formatDateTime(log.occurredAt)}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Paper>

          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button variant="outlined" disabled={!canLoadPrevious || loading} onClick={() => setPage((prev) => Math.max(prev - 1, 1))}>
              Previous
            </Button>
            <Button variant="outlined" disabled={loading}>
              Page {page} / {totalPages}
            </Button>
            <Button variant="outlined" disabled={!canLoadNext || loading} onClick={() => setPage((prev) => prev + 1)}>
              Next
            </Button>
          </Stack>
        </Stack>
      </Box>
    </div>
  )
}

export default AuditLogs
