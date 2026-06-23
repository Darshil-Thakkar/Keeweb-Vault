import React from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import ShareIcon from '@mui/icons-material/Share';
import Alert from '@mui/material/Alert';
import CircularProgress from '@mui/material/CircularProgress';
import { useEffect, useMemo, useState } from 'react';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

const ShareForm = ({ open, handleClose, passwordTitle, onSubmit, teams = [], targetLabel = 'password' }) => {
  const [recipientType, setRecipientType] = useState('user');
  const [email, setEmail] = useState('');
  const [teamId, setTeamId] = useState('');
  const [validityMode, setValidityMode] = useState('');
  const [validityExpiresAt, setValidityExpiresAt] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const isOnline = useNetworkStatus();
  const teamOptions = useMemo(() => {
    const input = Array.isArray(teams) ? teams : [];
    const byTeamId = new Map();
    input.forEach((team) => {
      const myRole = String(team?.myRole || '').trim().toLowerCase();
      const isMember = myRole === 'owner' || myRole === 'admin' || myRole === 'member';
      if (!isMember) return;

      const teamIdKey = String(team?.teamId || `TEAM-${String(team?._id || '').slice(-8).toUpperCase()}`).trim();
      if (!teamIdKey || byTeamId.has(teamIdKey)) return;
      byTeamId.set(teamIdKey, team);
    });
    return Array.from(byTeamId.values());
  }, [teams]);

  useEffect(() => {
    if (!open) return;
    setRecipientType('user');
    setEmail('');
    setTeamId('');
    setValidityMode('');
    setValidityExpiresAt('');
    setMessage('');
    setSubmitting(false);
    setError('');
  }, [open]);

  const handleSubmit = async () => {
    if (submitting) return;
    if (!isOnline) {
      setError('You are offline. Connect to the internet to share.');
      return;
    }

    setError('');
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (recipientType === 'user') {
      if (!normalizedEmail) {
        setError('Recipient email is required.');
        return;
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(normalizedEmail)) {
        setError('Enter a valid recipient email address.');
        return;
      }
    } else if (!teamId) {
      setError('Please select a team.');
      return;
    }

    if (!validityMode) {
      setError('Please choose a validity option.');
      return;
    }

    if (validityMode === 'expires' && !validityExpiresAt) {
      setError('Please select a validity expiry date/time.');
      return;
    }

    if (validityMode === 'expires' && validityExpiresAt) {
      const parsed = new Date(validityExpiresAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setError('Validity expiry must be a future date/time.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const result = await onSubmit?.({
        recipientType,
        email: normalizedEmail,
        teamId,
        validityExpiresAt: validityMode === 'never' ? null : validityExpiresAt,
        message: String(message || '').trim()
      });

      if (result?.success === false) {
        setError(result?.message || 'Failed to share password.');
        return;
      }

      handleClose();
    } catch (submitError) {
      setError(submitError?.message || 'Failed to share password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog 
      open={open} 
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        Share {passwordTitle || targetLabel}
        <ShareIcon />
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 2 }}>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <Box>
            <Typography variant="subtitle2">
              Share With <Box component="span" sx={{ color: 'error.main' }}>*</Box>
            </Typography>
            <TextField
              id="recipient-type"
              select
              fullWidth
              variant="outlined"
              size="small"
              value={recipientType}
              onChange={(e) => setRecipientType(e.target.value)}
              disabled={submitting}
              SelectProps={{ native: true }}
            >
              <option value="user">Individual user</option>
              <option value="team">Team</option>
            </TextField>
          </Box>

          {recipientType === 'user' ? (
          <Box>
            <Typography variant="subtitle2">
              Recipient Email <Box component="span" sx={{ color: 'error.main' }}>*</Box>
            </Typography>
            <TextField
              autoFocus
              id="email"
              type="email"
              autoComplete="off"
              inputProps={{ autoComplete: 'off' }}
              placeholder="Enter recipient email"
              fullWidth
              variant="outlined"
              size="small"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
            />
          </Box>
          ) : (
            <Box>
              <Typography variant="subtitle2">
                Team <Box component="span" sx={{ color: 'error.main' }}>*</Box>
              </Typography>
              <TextField
                id="team-id"
                select
                fullWidth
                variant="outlined"
                size="small"
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                disabled={submitting || !teamOptions.length}
                SelectProps={{ native: true }}
              >
                <option value="">{teamOptions.length ? 'Select a team' : 'No teams available'}</option>
                {teamOptions.map((team) => (
                  <option key={team._id} value={team._id}>
                    {team.name} (ID: {String(team.teamId || `TEAM-${String(team._id || '').slice(-8).toUpperCase()}`)})
                  </option>
                ))}
              </TextField>
            </Box>
          )}
          <Box>
            <Typography variant="subtitle2">
              Validity <Box component="span" sx={{ color: 'error.main' }}>*</Box>
            </Typography>
            <TextField
              id="validity-mode"
              select
              fullWidth
              variant="outlined"
              size="small"
              value={validityMode}
              onChange={(e) => setValidityMode(e.target.value)}
              disabled={submitting}
              SelectProps={{ native: true }}
            >
              <option value="">Select validity</option>
              <option value="expires">Set expiry</option>
              <option value="never">Never</option>
            </TextField>
          </Box>
          {validityMode === 'expires' ? (
            <Box>
              <Typography variant="subtitle2">Validity Expires At</Typography>
              <TextField
                id="validity-datetime"
                type="datetime-local"
                fullWidth
                variant="outlined"
                size="small"
                value={validityExpiresAt}
                onChange={(e) => setValidityExpiresAt(e.target.value)}
                disabled={submitting}
              />
            </Box>
          ) : null}
          <Box>
            <Typography variant="subtitle2">Message</Typography>
            <TextField
              id="message"
              multiline
              rows={4}
              fullWidth
              variant="outlined"
              size="small"
              placeholder="Add a message..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={submitting}
            />
          </Box>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} color="inherit" disabled={submitting}>
          Cancel
        </Button>
        <Button onClick={handleSubmit} variant="contained" disabled={submitting || !isOnline}>
          {submitting ? <CircularProgress size={18} color="inherit" /> : 'Share'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default ShareForm;