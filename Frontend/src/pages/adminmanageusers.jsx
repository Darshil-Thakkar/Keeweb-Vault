import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import CircularProgress from '@mui/material/CircularProgress';
import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogActions from '@mui/material/DialogActions';
import Accordion from '@mui/material/Accordion';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useAdminUsers } from '../hooks/useAdminQueries';

const AdminManageUsers = ({ toggleTheme, themeMode }) => {
  const { apiClient, isLoaded, isSignedIn, isAdmin } = useAuth();
  const { isVaultUnlocked } = useVault();
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const canLoadAdminData = Boolean(isLoaded && isSignedIn && isAdmin && isVaultUnlocked);

  const [actionInFlight, setActionInFlight] = useState(false);
  const [userPage, setUserPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [deletedFilter, setDeletedFilter] = useState('false');

  const [confirmDialog, setConfirmDialog] = useState({
    open: false,
    title: '',
    description: '',
    confirmLabel: 'Confirm',
    confirmColor: 'primary',
    onConfirm: null
  });

  const [userInfoDialogOpen, setUserInfoDialogOpen] = useState(false);
  const [userInfoLoading, setUserInfoLoading] = useState(false);
  const [selectedUserInfo, setSelectedUserInfo] = useState(null);
  const [userInfoError, setUserInfoError] = useState('');

  const parsedFilters = {};
  if (search.trim()) parsedFilters.search = search.trim();
  if (roleFilter) parsedFilters.role = roleFilter;
  if (activeFilter) parsedFilters.isActive = activeFilter;
  parsedFilters.isDeleted = deletedFilter;

  const {
    data: usersData,
    isLoading: loadingUsersTemp,
    isFetching: fetchingUsers,
    error: usersErrorRaw,
    refetch: loadUsers
  } = useAdminUsers(apiClient, parsedFilters, 15, userPage, canLoadAdminData);

  const loadingUsers = (loadingUsersTemp || fetchingUsers) && canLoadAdminData;
  const users = usersData?.data || [];
  const userTotalPages = usersData?.totalPages || 1;
  const usersError = usersErrorRaw?.message || '';

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);



  const runUserAction = async (request) => {
    if (actionInFlight) return;
    setActionInFlight(true);
    try {
      await request();
      await loadUsers();
    } catch (error) {
      setUsersError(error?.response?.data?.message || 'Action failed');
    } finally {
      setActionInFlight(false);
    }
  };

  const setUserActive = (userId, isActive) => runUserAction(() => apiClient.patch(`/api/admin/users/${userId}/status`, { isActive }));
  const resetMasterPasswordState = (userId) => runUserAction(() => apiClient.post(`/api/admin/users/${userId}/reset-master-password-state`));
  const recoverPasswordKeys = (userId) => runUserAction(() => apiClient.post(`/api/admin/users/${userId}/recover-password-keys`));
  const softDeleteUser = (userId) => runUserAction(() => apiClient.delete(`/api/admin/users/${userId}`));

  const openUserInfoDialog = async (userId) => {
    setUserInfoDialogOpen(true);
    setUserInfoLoading(true);
    setSelectedUserInfo(null);
    setUserInfoError('');

    try {
      const response = await apiClient.get(`/api/admin/users/${userId}`);
      if (response.data?.success) {
        setSelectedUserInfo(response.data.data);
      } else {
        setUserInfoError(response.data?.message || 'Failed to load user details');
      }
    } catch (error) {
      setUserInfoError(error?.response?.data?.message || 'Failed to load user details');
    } finally {
      setUserInfoLoading(false);
    }
  };

  const closeUserInfoDialog = () => {
    setUserInfoDialogOpen(false);
    setSelectedUserInfo(null);
    setUserInfoError('');
  };

  const openConfirmDialog = ({ title, description, confirmLabel, confirmColor, onConfirm }) => {
    setConfirmDialog({ open: true, title, description, confirmLabel, confirmColor, onConfirm });
  };

  const closeConfirmDialog = () => {
    setConfirmDialog((prev) => ({ ...prev, open: false, onConfirm: null }));
  };

  const handleConfirmDialogAction = async () => {
    if (typeof confirmDialog.onConfirm === 'function') {
      await confirmDialog.onConfirm();
    }
    closeConfirmDialog();
  };

  const getUserRoleChip = (item) => (
    <Chip size="small" label={item.role === 'admin' ? 'Admin' : 'User'} color={item.role === 'admin' ? 'secondary' : 'default'} />
  );

  const getUserStatusChip = (item) => {
    if (item.isDeleted) return <Chip size="small" label="Deleted" color="error" />;
    return item.isActive ? <Chip size="small" label="Active" color="success" /> : <Chip size="small" label="Inactive" color="info" />;
  };

  const renderUserActionButtons = (item, mobileView = false) => (
    <Stack
      direction={mobileView ? 'column' : 'row'}
      spacing={1}
      justifyContent={mobileView ? 'flex-start' : 'flex-end'}
      sx={{ width: '100%' }}
    >
      <Button
        size={mobileView ? 'medium' : 'small'}
        variant="contained"
        onClick={() => navigate(`/secure/admin/users/${item._id}/vault`)}
        sx={{ minHeight: 44, textTransform: 'none' }}
      >
        Vault
      </Button>
      {!item.isDeleted && item.isActive ? (
        <Button
          size={mobileView ? 'medium' : 'small'}
          variant="outlined"
          color="secondary"
          onClick={() => openConfirmDialog({ title: 'Deactivate User', description: `Deactivate ${item.email}? They will be blocked from login until reactivated.`, confirmLabel: 'Deactivate', confirmColor: 'secondary', onConfirm: () => setUserActive(item._id, false) })}
          sx={{ minHeight: 44, textTransform: 'none' }}
        >
          Deactivate
        </Button>
      ) : null}
      {!item.isDeleted && !item.isActive ? (
        <Button
          size={mobileView ? 'medium' : 'small'}
          variant="outlined"
          color="success"
          onClick={() => setUserActive(item._id, true)}
          sx={{ minHeight: 44, textTransform: 'none' }}
        >
          Activate
        </Button>
      ) : null}
      {!item.isDeleted ? (
        <Button
          size={mobileView ? 'medium' : 'small'}
          variant="outlined"
          onClick={() => openConfirmDialog({ title: 'Reset Vault State', description: `Reset vault state for ${item.email}? They must set up their master password again.`, confirmLabel: 'Reset Vault State', confirmColor: 'primary', onConfirm: () => resetMasterPasswordState(item._id) })}
          sx={{ minHeight: 44, textTransform: 'none' }}
        >
          Reset Vault State
        </Button>
      ) : null}
      {!item.isDeleted ? (
        <Button
          size={mobileView ? 'medium' : 'small'}
          variant="outlined"
          color="warning"
          onClick={() => openConfirmDialog({ title: 'Recover Vault Keys', description: `Recover vault keys for ${item.email}? This re-wraps keys only for entries pending recovery.`, confirmLabel: 'Recover Keys', confirmColor: 'warning', onConfirm: () => recoverPasswordKeys(item._id) })}
          sx={{ minHeight: 44, textTransform: 'none' }}
        >
          Recover Keys
        </Button>
      ) : null}
      {!item.isDeleted ? (
        <Button
          size={mobileView ? 'medium' : 'small'}
          variant="outlined"
          color="error"
          onClick={() => openConfirmDialog({ title: 'Soft Delete User', description: `Soft delete ${item.email}? The account is disabled and marked deleted, but data remains for audit/recovery.`, confirmLabel: 'Soft Delete', confirmColor: 'error', onConfirm: () => softDeleteUser(item._id) })}
          sx={{ minHeight: 44, textTransform: 'none' }}
        >
          Soft Delete
        </Button>
      ) : null}
    </Stack>
  );

  const renderDesktopTable = () => (
    <TableContainer>
      <Table size="small" sx={{ minWidth: 900 }}>
        <TableHead>
          <TableRow>
            <TableCell>User</TableCell>
            <TableCell>Role</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Last Login</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {users.map((item) => (
            <TableRow key={item._id} hover sx={{ cursor: 'pointer' }} onClick={() => openUserInfoDialog(item._id)}>
              <TableCell>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.firstname} {item.lastname}</Typography>
                <Typography variant="caption" color="text.secondary">{item.email}</Typography>
              </TableCell>
              <TableCell>{getUserRoleChip(item)}</TableCell>
              <TableCell>{getUserStatusChip(item)}</TableCell>
              <TableCell><Typography variant="body2" color="text.secondary">{item.lastLogin ? new Date(item.lastLogin).toLocaleString() : 'Never'}</Typography></TableCell>
              <TableCell align="right" onClick={(event) => event.stopPropagation()}>
                {renderUserActionButtons(item)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );

  const renderMobileCardList = () => (
    <Stack spacing={1.25} sx={{ p: 1.25 }}>
      {users.map((item) => (
        <Accordion
          key={item._id}
          disableGutters
          elevation={0}
          sx={{
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 2,
            backgroundColor: 'background.paper',
            '&:before': { display: 'none' }
          }}
        >
          <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 1.5, py: 0.5 }}>
            <Stack spacing={1} sx={{ width: '100%' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1.25}>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {item.firstname} {item.lastname}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-word' }}>
                    {item.email}
                  </Typography>
                </Box>

                <Stack direction="row" spacing={0.6} sx={{ flexShrink: 0, justifyContent: 'flex-end' }}>
                  {getUserRoleChip(item)}
                  {getUserStatusChip(item)}
                </Stack>
              </Stack>

              <Typography variant="caption" color="text.secondary">
                Last login: {item.lastLogin ? new Date(item.lastLogin).toLocaleString() : 'Never'}
              </Typography>
            </Stack>
          </AccordionSummary>
          <AccordionDetails sx={{ px: 1.5, pt: 0, pb: 1.5 }}>
            <Stack spacing={1.2}>
              <Button
                variant="text"
                size="small"
                onClick={() => openUserInfoDialog(item._id)}
                sx={{ alignSelf: 'flex-start', textTransform: 'none', px: 0.5 }}
              >
                View Details
              </Button>
              {renderUserActionButtons(item, true)}
            </Stack>
          </AccordionDetails>
        </Accordion>
      ))}
    </Stack>
  );

  return (
    <div>
      <Box sx={{ p: { xs: 2, sm: 3 }, minHeight: 'calc(100vh - 64px)', bgcolor: 'background.default' }}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
            <Box>
              <Typography variant="h4" sx={{ fontWeight: 700 }}>Manage Users</Typography>
              <Typography variant="body2" color="text.secondary">Perform user lifecycle operations from this dedicated page.</Typography>
            </Box>
          </Stack>

          <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Stack spacing={1.25}>
              <TextField
                size="small"
                fullWidth
                label="Search users"
                value={search}
                onChange={(e) => { setUserPage(1); setSearch(e.target.value); }}
              />

              <Stack
                direction="row"
                spacing={0.75}
                sx={{
                  overflowX: 'auto',
                  pb: 0.5,
                  '&::-webkit-scrollbar': { height: 6 }
                }}
              >
                <Chip label="All roles" clickable color={roleFilter === '' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setRoleFilter(''); }} />
                <Chip label="Users" clickable color={roleFilter === 'user' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setRoleFilter('user'); }} />
                <Chip label="Admins" clickable color={roleFilter === 'admin' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setRoleFilter('admin'); }} />
                <Chip label="All activity" clickable color={activeFilter === '' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setActiveFilter(''); }} />
                <Chip label="Active" clickable color={activeFilter === 'true' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setActiveFilter('true'); }} />
                <Chip label="Inactive" clickable color={activeFilter === 'false' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setActiveFilter('false'); }} />
                <Chip label="Exclude deleted" clickable color={deletedFilter === 'false' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setDeletedFilter('false'); }} />
                <Chip label="Deleted only" clickable color={deletedFilter === 'true' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setDeletedFilter('true'); }} />
                <Chip label="All records" clickable color={deletedFilter === '' ? 'primary' : 'default'} onClick={() => { setUserPage(1); setDeletedFilter(''); }} />
              </Stack>
            </Stack>
          </Paper>

          <Paper sx={{ borderRadius: 2, overflow: 'hidden', border: '1px solid', borderColor: 'divider' }}>
            {loadingUsers ? (
              <Box sx={{ p: 2 }}>
                {[...Array(5)].map((_, i) => (
                  <Stack key={i} direction="row" spacing={2} alignItems="center" sx={{ mb: i === 4 ? 0 : 2 }}>
                    <Skeleton variant="text" width="25%" height={40} />
                    <Skeleton variant="text" width="15%" height={40} />
                    <Skeleton variant="text" width="15%" height={40} />
                    <Skeleton variant="text" width="20%" height={40} />
                    <Skeleton variant="rectangular" width={80} height={32} sx={{ ml: 'auto', borderRadius: 1 }} />
                  </Stack>
                ))}
              </Box>
            ) : usersError ? (
              <Box sx={{ p: 2 }}><Alert severity="error">{usersError}</Alert></Box>
            ) : (
              isMobile ? renderMobileCardList() : renderDesktopTable()
            )}

            <Divider />
            <Stack direction="row" justifyContent={isMobile ? 'space-between' : 'flex-end'} spacing={1} sx={{ p: 1.5 }}>
              <Button variant="outlined" disabled={loadingUsers || userPage <= 1} onClick={() => setUserPage((prev) => Math.max(prev - 1, 1))}>Previous</Button>
              <Button variant="outlined" disabled>Page {userPage} / {userTotalPages}</Button>
              <Button variant="outlined" disabled={loadingUsers || userPage >= userTotalPages} onClick={() => setUserPage((prev) => prev + 1)}>Next</Button>
            </Stack>
          </Paper>
        </Stack>
      </Box>

      <Dialog open={confirmDialog.open} onClose={closeConfirmDialog} fullWidth maxWidth="xs">
        <DialogTitle>{confirmDialog.title}</DialogTitle>
        <DialogContent>
          <DialogContentText>{confirmDialog.description}</DialogContentText>
        </DialogContent>
        <DialogActions sx={{ p: 2, pt: 1, gap: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
          <Button fullWidth={isMobile} onClick={closeConfirmDialog} sx={{ px: isMobile ? 3 : 2, py: isMobile ? 1.5 : 1 }}>
            Cancel
          </Button>
          <Button
            fullWidth={isMobile}
            color={confirmDialog.confirmColor}
            variant="contained"
            onClick={handleConfirmDialogAction}
            sx={{ px: isMobile ? 3 : 2, py: isMobile ? 1.5 : 1 }}
          >
            {confirmDialog.confirmLabel}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={userInfoDialogOpen} onClose={closeUserInfoDialog} fullWidth maxWidth="sm">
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
          ) : selectedUserInfo ? (
            <Stack spacing={1.25}>
              <Typography variant="body2"><strong>Name:</strong> {selectedUserInfo.firstname} {selectedUserInfo.lastname}</Typography>
              <Typography variant="body2"><strong>Email:</strong> {selectedUserInfo.email}</Typography>
              <Typography variant="body2"><strong>Role:</strong> {selectedUserInfo.role}</Typography>
              <Typography variant="body2"><strong>Mobile:</strong> {selectedUserInfo.mobile || 'N/A'}</Typography>
              <Typography variant="body2"><strong>Gender:</strong> {selectedUserInfo.gender || 'N/A'}</Typography>
              <Typography variant="body2"><strong>Email Verified:</strong> {selectedUserInfo.isEmailVerified ? 'Yes' : 'No'}</Typography>
              <Typography variant="body2"><strong>Inactivity Timeout:</strong> {selectedUserInfo.inactivityTimeout ?? 'N/A'} min</Typography>
              <Typography variant="body2"><strong>Master Password State:</strong> {selectedUserInfo.masterPasswordState}</Typography>
              <Typography variant="body2"><strong>Active:</strong> {selectedUserInfo.isActive ? 'Yes' : 'No'}</Typography>
              <Typography variant="body2"><strong>Deleted:</strong> {selectedUserInfo.isDeleted ? 'Yes' : 'No'}</Typography>
              <Typography variant="body2"><strong>Last Login:</strong> {selectedUserInfo.lastLogin ? new Date(selectedUserInfo.lastLogin).toLocaleString() : 'Never'}</Typography>
              <Typography variant="body2"><strong>Created At:</strong> {selectedUserInfo.createdAt ? new Date(selectedUserInfo.createdAt).toLocaleString() : 'N/A'}</Typography>
              <Typography variant="body2"><strong>Updated At:</strong> {selectedUserInfo.updatedAt ? new Date(selectedUserInfo.updatedAt).toLocaleString() : 'N/A'}</Typography>
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button
            fullWidth={isMobile}
            onClick={closeUserInfoDialog}
            sx={{ px: isMobile ? 3 : 2, py: isMobile ? 1.5 : 1 }}
          >
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
};

export default AdminManageUsers;
