import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { alpha, useTheme } from '@mui/material/styles';
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import { useAdminAnalytics, useAdminAuditLogs } from '../hooks/useAdminQueries';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Skeleton from '@mui/material/Skeleton';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Alert from '@mui/material/Alert';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Grid from '@mui/material/Grid';
import PeopleAltIcon from '@mui/icons-material/PeopleAlt';
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts';
import QueryStatsIcon from '@mui/icons-material/QueryStats';
import TimelineIcon from '@mui/icons-material/Timeline';
import RefreshIcon from '@mui/icons-material/Refresh';
import SecurityIcon from '@mui/icons-material/Security';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import FilterAltIcon from '@mui/icons-material/FilterAlt';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import PersonOffIcon from '@mui/icons-material/PersonOff';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import GroupsIcon from '@mui/icons-material/Groups';

const formatAuditDateTime = (value) => {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'N/A';

  const day = String(parsed.getDate()).padStart(2, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const year = parsed.getFullYear();
  const hours = String(parsed.getHours()).padStart(2, '0');
  const minutes = String(parsed.getMinutes()).padStart(2, '0');
  const seconds = String(parsed.getSeconds()).padStart(2, '0');

  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
};

const Admin = ({ toggleTheme, themeMode }) => {
  const { apiClient, isLoaded, isSignedIn, isAdmin } = useAuth();
  const { isVaultUnlocked } = useVault();
  const navigate = useNavigate();
  const theme = useTheme();
  const isDarkMode = theme.palette.mode === 'dark';

  const shellBackground = theme.palette.background.default;

  const heroBackground = isDarkMode
    ? `linear-gradient(120deg, ${alpha(theme.palette.primary.main, 0.18)} 0%, ${alpha(theme.palette.background.paper, 0.92)} 100%)`
    : `linear-gradient(120deg, ${alpha(theme.palette.primary.light, 0.22)} 0%, ${alpha(theme.palette.background.paper, 1)} 100%)`;

  const cardHoverShadow = isDarkMode
    ? '0 12px 24px rgba(0,0,0,0.35)'
    : '0 10px 24px rgba(15,23,42,0.14)';

  const [auditPage, setAuditPage] = useState(1);
  const [auditLimit] = useState(25);
  const [auditActorEmail, setAuditActorEmail] = useState('');
  const [auditUserIdFilter, setAuditUserIdFilter] = useState('');
  const [auditEntityType, setAuditEntityType] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditStartDate, setAuditStartDate] = useState('');
  const [auditEndDate, setAuditEndDate] = useState('');
  const [appliedAuditFilters, setAppliedAuditFilters] = useState({
    actorEmail: '',
    userId: '',
    entityType: '',
    action: '',
    startDate: '',
    endDate: ''
  });
  const [exportingAudit, setExportingAudit] = useState(false);

  const canLoadAdminData = Boolean(isLoaded && isSignedIn && isAdmin && isVaultUnlocked);

  const parsedFilters = {
    actorEmail: appliedAuditFilters.actorEmail || undefined,
    userId: appliedAuditFilters.userId || undefined,
    entityType: appliedAuditFilters.entityType || undefined,
    action: appliedAuditFilters.action || undefined,
    startDate: appliedAuditFilters.startDate || undefined,
    endDate: appliedAuditFilters.endDate || undefined
  };

  const {
    data: analytics,
    isLoading: loadingAnalyticsTemp,
    isFetching: fetchingAnalytics,
    error: analyticsErrorRaw,
    refetch: refetchAnalytics
  } = useAdminAnalytics(apiClient, canLoadAdminData);

  const {
    data: auditData,
    isLoading: loadingAuditTemp,
    isFetching: fetchingAudit,
    error: auditErrorRaw,
    refetch: refetchAudit
  } = useAdminAuditLogs(apiClient, parsedFilters, auditLimit, auditPage, canLoadAdminData);

  const loadingAnalytics = (loadingAnalyticsTemp || fetchingAnalytics) && canLoadAdminData;
  const analyticsError = analyticsErrorRaw?.message || '';

  const loadingAudit = (loadingAuditTemp || fetchingAudit) && canLoadAdminData;
  const auditItems = auditData?.data || [];
  const auditTotalPages = auditData?.totalPages || 1;
  const auditError = auditErrorRaw?.message || '';

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const refreshAdminData = async () => {
    if (loadingAudit || loadingAnalytics) return;
    await Promise.all([refetchAudit(), refetchAnalytics()]);
  };

  const handleApplyAuditFilters = () => {
    setAppliedAuditFilters({
      actorEmail: auditActorEmail.trim(),
      userId: auditUserIdFilter.trim(),
      entityType: auditEntityType,
      action: auditAction.trim(),
      startDate: auditStartDate,
      endDate: auditEndDate
    });
    setAuditPage(1);
  };

  const handleClearAuditFilters = () => {
    setAuditActorEmail('');
    setAuditUserIdFilter('');
    setAuditEntityType('');
    setAuditAction('');
    setAuditStartDate('');
    setAuditEndDate('');
    setAppliedAuditFilters({ actorEmail: '', userId: '', entityType: '', action: '', startDate: '', endDate: '' });
    setAuditPage(1);
  };

  const handleDownloadAuditExcel = async () => {
    if (exportingAudit) return;
    try {
      setExportingAudit(true);

      const response = await apiClient.get('/api/admin/audit-logs/export', {
        params: {
          actorEmail: appliedAuditFilters.actorEmail || undefined,
          userId: appliedAuditFilters.userId || undefined,
          entityType: appliedAuditFilters.entityType || undefined,
          action: appliedAuditFilters.action || undefined,
          startDate: appliedAuditFilters.startDate || undefined,
          endDate: appliedAuditFilters.endDate || undefined
        },
        responseType: 'blob'
      });

      const disposition = response.headers['content-disposition'] || '';
      const match = disposition.match(/filename="?([^\";]+)"?/i);
      const filename = match?.[1] || `global-audit-logs-${new Date().toISOString().slice(0, 10)}.xlsx`;

      const blob = new Blob([response.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      setAuditError(error?.response?.data?.message || 'Failed to export audit logs');
    } finally {
      setExportingAudit(false);
    }
  };

  const inactiveUsersCount = Math.max(0, (analytics?.users?.total ?? 0) - (analytics?.users?.active ?? 0) - (analytics?.users?.deleted ?? 0));

  return (
    <div>
      <Box sx={{ p: { xs: 2, sm: 3 }, bgcolor: 'background.default', background: shellBackground, minHeight: 'calc(100vh - 64px)' }}>
        <Stack spacing={2.5}>
          <Paper
            elevation={0}
            sx={{
              p: { xs: 2, sm: 2.5 },
              borderRadius: 3,
              border: '1px solid',
              borderColor: 'divider',
              background: heroBackground,
              boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)'
            }}
          >
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              justifyContent="space-between"
              alignItems={{ xs: 'stretch', sm: 'center' }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap' }}>
                  <SecurityIcon color="primary" sx={{ fontSize: { xs: '1.4rem', sm: '2rem' } }} />
                  <Typography
                    variant="h4"
                    sx={{
                      fontWeight: 700,
                      fontSize: { xs: '1.1rem', sm: '1.45rem', md: '2rem' },
                      color: 'primary.main',
                      wordBreak: 'break-word',
                      flexShrink: 1
                    }}
                  >
                    Admin Command Center
                  </Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ fontSize: { xs: '0.82rem', sm: '0.95rem' } }}>
                  System analytics and full audit visibility for administrators.
                </Typography>
              </Box>
              <Box sx={{ mt: { xs: 1.5, sm: 0 }, width: { xs: '100%', sm: 'auto' } }}>
                <Button
                  startIcon={<RefreshIcon />}
                  variant="contained"
                  color="primary"
                  sx={{
                    textTransform: 'none',
                    fontWeight: 700,
                    borderRadius: 2,
                    px: { xs: 1.5, sm: 2.25 },
                    py: { xs: 0.7, sm: 0.9 },
                    width: { xs: '100%', sm: 'auto' },
                    fontSize: { xs: '0.95rem', sm: '1rem' }
                  }}
                  onClick={refreshAdminData}
                >
                  Refresh
                </Button>
              </Box>
            </Stack>
          </Paper>

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: 'repeat(2, 1fr)',
                sm: 'repeat(2, 1fr)',
                md: 'repeat(4, 1fr)',
                lg: 'repeat(4, 1fr)',
                xl: 'repeat(8, 1fr)'
              },
              gap: { xs: 1, sm: 1.5, md: 2 },
              alignItems: 'stretch',
              gridAutoRows: '1fr',
              width: '100%',
              pr: 0,
              '& > .MuiPaper-root': {
                borderRadius: 3,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: heroBackground,
                boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.18)' : '0 8px 20px rgba(15,23,42,0.08)',
                minHeight: { xs: 82, sm: 82, md: 98 },
                p: { xs: 1, sm: 1, md: 1.1 },
                transition: 'box-shadow 0.2s, border-color 0.2s',
                cursor: 'pointer',
                maxWidth: '100%',
                overflow: 'hidden',
                '&:hover': {
                  boxShadow: isDarkMode ? '0 12px 32px rgba(0,0,0,0.28)' : '0 12px 32px rgba(15,23,42,0.16)',
                  borderColor: alpha(theme.palette.primary.main, 0.5)
                }
              },
              '& > .MuiPaper-root .MuiTypography-body2': {
                fontSize: { xs: '0.8rem', sm: '0.8rem', md: '0.9rem' },
                maxWidth: '100%',
                overflowWrap: 'break-word'
              },
              '& > .MuiPaper-root .MuiSvgIcon-root': {
                fontSize: { xs: '1.25rem', sm: '1.25rem', md: '1.35rem' }
              },
              '& > .MuiPaper-root .MuiStack-root': {
                flexWrap: 'nowrap',
                gap: 1
              }
            }}
          >
            {loadingAnalytics ? (
              <React.Fragment>
                {[...Array(8)].map((_, i) => (
                  <Paper key={i} sx={{
                    height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                    p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                    border: '1px solid', borderColor: 'divider',
                    bgcolor: heroBackground,
                    boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)'
                  }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                      <Skeleton variant="circular" width={20} height={20} />
                      <Skeleton variant="text" width="60%" />
                    </Stack>
                    <Skeleton variant="rectangular" width="40%" height={28} sx={{ borderRadius: 1, mt: 0.5 }} />
                  </Paper>
                ))}
              </React.Fragment>
            ) : analyticsError ? (
              <Alert severity="error" sx={{ gridColumn: '1/-1' }}>{analyticsError}</Alert>
            ) : (
              <>
                <Paper onClick={() => navigate('/secure/admin/insights/totalUsers')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.primary.main, 0.5) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><PeopleAltIcon color="primary" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Total Users</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1.05rem', sm: '1.35rem' }, lineHeight: 1.1 }}>{analytics?.users?.total ?? 0}</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/insights/activeUsers')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.success.main, 0.5) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><ManageAccountsIcon color="success" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Active Users</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1.05rem', sm: '1.35rem' }, lineHeight: 1.1 }}>{analytics?.users?.active ?? 0}</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/insights/activeAdmins')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.secondary.main, 0.55) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><QueryStatsIcon color="secondary" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Active Admins</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1.05rem', sm: '1.35rem' }, lineHeight: 1.1 }}>{analytics?.users?.activeAdmins ?? 0}</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/insights/inactiveUsers')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.info.main, 0.5) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><PersonOffIcon color="info" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Inactive Users</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1.05rem', sm: '1.35rem' }, lineHeight: 1.1 }}>{inactiveUsersCount}</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/insights/deletedUsers')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.error.main, 0.45) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><DeleteForeverIcon color="error" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Deleted Users</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1.05rem', sm: '1.35rem' }, lineHeight: 1.1 }}>{analytics?.users?.deleted ?? 0}</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/insights/auditEvents7d')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.error.main, 0.5) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><TimelineIcon color="error" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Audit Events (7d)</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1.05rem', sm: '1.35rem' }, lineHeight: 1.1 }}>{analytics?.audit?.events7d ?? 0}</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/manage-users')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.primary.main, 0.5) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><ManageAccountsIcon color="primary" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Manage Users</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1rem', sm: '1.25rem' }, lineHeight: 1.1 }}>Open</Typography>
                </Paper>
                <Paper onClick={() => navigate('/secure/admin/manage-teams')} sx={{
                  height: '100%', minWidth: 0, overflow: 'hidden', boxSizing: 'border-box',
                  p: { xs: 0.5, sm: 1, md: 1.1 }, borderRadius: 3,
                  border: '1px solid', borderColor: 'divider',
                  bgcolor: heroBackground,
                  boxShadow: isDarkMode ? '0 8px 24px rgba(0,0,0,0.25)' : '0 8px 20px rgba(15,23,42,0.08)',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s, border-color 0.2s',
                  '&:hover': { boxShadow: cardHoverShadow, borderColor: alpha(theme.palette.info.main, 0.5) }
                }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}><GroupsIcon color="info" fontSize="small" sx={{ flexShrink: 0 }} /><Typography color="text.secondary" variant="body2" sx={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.2 }}>Manage Teams</Typography></Stack>
                  <Typography sx={{ fontWeight: 700, fontSize: { xs: '1rem', sm: '1.25rem' }, lineHeight: 1.1 }}>Open</Typography>
                </Paper>
              </>
            )}
          </Box>

          {!loadingAnalytics && !analyticsError && Array.isArray(analytics?.audit?.dailyEvents) ? (
            <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: alpha(theme.palette.background.paper, isDarkMode ? 0.78 : 0.96) }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.75} justifyContent="space-between" sx={{ mb: 1.5 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Audit Activity Trend (Last 7 Days)</Typography>
                <Typography variant="caption" color="text.secondary">
                  Today: {new Date().toLocaleDateString()}
                </Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                Y-axis: Number of events
              </Typography>
              <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ height: 120 }}>
                {analytics.audit.dailyEvents.length > 0 ? analytics.audit.dailyEvents.map((entry) => {
                  const maxCount = Math.max(...analytics.audit.dailyEvents.map((it) => it.count), 1);
                  const barHeight = Math.max(8, Math.round((entry.count / maxCount) * 92));
                  return (
                    <Box key={entry.date} sx={{ flex: 1, minWidth: 0 }}>
                      <Box title={`${entry.date}: ${entry.count}`} sx={{ height: `${barHeight}px`, borderRadius: 1, bgcolor: isDarkMode ? alpha(theme.palette.info.main, 0.8) : alpha(theme.palette.info.main, 0.72), opacity: 0.9, transition: 'opacity 0.2s, transform 0.2s', '&:hover': { opacity: 1, transform: 'translateY(-1px)' } }} />
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{
                          mt: 0.5,
                          display: 'block',
                          textAlign: 'center',
                          transform: { xs: 'rotate(-45deg)', sm: 'none' },
                          transformOrigin: { xs: 'top right', sm: 'center' },
                          fontSize: { xs: '0.62rem', sm: '0.72rem' },
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {entry.date.slice(5)}
                      </Typography>
                    </Box>
                  );
                }) : (
                  <Typography variant="body2" color="text.secondary">No recent daily events.</Typography>
                )}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                X-axis: Date (MM-DD)
              </Typography>
            </Paper>
          ) : null}

          <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Typography variant="h6" sx={{ fontWeight: 600 }}>Global Audit Logs</Typography>
              <Button
                variant="contained"
                startIcon={<FileDownloadIcon />}
                onClick={handleDownloadAuditExcel}
                disabled={exportingAudit}
                sx={{
                  textTransform: 'none',
                  fontWeight: 700,
                  borderRadius: 2,
                  px: 2.25,
                  py: 0.9,
                  width: { xs: '100%', sm: 'auto' },
                  mt: { xs: 1, md: 0 }
                }}
              >
                {exportingAudit ? 'Preparing Excel...' : 'Download Excel'}
              </Button>
            </Stack>

            <Stack direction="row" spacing={1.2} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
              <TextField
                size="small"
                label="Actor Email"
                value={auditActorEmail}
                onChange={(e) => setAuditActorEmail(e.target.value)}
                sx={{ minWidth: 140, flex: '1 1 140px' }}
              />
              <TextField
                size="small"
                label="User ID"
                value={auditUserIdFilter}
                onChange={(e) => setAuditUserIdFilter(e.target.value)}
                sx={{ minWidth: 140, flex: '1 1 140px' }}
              />
              <FormControl size="small" sx={{ minWidth: 140, flex: '1 1 140px' }}>
                <InputLabel>Entity Type</InputLabel>
                <Select value={auditEntityType} label="Entity Type" onChange={(e) => setAuditEntityType(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  <MenuItem value="user">User</MenuItem>
                  <MenuItem value="password">Password</MenuItem>
                  <MenuItem value="folder">Folder</MenuItem>
                  <MenuItem value="tag">Tag</MenuItem>
                  <MenuItem value="system">System</MenuItem>
                </Select>
              </FormControl>
              <TextField
                size="small"
                label="Action"
                value={auditAction}
                onChange={(e) => setAuditAction(e.target.value)}
                sx={{ minWidth: 140, flex: '1 1 140px' }}
              />
              <TextField
                size="small"
                type="date"
                label="Start Date"
                InputLabelProps={{ shrink: true }}
                value={auditStartDate}
                onChange={(e) => setAuditStartDate(e.target.value)}
                sx={{ minWidth: 140, flex: '1 1 140px' }}
              />
              <TextField
                size="small"
                type="date"
                label="End Date"
                InputLabelProps={{ shrink: true }}
                value={auditEndDate}
                onChange={(e) => setAuditEndDate(e.target.value)}
                sx={{ minWidth: 140, flex: '1 1 140px' }}
              />
            </Stack>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1.5 }}>
              <Button
                variant="outlined"
                startIcon={<ClearAllIcon />}
                onClick={handleClearAuditFilters}
                sx={{
                  textTransform: 'none',
                  fontWeight: 700,
                  borderRadius: 2,
                  px: 2.25,
                  py: 0.9,
                  width: { xs: '100%', sm: 'auto' }
                }}
              >
                Clear
              </Button>
              <Button
                variant="contained"
                startIcon={<FilterAltIcon />}
                onClick={handleApplyAuditFilters}
                sx={{
                  textTransform: 'none',
                  fontWeight: 700,
                  borderRadius: 2,
                  px: 2.25,
                  py: 0.9,
                  width: { xs: '100%', sm: 'auto' }
                }}
              >
                Apply Filters
              </Button>
            </Stack>

            {loadingAudit ? (
              <Box sx={{ p: 2 }}>
                {[...Array(5)].map((_, i) => (
                  <Stack key={i} direction="row" spacing={2} alignItems="center" sx={{ mb: i === 4 ? 0 : 2 }}>
                    <Skeleton variant="text" width="15%" />
                    <Skeleton variant="text" width="20%" />
                    <Skeleton variant="text" width="20%" />
                    <Skeleton variant="text" width="15%" />
                    <Skeleton variant="text" width="10%" sx={{ display: { xs: 'none', sm: 'block' } }} />
                    <Skeleton variant="text" width="10%" sx={{ display: { xs: 'none', sm: 'block' } }} />
                    <Skeleton variant="text" width="10%" />
                  </Stack>
                ))}
              </Box>
            ) : auditError ? (
              <Alert severity="error">{auditError}</Alert>
            ) : auditItems.length === 0 ? (
              <Typography color="text.secondary">No audit events found.</Typography>
            ) : (
              <Box sx={{ width: '100%', overflowX: 'auto' }}>
                <TableContainer>
                  <Table size="small" sx={{ minWidth: 760 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Action</TableCell>
                      <TableCell>Actor</TableCell>
                      <TableCell>User ID</TableCell>
                      <TableCell>Entity Type</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Entity ID</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>IP</TableCell>
                      <TableCell>Occurred At</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {auditItems.map((item) => (
                      <TableRow key={item._id} hover>
                        <TableCell>{item.action}</TableCell>
                        <TableCell>{item.actorEmail || 'unknown'}</TableCell>
                        <TableCell>{item.userId}</TableCell>
                        <TableCell>{item.entityType}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{item.entityId}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{item.ip || 'N/A'}</TableCell>
                        <TableCell>{formatAuditDateTime(item.occurredAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            )}

            <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 1.5 }}>
              <Button variant="outlined" disabled={loadingAudit || auditPage <= 1} onClick={() => setAuditPage((prev) => Math.max(prev - 1, 1))}>Previous</Button>
              <Button variant="outlined" disabled>Page {auditPage} / {auditTotalPages}</Button>
              <Button variant="outlined" disabled={loadingAudit || auditPage >= auditTotalPages} onClick={() => setAuditPage((prev) => prev + 1)}>Next</Button>
            </Stack>
          </Paper>
        </Stack>
      </Box>
    </div>
  );
};

export default Admin;
