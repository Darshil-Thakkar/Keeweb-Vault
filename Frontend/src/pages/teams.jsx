import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import Box from '@mui/material/Box';
import Avatar from '@mui/material/Avatar';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Skeleton from '@mui/material/Skeleton';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import Alert from '@mui/material/Alert';
import Tooltip from '@mui/material/Tooltip';
import GroupIcon from '@mui/icons-material/Group';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
const teamSvg = '/team.svg';
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket';
import CachedSvg from '../components/CachedSvg';

const roleColorMap = {
  owner: 'primary',
  admin: 'success',
  member: 'default'
};

const Teams = ({
  toggleTheme,
  themeMode,
  title = 'Teams',
  subtitle = 'Manage your teams and shared access.',
  showAllTeamsForAdmin = false
}) => {
  const { apiClient, isLoaded, isSignedIn, isAdmin, userEmail } = useAuth();
  const { lastMessage } = useKeeWebWebSocket();
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const hasLoadedTeamsRef = useRef(false);
  const [error, setError] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamDescription, setNewTeamDescription] = useState('');
  const [createMemberEmail, setCreateMemberEmail] = useState('');
  const [createMemberRole, setCreateMemberRole] = useState('member');
  const [createMembers, setCreateMembers] = useState([]);
  const [createError, setCreateError] = useState('');
  const [validatingCreateMember, setValidatingCreateMember] = useState(false);
  const [creating, setCreating] = useState(false);

  const [selectedTeam, setSelectedTeam] = useState(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState('');
  const [members, setMembers] = useState([]);
  const [membersDialogMode, setMembersDialogMode] = useState('view');

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [inviting, setInviting] = useState(false);

  const [editTeamName, setEditTeamName] = useState('');
  const [editTeamDescription, setEditTeamDescription] = useState('');
  const [savingTeamInfo, setSavingTeamInfo] = useState(false);
  const [teamInfoMessage, setTeamInfoMessage] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [teamToDelete, setTeamToDelete] = useState(null);
  const [deletingTeam, setDeletingTeam] = useState(false);
  const selectedTeamRole = useMemo(() => String(selectedTeam?.myRole || '').trim().toLowerCase(), [selectedTeam]);
  const canAdminManageFromThisPage = isAdmin && showAllTeamsForAdmin;

  const canManageMembers = useMemo(() => {
    return canAdminManageFromThisPage || selectedTeamRole === 'owner' || selectedTeamRole === 'admin';
  }, [selectedTeamRole, canAdminManageFromThisPage]);

  const canEditTeamInfo = useMemo(() => canAdminManageFromThisPage || selectedTeamRole === 'owner', [selectedTeamRole, canAdminManageFromThisPage]);

  const loadTeams = useCallback(async (options = {}) => {
    if (!isLoaded || !isSignedIn) return;
    const silent = options?.silent === true;
    if (!silent && !hasLoadedTeamsRef.current) {
      setLoading(true);
    }
    setError('');
    try {
      const response = await apiClient.get('/api/team/get');
      if (response?.data?.success) {
        const allTeams = Array.isArray(response.data.data) ? response.data.data : [];
        const visibleTeams = (isAdmin && !showAllTeamsForAdmin)
          ? allTeams.filter((team) => Boolean(team?.myRole))
          : allTeams;
        setTeams(visibleTeams);
        hasLoadedTeamsRef.current = true;
      } else {
        setError(response?.data?.message || 'Failed to load teams.');
      }
    } catch (loadError) {
      setError(loadError?.response?.data?.message || 'Failed to load teams.');
    } finally {
      hasLoadedTeamsRef.current = true;
      setLoading(false);
    }
  }, [apiClient, isLoaded, isSignedIn, isAdmin, showAllTeamsForAdmin]);

  const loadMembers = useCallback(async (team, mode = 'view') => {
    if (!team?._id) return;
    setSelectedTeam(team);
    setMembersDialogMode(mode);
    setMembersOpen(true);
    setMembersLoading(true);
    setMembersError('');
    setTeamInfoMessage('');
    setEditTeamName(String(team?.name || ''));
    setEditTeamDescription(String(team?.description || ''));

    try {
      const response = await apiClient.get(`/api/team/members/${team._id}`);
      if (response?.data?.success) {
        setMembers(Array.isArray(response.data?.data?.members) ? response.data.data.members : []);
      } else {
        setMembersError(response?.data?.message || 'Failed to load team members.');
      }
    } catch (loadError) {
      setMembersError(loadError?.response?.data?.message || 'Failed to load team members.');
    } finally {
      setMembersLoading(false);
    }
  }, [apiClient]);

  useEffect(() => {
    loadTeams();
  }, [loadTeams]);

  useEffect(() => {
    if (!lastMessage?.type) return;
    if (String(lastMessage.type).startsWith('team')) {
      loadTeams({ silent: true });
    }
  }, [lastMessage, loadTeams]);

  const resetCreateDialog = () => {
    setCreateOpen(false);
    setNewTeamName('');
    setNewTeamDescription('');
    setCreateMemberEmail('');
    setCreateMemberRole('member');
    setCreateMembers([]);
    setCreateError('');
  };

  const addMemberToCreateList = async () => {
    const email = String(createMemberEmail || '').trim().toLowerCase();
    const currentUserEmail = String(userEmail || '').trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email)) {
      setCreateError('Enter a valid email address before adding a member.');
      return;
    }

    const exists = createMembers.some((member) => String(member.email) === email);
    if (exists) {
      setCreateError('This email is already in the invite list.');
      return;
    }

    if (currentUserEmail && email === currentUserEmail) {
      setCreateError('You are already the team owner. Please add another member email.');
      return;
    }

    setValidatingCreateMember(true);
    try {
      const response = await apiClient.get('/api/team/member-lookup', {
        params: { email }
      });

      if (!response?.data?.success) {
        setCreateError(response?.data?.message || 'Unable to validate member email.');
        return;
      }
    } catch (lookupError) {
      setCreateError(lookupError?.response?.data?.message || 'Member email was not found as an active user.');
      return;
    } finally {
      setValidatingCreateMember(false);
    }

    setCreateMembers((prev) => [...prev, { email, role: createMemberRole }]);
    setCreateMemberEmail('');
    setCreateMemberRole('member');
    setCreateError('');
  };

  const removeMemberFromCreateList = (email) => {
    setCreateMembers((prev) => prev.filter((member) => member.email !== email));
  };

  const createTeam = async () => {
    if (creating || validatingCreateMember) return;

    const normalizedName = String(newTeamName || '').trim();
    const currentUserEmail = String(userEmail || '').trim().toLowerCase();
    if (!normalizedName) return;

    if (currentUserEmail && createMembers.some((member) => String(member.email || '').trim().toLowerCase() === currentUserEmail)) {
      setCreateError('You cannot invite your own email. Remove it from the member list and try again.');
      return;
    }

    if (createMembers.length < 1) {
      setCreateError('Add at least one member so the team has at least two members (including you).');
      return;
    }

    setCreateError('');
    setCreating(true);
    try {
      const response = await apiClient.post('/api/team/create', {
        name: normalizedName,
        description: String(newTeamDescription || '').trim()
      });

      if (response?.data?.success) {
        const createdTeamId = response?.data?.data?._id;
        const inviteFailures = [];

        if (createdTeamId && createMembers.length) {
          for (const pendingMember of createMembers) {
            try {
              const inviteResponse = await apiClient.post(`/api/team/member/${createdTeamId}`, {
                email: pendingMember.email,
                role: pendingMember.role
              });
              if (!inviteResponse?.data?.success) {
                inviteFailures.push(pendingMember.email);
              }
            } catch {
              inviteFailures.push(pendingMember.email);
            }
          }
        }

        const successfulInvites = createMembers.length - inviteFailures.length;

        if (createdTeamId && successfulInvites < 1) {
          try {
            await apiClient.delete(`/api/team/delete/${createdTeamId}`);
          } catch {
            // Best effort cleanup when all invites fail.
          }
          setCreateError('Team was not created because no invited members could be added. Please verify member emails and try again.');
          return;
        }

        if (inviteFailures.length) {
          setError(`Team created, but ${inviteFailures.length} member invite(s) failed.`);
        }

        resetCreateDialog();
        await loadTeams({ silent: true });
      } else {
        setCreateError(response?.data?.message || 'Failed to create team.');
      }
    } catch (createTeamError) {
      setCreateError(createTeamError?.response?.data?.message || 'Failed to create team.');
    } finally {
      setCreating(false);
    }
  };

  const addMember = async () => {
    if (inviting) return;

    if (!selectedTeam?._id || !inviteEmail.trim()) return;
    if (!canManageMembers) return;
    setInviting(true);
    try {
      const response = await apiClient.post(`/api/team/member/${selectedTeam._id}`, {
        email: inviteEmail.trim().toLowerCase(),
        role: inviteRole
      });
      if (response?.data?.success) {
        setInviteEmail('');
        setInviteRole('member');
        await loadMembers(selectedTeam);
        await loadTeams({ silent: true });
      }
    } catch (addError) {
      setMembersError(addError?.response?.data?.message || 'Failed to add member.');
    } finally {
      setInviting(false);
    }
  };

  const removeMember = async (memberUserId) => {
    if (!selectedTeam?._id || !memberUserId) return;
    try {
      const response = await apiClient.delete(`/api/team/member/${selectedTeam._id}/${memberUserId}`);
      if (response?.data?.success) {
        await loadMembers(selectedTeam);
        await loadTeams({ silent: true });
      }
    } catch (removeError) {
      setMembersError(removeError?.response?.data?.message || 'Failed to remove member.');
    }
  };

  const saveTeamInfo = async () => {
    if (savingTeamInfo || !selectedTeam?._id || !canEditTeamInfo) return;

    const normalizedName = String(editTeamName || '').trim();
    if (!normalizedName) {
      setTeamInfoMessage('Team name is required.');
      return;
    }

    setSavingTeamInfo(true);
    setTeamInfoMessage('');
    try {
      const response = await apiClient.patch(`/api/team/update/${selectedTeam._id}`, {
        name: normalizedName,
        description: String(editTeamDescription || '').trim()
      });

      if (response?.data?.success) {
        const updatedTeam = response?.data?.data || {};
        setSelectedTeam((prev) => ({ ...(prev || {}), ...updatedTeam }));
        setTeams((prev) => prev.map((team) => (
          String(team._id) === String(updatedTeam._id || selectedTeam._id)
            ? { ...team, ...updatedTeam }
            : team
        )));
        setTeamInfoMessage('Team information updated.');
      } else {
        setTeamInfoMessage(response?.data?.message || 'Failed to update team information.');
      }
    } catch (saveError) {
      setTeamInfoMessage(saveError?.response?.data?.message || 'Failed to update team information.');
    } finally {
      setSavingTeamInfo(false);
    }
  };

  const openDeleteTeamDialog = (team) => {
    setTeamToDelete(team || null);
    setDeleteDialogOpen(true);
  };

  const deleteTeam = async () => {
    if (!teamToDelete?._id || deletingTeam) return;
    setDeletingTeam(true);
    try {
      const response = await apiClient.delete(`/api/team/delete/${teamToDelete._id}`);
      if (response?.data?.success) {
        setDeleteDialogOpen(false);
        setTeamToDelete(null);
        if (selectedTeam?._id === teamToDelete._id) {
          setMembersOpen(false);
          setSelectedTeam(null);
        }
        await loadTeams({ silent: true });
      } else {
        setError(response?.data?.message || 'Failed to delete team.');
      }
    } catch (deleteError) {
      setError(deleteError?.response?.data?.message || 'Failed to delete team.');
    } finally {
      setDeletingTeam(false);
    }
  };

  return (
    <Box sx={{ width: '100%', bgcolor: 'background.default', minHeight: '100vh' }}>
      <Box sx={{ width: '100%', px: { xs: 1, sm: 2 }, py: { xs: 2, sm: 3 }, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>

      <Box
        sx={{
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
          px: { xs: 1, sm: 2 },
          boxSizing: 'border-box',
          zIndex: (theme) => theme.zIndex.appBar - 1,
          bgcolor: 'background.default',
          py: { xs: 2, sm: 2 },
          mb: 1
        }}
      >
        <Box sx={{ width: { xs: '100%', sm: 'auto' } }}>
          <Typography variant="h4" sx={{ fontWeight: 'bold', color: 'text.primary', width: { xs: '100%', sm: 'auto' }, textAlign: { xs: 'center', sm: 'left' }, fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: { xs: 'center', sm: 'left' } }}>
            {subtitle}
          </Typography>
        </Box>
        <Box sx={{ width: { xs: '100%', sm: 'auto' }, display: 'flex', justifyContent: { xs: 'center', sm: 'flex-end' } }}>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)} sx={{ width: { xs: '100%', sm: 'auto' } }}>
            Add Team
          </Button>
        </Box>
      </Box>

      <Box sx={{ width: '100%', mt: { xs: 18, sm: 13 } }}>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}

        {loading ? (
          <Box
            sx={{
              width: '100%',
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' },
              gap: 1.5
            }}
          >
            {[...Array(8)].map((_, i) => (
              <Skeleton key={i} variant="rectangular" height={160} sx={{ borderRadius: 2 }} />
            ))}
          </Box>
        ) : !teams.length ? (
          <Box sx={{ width: '100%', textAlign: 'center', py: 7, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <CachedSvg src={teamSvg} alt="No teams" sx={{ width: 150, height: 150, mb: 2, mx: 'auto' }} />
            <Typography color="text.secondary">No teams found</Typography>
          </Box>
        ) : (
          <Box
            sx={{
              width: '100%',
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' },
              gap: 1.5
            }}
          >
            {teams.map((team) => {
              const teamRole = String(team?.myRole || '').trim().toLowerCase();
              const canEditTeam = canAdminManageFromThisPage || teamRole === 'owner' || teamRole === 'admin';
              const canDeleteTeam = canAdminManageFromThisPage || teamRole === 'owner';
              return (
                <Card
                  key={team._id}
                  onClick={() => loadMembers(team, 'view')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      loadMembers(team, 'view');
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  sx={{
                    borderRadius: 2,
                    border: '1px solid',
                    borderColor: 'rgba(9, 30, 66, 0.14)',
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    bgcolor: 'background.paper',
                    boxShadow: '0 1px 4px rgba(9, 30, 66, 0.12)',
                    transition: 'transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease',
                    cursor: 'pointer',
                    '&:hover': {
                      transform: 'translateY(-1px)',
                      borderColor: 'primary.main',
                      boxShadow: '0 6px 14px rgba(9, 30, 66, 0.18)'
                    }
                  }}
                >
                  <CardContent sx={{ pb: 1.25 }}>
                    <Typography
                      variant="caption"
                      sx={{
                        display: 'inline-block',
                        px: 1,
                        py: 0.25,
                        borderRadius: 1,
                        bgcolor: 'action.hover',
                        color: 'text.secondary',
                        fontWeight: 700,
                        letterSpacing: 0.6,
                        mb: 1
                      }}
                    >
                      Team ID: {String(team.teamId || `TEAM-${String(team._id || '').slice(-8).toUpperCase()}`)}
                    </Typography>
                    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
                      <Avatar sx={{ width: 38, height: 38, borderRadius: 1.5, bgcolor: 'rgba(0, 82, 204, 0.12)', color: 'primary.main' }}>
                        <GroupIcon fontSize="small" />
                      </Avatar>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>{team.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {team.memberCount || 0} member{Number(team.memberCount || 0) === 1 ? '' : 's'}
                        </Typography>
                      </Box>
                    </Stack>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{
                        minHeight: 40,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden'
                      }}
                    >
                      {team.description || 'No description added yet.'}
                    </Typography>
                    <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                      <Chip
                        size="small"
                        label={String(team.myRole || (isAdmin ? 'admin' : 'member')).toUpperCase()}
                        sx={{
                          height: 22,
                          borderRadius: 1,
                          fontWeight: 700,
                          letterSpacing: 0.3,
                          bgcolor: 'rgba(0, 82, 204, 0.1)',
                          color: 'primary.main'
                        }}
                      />
                    </Stack>
                  </CardContent>
                  <Divider />
                  <CardActions sx={{ px: 1.5, py: 1, justifyContent: 'flex-end', mt: 'auto', bgcolor: 'rgba(9, 30, 66, 0.02)' }}>
                    <Stack direction="row" spacing={0.5}>
                      {canEditTeam ? (
                        <Tooltip title="Edit team">
                          <IconButton
                            color="primary"
                            size="small"
                            onClick={(event) => {
                              event.stopPropagation();
                              loadMembers(team, 'edit');
                            }}
                          >
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      ) : null}
                      {canDeleteTeam ? (
                        <Tooltip title="Delete team">
                          <IconButton
                            color="error"
                            size="small"
                            onClick={(event) => {
                              event.stopPropagation();
                              openDeleteTeamDialog(team);
                            }}
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      ) : null}
                    </Stack>
                  </CardActions>
                </Card>
              );
            })}
          </Box>
        )}
      </Box>

      <Dialog open={createOpen} onClose={resetCreateDialog} fullWidth maxWidth="sm" PaperProps={{ sx: { overflow: 'hidden', borderRadius: 3 } }}>
        <DialogTitle sx={{ py: 1.5, bgcolor: 'primary.main', color: 'primary.contrastText' }}>Create Team</DialogTitle>
        <DialogContent sx={{ pt: 3 }}>
          {createError ? <Alert severity="error" sx={{ mb: 1.5 }}>{createError}</Alert> : null}

          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <TextField label="Team name" fullWidth value={newTeamName} onChange={(e) => setNewTeamName(e.target.value)} />
            <TextField
              label="Description"
              fullWidth
              multiline
              rows={3}
              value={newTeamDescription}
              onChange={(e) => setNewTeamDescription(e.target.value)}
            />

            <Typography variant="subtitle2" sx={{ fontWeight: 700, pt: 0.5 }}>Members</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField
                label="Member email"
                fullWidth
                size="small"
                value={createMemberEmail}
                onChange={(e) => setCreateMemberEmail(e.target.value)}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <MailOutlineIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                    </InputAdornment>
                  )
                }}
              />
              <TextField
                select
                SelectProps={{ native: true }}
                label="Role"
                size="small"
                value={createMemberRole}
                onChange={(e) => setCreateMemberRole(e.target.value)}
                sx={{ minWidth: { xs: '100%', sm: 130 } }}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </TextField>
              <Button
                variant="outlined"
                startIcon={<AddCircleOutlineIcon />}
                onClick={addMemberToCreateList}
                disabled={validatingCreateMember}
                sx={{
                  minWidth: { xs: '100%', sm: 96 },
                  height: 40,
                  borderRadius: 2,
                  textTransform: 'none',
                  fontWeight: 600
                }}
              >
                {validatingCreateMember ? 'Adding...' : 'Add'}
              </Button>
            </Stack>

            {createMembers.length ? (
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                {createMembers.map((member) => (
                  <Stack key={member.email} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                    <Typography variant="body2" sx={{ minWidth: 0 }} noWrap>{member.email}</Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Chip size="small" label={member.role} color={roleColorMap[String(member.role || 'member')] || 'default'} />
                      <IconButton size="small" color="error" onClick={() => removeMemberFromCreateList(member.email)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>No members queued yet.</Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={resetCreateDialog}>Cancel</Button>
          <Button variant="contained" onClick={createTeam} disabled={creating || validatingCreateMember || !newTeamName.trim() || createMembers.length < 1}>
            {creating ? 'Creating...' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={membersOpen} onClose={() => setMembersOpen(false)} fullWidth maxWidth="md" PaperProps={{ sx: { overflow: 'hidden' } }}>
        <DialogTitle sx={{ bgcolor: 'primary.main', color: 'primary.contrastText' }}>
          {membersDialogMode === 'edit' ? 'Edit Team' : `${selectedTeam?.name || 'Team'} Members`}
        </DialogTitle>
        <DialogContent sx={{ pt: 4 }}>
          {membersError ? <Alert severity="error" sx={{ mb: 2 }}>{membersError}</Alert> : null}

          {membersDialogMode === 'edit' && canEditTeamInfo ? (
            <Paper variant="outlined" sx={{ p: 1.5, mb: 2, mt: 1, borderRadius: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>Edit Team Information</Typography>
              <Stack spacing={1}>
                <TextField label="Team name" size="small" fullWidth value={editTeamName} onChange={(e) => setEditTeamName(e.target.value)} />
                <TextField
                  label="Description"
                  size="small"
                  fullWidth
                  multiline
                  rows={2}
                  value={editTeamDescription}
                  onChange={(e) => setEditTeamDescription(e.target.value)}
                />
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="caption" color="text.secondary">Only team owner can update name and description.</Typography>
                  <Button variant="contained" size="small" onClick={saveTeamInfo} disabled={savingTeamInfo || !String(editTeamName || '').trim()}>
                    {savingTeamInfo ? 'Saving...' : 'Save Team'}
                  </Button>
                </Stack>
                {teamInfoMessage ? (
                  <Alert severity={teamInfoMessage.toLowerCase().includes('updated') ? 'success' : 'error'}>{teamInfoMessage}</Alert>
                ) : null}
              </Stack>
            </Paper>
          ) : null}

          {membersDialogMode === 'edit' && canManageMembers ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
              <TextField label="Member email" fullWidth size="small" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
              <TextField
                select
                SelectProps={{ native: true }}
                label="Role"
                size="small"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                sx={{ minWidth: 130 }}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </TextField>
              <Button variant="contained" startIcon={<PersonAddAlt1Icon />} onClick={addMember} disabled={inviting || !inviteEmail.trim()}>
                Add
              </Button>
            </Stack>
          ) : null}

          {membersLoading ? (
            <Stack spacing={1}>
              {[...Array(3)].map((_, i) => (
                <Card key={i} variant="outlined">
                  <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                      <Box sx={{ minWidth: 0, width: '100%' }}>
                        <Skeleton variant="text" width="40%" />
                        <Skeleton variant="text" width="60%" />
                      </Box>
                      <Skeleton variant="rectangular" width={60} height={24} sx={{ borderRadius: 1 }} />
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          ) : (
            <Stack spacing={1}>
              {members.map((member) => (
                <Card key={member.userId} variant="outlined">
                  <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }} noWrap>{member.name || member.email}</Typography>
                        <Typography variant="body2" color="text.secondary" noWrap>{member.email}</Typography>
                      </Box>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Chip size="small" label={member.role} color={roleColorMap[String(member.role || 'member')] || 'default'} />
                        {membersDialogMode === 'edit' && canManageMembers && member.role !== 'owner' ? (
                          <IconButton size="small" color="error" onClick={() => removeMember(member.userId)}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        ) : null}
                      </Stack>
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMembersOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Delete Team</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to delete "{teamToDelete?.name || 'this team'}"?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)} disabled={deletingTeam}>Cancel</Button>
          <Button onClick={deleteTeam} color="error" variant="contained" disabled={deletingTeam}>
            {deletingTeam ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
      </Box>
    </Box>
  );
};

export default Teams;
