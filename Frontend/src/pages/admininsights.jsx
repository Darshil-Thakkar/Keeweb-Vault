import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import CircularProgress from '@mui/material/CircularProgress';
import Alert from '@mui/material/Alert';
import Divider from '@mui/material/Divider';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Grid from '@mui/material/Grid';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TablePagination from '@mui/material/TablePagination';
import TableSortLabel from '@mui/material/TableSortLabel';
import TextField from '@mui/material/TextField';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import { useAdminUsers, useAdminAuditLogs } from '../hooks/useAdminQueries';

const metricConfig = {
  totalUsers: {
    title: 'Total Users',
    kind: 'users'
  },
  activeUsers: {
    title: 'Active Users',
    kind: 'users'
  },
  activeAdmins: {
    title: 'Active Admins',
    kind: 'users'
  },
  inactiveUsers: {
    title: 'Inactive Users',
    kind: 'users'
  },
  deletedUsers: {
    title: 'Deleted Users',
    kind: 'users'
  },
  auditEvents7d: {
    title: 'Audit Events (Last 7 Days)',
    kind: 'audit'
  }
};

const AdminInsights = ({ toggleTheme, themeMode }) => {
  const { metricKey } = useParams();
  const { apiClient, isLoaded, isSignedIn, isAdmin } = useAuth();
  const { isVaultUnlocked } = useVault();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const config = metricConfig[metricKey] || metricConfig.totalUsers;

  const [search, setSearch] = useState('');
  const [orderBy, setOrderBy] = useState('lastLogin');
  const [order, setOrder] = useState('desc');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [selectedUser, setSelectedUser] = useState(null);
  const [userInfoLoading, setUserInfoLoading] = useState(false);
  const [userInfoError, setUserInfoError] = useState('');
  const [navbarHeight, setNavbarHeight] = useState(64);

  const truncateCellSx = {
    maxWidth: 120,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  };

  const canLoadAdminData = Boolean(isLoaded && isSignedIn && isAdmin && isVaultUnlocked);

  const queryParams = useMemo(() => {
    if (metricKey === 'activeUsers') {
      return { isActive: true, isDeleted: false };
    }

    if (metricKey === 'activeAdmins') {
      return { role: 'admin', isActive: true, isDeleted: false };
    }

    if (metricKey === 'inactiveUsers') {
      return { isActive: false, isDeleted: false };
    }

    if (metricKey === 'deletedUsers') {
      return { isDeleted: true };
    }

    if (metricKey === 'totalUsers') {
      return {};
    }

    return {};
  }, [metricKey]);

  useEffect(() => {
    setPage(0);
    setSearch('');
    setSelectedUser(null);
    if ((metricConfig[metricKey] || metricConfig.totalUsers).kind === 'audit') {
      setOrderBy('occurredAt');
      setOrder('desc');
      return;
    }
    setOrderBy('lastLogin');
    setOrder('desc');
  }, [metricKey]);

  useEffect(() => {
    let resizeObserver;
    let mounted = true;

    const syncNavbarHeight = () => {
      const appBar = document.querySelector('header.MuiAppBar-root');
      const nextHeight = Math.ceil(appBar?.getBoundingClientRect().height || 64);
      if (mounted) {
        setNavbarHeight(nextHeight);
      }
      return appBar;
    };

    const appBar = syncNavbarHeight();
    window.addEventListener('resize', syncNavbarHeight);

    if (appBar && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => syncNavbarHeight());
      resizeObserver.observe(appBar);
    }

    return () => {
      mounted = false;
      window.removeEventListener('resize', syncNavbarHeight);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
    };
  }, []);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [page]);

  const isAudit = metricKey === 'auditEvents7d';

  const auditFilters = useMemo(() => {
    if (!isAudit) return {};
    const now = new Date();
    const start = new Date(now);
    start.setDate(now.getDate() - 7);
    return { startDate: start.toISOString().slice(0, 10), endDate: now.toISOString().slice(0, 10) };
  }, [isAudit]);

  const {
    data: auditDataRaw,
    isLoading: loadingAuditTemp,
    isFetching: fetchingAudit,
    error: auditErrorRaw
  } = useAdminAuditLogs(apiClient, auditFilters, rowsPerPage, page + 1, canLoadAdminData && isAudit);

  const {
    data: usersDataRaw,
    isLoading: loadingUsersTemp,
    isFetching: fetchingUsers,
    error: usersErrorRaw
  } = useAdminUsers(apiClient, queryParams, rowsPerPage, page + 1, canLoadAdminData && !isAudit);

  const loading = (loadingAuditTemp || loadingUsersTemp || fetchingAudit || fetchingUsers) && canLoadAdminData;
  const items = isAudit ? (auditDataRaw?.data || []) : (usersDataRaw?.data || []);
  const totalItems = isAudit ? (auditDataRaw?.totalItems || 0) : (usersDataRaw?.totalItems || 0);
  const error = (isAudit ? auditErrorRaw?.message : usersErrorRaw?.message) || '';

  const statusLabel = (user) => {
    if (user.isDeleted) return 'Deleted';
    return user.isActive ? 'Active' : 'Inactive';
  };

  const statusPillSx = (label) => {
    if (label === 'Active') {
      return {
        bgcolor: 'success.main',
        color: 'success.contrastText'
      };
    }

    if (label === 'Inactive') {
      return {
        bgcolor: 'warning.main',
        color: 'warning.contrastText'
      };
    }

    return {
      bgcolor: 'error.main',
      color: 'error.contrastText'
    };
  };

  const formatDateTime = (value) => {
    if (!value) return 'N/A';
    return new Date(value).toLocaleString();
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;

    if (config.kind === 'users') {
      return items.filter((user) => {
        const fullName = `${user.firstname || ''} ${user.lastname || ''}`.trim().toLowerCase();
        const email = (user.email || '').toLowerCase();
        const role = (user.role || '').toLowerCase();
        const status = statusLabel(user).toLowerCase();
        return fullName.includes(q) || email.includes(q) || role.includes(q) || status.includes(q);
      });
    }

    return items.filter((event) => {
      const action = (event.action || '').toLowerCase();
      const actor = (event.actorEmail || '').toLowerCase();
      const userId = (event.userId || '').toLowerCase();
      const entityType = (event.entityType || '').toLowerCase();
      const ip = (event.ip || '').toLowerCase();
      return action.includes(q) || actor.includes(q) || userId.includes(q) || entityType.includes(q) || ip.includes(q);
    });
  }, [items, search, config.kind]);

  const sortedItems = useMemo(() => {
    const list = [...filteredItems];
    list.sort((a, b) => {
      const direction = order === 'asc' ? 1 : -1;

      if (config.kind === 'users') {
        const getUserValue = (user, key) => {
          if (key === 'name') return `${user.firstname || ''} ${user.lastname || ''}`.trim().toLowerCase();
          if (key === 'email') return (user.email || '').toLowerCase();
          if (key === 'role') return (user.role || '').toLowerCase();
          if (key === 'status') return statusLabel(user).toLowerCase();
          if (key === 'lastLogin') return user.lastLogin ? new Date(user.lastLogin).getTime() : 0;
          return '';
        };

        const av = getUserValue(a, orderBy);
        const bv = getUserValue(b, orderBy);
        if (av < bv) return -1 * direction;
        if (av > bv) return 1 * direction;
        return 0;
      }

      const getAuditValue = (event, key) => {
        if (key === 'action') return (event.action || '').toLowerCase();
        if (key === 'actor') return (event.actorEmail || '').toLowerCase();
        if (key === 'userId') return (event.userId || '').toLowerCase();
        if (key === 'entityType') return (event.entityType || '').toLowerCase();
        if (key === 'ip') return (event.ip || '').toLowerCase();
        if (key === 'occurredAt') return event.occurredAt ? new Date(event.occurredAt).getTime() : 0;
        return '';
      };

      const av = getAuditValue(a, orderBy);
      const bv = getAuditValue(b, orderBy);
      if (av < bv) return -1 * direction;
      if (av > bv) return 1 * direction;
      return 0;
    });

    return list;
  }, [filteredItems, order, orderBy, config.kind]);

  const pagedItems = useMemo(() => {
    return sortedItems;
  }, [sortedItems]);

  const totalPages = Math.max(1, Math.ceil(totalItems / rowsPerPage));
  const currentPage = Math.min(page + 1, totalPages);

  useEffect(() => {
    const lastPageIndex = Math.max(totalPages - 1, 0);
    if (page > lastPageIndex) {
      setPage(lastPageIndex);
    }
  }, [page, totalPages]);

  const onSort = (column) => {
    if (orderBy === column) {
      setOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setOrderBy(column);
    setOrder('asc');
  };

  const openUserInfoDialog = async (userId) => {
    setSelectedUser(null);
    setUserInfoLoading(true);
    setUserInfoError('');

    try {
      const response = await apiClient.get(`/api/admin/users/${userId}`);
      if (response.data?.success && response.data?.data) {
        setSelectedUser(response.data.data);
        return;
      }
      setUserInfoError(response.data?.message || 'Failed to load user details');
      setSelectedUser({ _id: userId });
    } catch (error) {
      setUserInfoError(error?.response?.data?.message || 'Failed to load user details');
      setSelectedUser({ _id: userId });
    } finally {
      setUserInfoLoading(false);
    }
  };

  const closeUserInfoDialog = () => {
    setSelectedUser(null);
    setUserInfoError('');
    setUserInfoLoading(false);
  };

  const renderSortHeader = (label, column, width) => (
    <TableCell sx={{ width }} sortDirection={orderBy === column ? order : false}>
      <TableSortLabel
        active={orderBy === column}
        direction={orderBy === column ? order : 'asc'}
        onClick={() => onSort(column)}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  );

  return (
    <div>
      <Box sx={{ p: { xs: 1.5, sm: 3 }, minHeight: 'calc(100vh - 64px)', bgcolor: 'background.default' }}>
        <Stack spacing={2}>
          <Paper
            sx={{
              position: 'sticky',
              top: navbarHeight,
              zIndex: 10,
              p: { xs: 1.5, sm: 2 },
              borderRadius: 2,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper',
              backdropFilter: 'blur(6px)'
            }}
          >
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.5}>
              <Box>
                <Typography variant="h4" sx={{ fontWeight: 700, fontSize: { xs: '1.6rem', sm: '2rem' } }}>{config.title}</Typography>
                <Typography variant="body2" color="text.secondary">Detailed records for selected admin metric.</Typography>
              </Box>
            </Stack>
          </Paper>

          <Paper
            sx={{
              borderRadius: 2,
              border: '1px solid',
              borderColor: 'divider',
              overflow: 'hidden',
              width: '100%'
            }}
          >
            {loading ? (
              <Box sx={{ p: 2 }}>
                {[...Array(5)].map((_, i) => (
                  <Stack key={i} direction="row" spacing={2} alignItems="center" sx={{ mb: i === 4 ? 0 : 2 }}>
                    <Skeleton variant="text" width="20%" height={40} />
                    <Skeleton variant="text" width="25%" height={40} />
                    <Skeleton variant="text" width="15%" height={40} />
                    <Skeleton variant="text" width="20%" height={40} />
                  </Stack>
                ))}
              </Box>
            ) : error ? (
              <Box sx={{ p: 2 }}>
                <Alert severity="error">{error}</Alert>
              </Box>
            ) : items.length === 0 ? (
              <Box sx={{ p: 3 }}>
                <Typography color="text.secondary">No records found.</Typography>
              </Box>
            ) : (
              <>

                {isMobile && config.kind === 'users' ? (
                  <Stack spacing={1.25} sx={{ p: 1.25 }}>
                    {pagedItems.map((item) => {
                      if (config.kind === 'users') {
                        const userStatus = statusLabel(item);
                        return (
                          <Paper key={item._id} variant="outlined" sx={{ borderRadius: 2, p: 1.25 }}>
                            <Stack spacing={1}>
                              <Stack direction="row" justifyContent="space-between" spacing={1.25} alignItems="flex-start">
                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                  <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.25 }}>
                                    {item.firstname} {item.lastname}
                                  </Typography>
                                  <Typography variant="body2" color="text.secondary" sx={{ ...truncateCellSx, maxWidth: '100%' }}>
                                    {item.email}
                                  </Typography>
                                  <Button
                                    variant="text"
                                    size="small"
                                    onClick={() => openUserInfoDialog(item._id)}
                                    sx={{ mt: 0.4, px: 0.25, minWidth: 0, textTransform: 'none', alignSelf: 'flex-start' }}
                                  >
                                    View details
                                  </Button>
                                </Box>
                                <Stack spacing={0.4} sx={{ minWidth: 120, alignItems: 'flex-end' }}>
                                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                                    Role: <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{item.role || 'N/A'}</Box>
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                                    Status:{' '}
                                    <Box component="span" sx={{ ...statusPillSx(userStatus), px: 0.75, py: 0.1, borderRadius: 1, fontSize: 10, fontWeight: 700 }}>
                                      {userStatus}
                                    </Box>
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11, textAlign: 'right', lineHeight: 1.2 }}>
                                    Last login: {formatDateTime(item.lastLogin)}
                                  </Typography>
                                </Stack>
                              </Stack>
                            </Stack>
                          </Paper>
                        );
                      }

                      return (
                        <Paper key={item._id} variant="outlined" sx={{ borderRadius: 2, p: 1.25 }}>
                          <Stack spacing={1}>
                            <Box>
                              <Typography variant="caption" color="text.secondary">Action</Typography>
                              <Typography variant="body2" sx={{ fontWeight: 700 }}>{item.action}</Typography>
                            </Box>
                            <Grid container spacing={1}>
                              <Grid item xs={6}>
                                <Typography variant="caption" color="text.secondary">Actor</Typography>
                                <Typography variant="body2" sx={truncateCellSx}>{item.actorEmail || 'Unknown'}</Typography>
                              </Grid>
                              <Grid item xs={6}>
                                <Typography variant="caption" color="text.secondary">Entity</Typography>
                                <Typography variant="body2">{item.entityType || 'N/A'}</Typography>
                              </Grid>
                              <Grid item xs={6}>
                                <Typography variant="caption" color="text.secondary">IP</Typography>
                                <Typography variant="body2" sx={truncateCellSx}>{item.ip || 'N/A'}</Typography>
                              </Grid>
                              <Grid item xs={6}>
                                <Typography variant="caption" color="text.secondary">User ID</Typography>
                                <Typography variant="body2" sx={truncateCellSx}>{item.userId || 'N/A'}</Typography>
                              </Grid>
                              <Grid item xs={12}>
                                <Typography variant="caption" color="text.secondary">Occurred At</Typography>
                                <Typography variant="body2">{formatDateTime(item.occurredAt)}</Typography>
                              </Grid>
                            </Grid>
                          </Stack>
                        </Paper>
                      );
                    })}
                  </Stack>
                ) : (
                  <TableContainer sx={{ overflowX: 'auto', width: '100%', WebkitOverflowScrolling: 'touch' }}>
                    {config.kind === 'users' ? (
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            {renderSortHeader('Name', 'name', '24%')}
                            {renderSortHeader('Email', 'email', '24%')}
                            {renderSortHeader('Role', 'role', '12%')}
                            {renderSortHeader('Status', 'status', '14%')}
                            {renderSortHeader('Last Login', 'lastLogin', '26%')}
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {pagedItems.map((u) => {
                            const userStatus = statusLabel(u);
                            return (
                              <TableRow
                                key={u._id}
                                hover
                                onClick={() => openUserInfoDialog(u._id)}
                                sx={{ cursor: 'pointer', minHeight: 48 }}
                              >
                                <TableCell sx={{ py: 1.5 }}>{u.firstname} {u.lastname}</TableCell>
                                <TableCell sx={{ py: 1.5, ...truncateCellSx }}>{u.email}</TableCell>
                                <TableCell sx={{ py: 1.5 }}>{u.role}</TableCell>
                                <TableCell sx={{ py: 1.5 }}>
                                  <Box
                                    component="span"
                                    sx={{
                                      ...statusPillSx(userStatus),
                                      display: 'inline-block',
                                      px: 1,
                                      py: 0.25,
                                      borderRadius: 1,
                                      fontSize: 12,
                                      fontWeight: 700
                                    }}
                                  >
                                    {userStatus}
                                  </Box>
                                </TableCell>
                                <TableCell sx={{ py: 1.5 }}>{formatDateTime(u.lastLogin)}</TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    ) : (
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
                          {pagedItems.map((item) => (
                            <TableRow key={item._id} hover>
                              <TableCell>{item.action}</TableCell>
                              <TableCell>{item.actorEmail || 'unknown'}</TableCell>
                              <TableCell>{item.userId}</TableCell>
                              <TableCell>{item.entityType}</TableCell>
                              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{item.entityId}</TableCell>
                              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{item.ip || 'N/A'}</TableCell>
                              <TableCell>{formatDateTime(item.occurredAt)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </TableContainer>
                )}

                <Divider />
                {isAudit ? (
                  <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ p: 1.5 }}>
                    <Button
                      variant="outlined"
                      disabled={loading || currentPage <= 1}
                      onClick={() => setPage((prev) => Math.max(prev - 1, 0))}
                    >
                      Previous
                    </Button>
                    <Button variant="outlined" disabled>
                      Page {currentPage} / {totalPages}
                    </Button>
                    <Button
                      variant="outlined"
                      disabled={loading || currentPage >= totalPages}
                      onClick={() => setPage((prev) => Math.min(prev + 1, totalPages - 1))}
                    >
                      Next
                    </Button>
                  </Stack>
                ) : isMobile ? (
                  <Stack spacing={1} sx={{ p: 1.25 }}>
                    <Stack direction="row" spacing={1}>
                      <Button
                        fullWidth
                        variant="outlined"
                        disabled={currentPage <= 1}
                        onClick={() => setPage((prev) => Math.max(prev - 1, 0))}
                        sx={{ minHeight: 44, textTransform: 'none' }}
                      >
                        Previous
                      </Button>
                      <Button
                        fullWidth
                        variant="outlined"
                        disabled
                        sx={{ minHeight: 44, textTransform: 'none' }}
                      >
                        Page {currentPage} of {totalPages}
                      </Button>
                      <Button
                        fullWidth
                        variant="outlined"
                        disabled={currentPage >= totalPages}
                        onClick={() => setPage((prev) => Math.min(prev + 1, totalPages - 1))}
                        sx={{ minHeight: 44, textTransform: 'none' }}
                      >
                        Next
                      </Button>
                    </Stack>
                    <Stack direction="row" spacing={1}>
                      <Button
                        fullWidth
                        variant={rowsPerPage === 25 ? 'contained' : 'outlined'}
                        onClick={() => {
                          setRowsPerPage(25);
                          setPage(0);
                        }}
                        sx={{ minHeight: 40, textTransform: 'none' }}
                      >
                        25 / page
                      </Button>
                      <Button
                        fullWidth
                        variant={rowsPerPage === 50 ? 'contained' : 'outlined'}
                        onClick={() => {
                          setRowsPerPage(50);
                          setPage(0);
                        }}
                        sx={{ minHeight: 40, textTransform: 'none' }}
                      >
                        50 / page
                      </Button>
                    </Stack>
                  </Stack>
                ) : (
                  <TablePagination
                    component="div"
                    count={totalItems}
                    page={page}
                    onPageChange={(_, nextPage) => setPage(nextPage)}
                    rowsPerPage={rowsPerPage}
                    onRowsPerPageChange={(event) => {
                      setRowsPerPage(parseInt(event.target.value, 10));
                      setPage(0);
                    }}
                    rowsPerPageOptions={[25, 50]}
                    labelDisplayedRows={() => `Page ${currentPage} of ${totalPages}`}
                  />
                )}
              </>
            )}
          </Paper>
        </Stack>
      </Box>

      {config.kind === 'users' && (
        <Dialog open={Boolean(selectedUser)} onClose={closeUserInfoDialog} fullWidth maxWidth="sm">
          <DialogTitle>User Information</DialogTitle>
          <DialogContent dividers>
            {userInfoLoading ? (
            <Stack spacing={1.25} sx={{ py: 1 }}>
              {[...Array(8)].map((_, i) => (
                <Stack key={i} direction="row" spacing={1} alignItems="center">
                  <Skeleton variant="text" width={100} sx={{ fontWeight: 'bold' }} />
                  <Skeleton variant="text" width={i % 2 === 0 ? "50%" : "70%"} />
                </Stack>
              ))}
            </Stack>
            ) : userInfoError ? (
              <Alert severity="error">{userInfoError}</Alert>
            ) : selectedUser ? (
              <Stack spacing={1.25}>
                <Typography variant="body2"><strong>Name:</strong> {selectedUser.firstname} {selectedUser.lastname}</Typography>
                <Typography variant="body2"><strong>Email:</strong> {selectedUser.email || 'N/A'}</Typography>
                <Typography variant="body2"><strong>Role:</strong> {selectedUser.role || 'N/A'}</Typography>
                <Typography variant="body2"><strong>Mobile:</strong> {selectedUser.mobile || 'N/A'}</Typography>
                <Typography variant="body2"><strong>Gender:</strong> {selectedUser.gender || 'N/A'}</Typography>
                <Typography variant="body2"><strong>Email Verified:</strong> {selectedUser.isEmailVerified ? 'Yes' : 'No'}</Typography>
                <Typography variant="body2"><strong>Inactivity Timeout:</strong> {selectedUser.inactivityTimeout ?? 'N/A'} min</Typography>
                <Typography variant="body2"><strong>Master Password State:</strong> {selectedUser.masterPasswordState || 'N/A'}</Typography>
                <Typography variant="body2"><strong>Active:</strong> {selectedUser.isActive ? 'Yes' : 'No'}</Typography>
                <Typography variant="body2"><strong>Deleted:</strong> {selectedUser.isDeleted ? 'Yes' : 'No'}</Typography>
                <Typography variant="body2"><strong>Last Login:</strong> {selectedUser.lastLogin ? new Date(selectedUser.lastLogin).toLocaleString() : 'Never'}</Typography>
                <Typography variant="body2"><strong>Created At:</strong> {selectedUser.createdAt ? new Date(selectedUser.createdAt).toLocaleString() : 'N/A'}</Typography>
                <Typography variant="body2"><strong>Updated At:</strong> {selectedUser.updatedAt ? new Date(selectedUser.updatedAt).toLocaleString() : 'N/A'}</Typography>
              </Stack>
            ) : null}
          </DialogContent>
          <DialogActions sx={{ p: 2, pt: 1, gap: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Button fullWidth={isMobile} variant="contained" onClick={closeUserInfoDialog} sx={{ px: isMobile ? 3 : 2, py: isMobile ? 1.5 : 1 }}>
              Close
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </div>
  );
};

export default AdminInsights;
