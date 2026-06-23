import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import FormControl from '@mui/material/FormControl';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import Alert from '@mui/material/Alert';
import CircularProgress from '@mui/material/CircularProgress';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import LockIcon from '@mui/icons-material/Lock';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import { deriveKeyFromPassword, hashMasterPassword, decryptPasswordEntry, encryptPasswordEntry } from '../utils/encryption';
import { getReadableErrorMessage } from '../utils/errorMessages';
import { getMasterPasswordPolicyDescription, validateMasterPasswordStrength } from '../utils/masterPasswordPolicy';
import { setVaultStepupToken } from '../utils/vaultStepup';

const generateSaltHex = (byteLength = 16) => {
  const bytes = window.crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

const VAULT_FORCE_REVERIFY_KEY = 'vaultForceReverify';
const VAULT_CHANGE_PENDING_KEY = 'vaultMasterChangePending';

const getVaultTimeoutKey = (userId) => `vaultTimeout:${userId}`;

const broadcastVaultReverify = (payload) => {
  localStorage.setItem(VAULT_FORCE_REVERIFY_KEY, JSON.stringify({
    ...payload,
    ts: Date.now()
  }));
};

const setVaultChangePending = (isPending) => {
  if (isPending) {
    sessionStorage.setItem(VAULT_CHANGE_PENDING_KEY, String(Date.now()));
  } else {
    sessionStorage.removeItem(VAULT_CHANGE_PENDING_KEY);
  }
};

const Settings = ({ toggleTheme, themeMode }) => {
  const navigate = useNavigate();
  const { isLoaded, apiClient, getCurrentUser, userId, userData } = useAuth();
  const { lockVault } = useVault();
  const [timeout, setTimeoutValue] = useState('5');
  const [loading, setLoading] = useState(false);
  const [changingMasterPassword, setChangingMasterPassword] = useState(false);
  const [masterPasswordMessage, setMasterPasswordMessage] = useState({ type: '', text: '' });
  const [rotationProgress, setRotationProgress] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [masterPasswordForm, setMasterPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    const cachedTimeout = userId ? localStorage.getItem(getVaultTimeoutKey(userId)) : null;
    if (cachedTimeout) {
      setTimeoutValue(cachedTimeout);
    }
    if (userData && userData.inactivityTimeout) {
      const val = userData.inactivityTimeout.toString();
      setTimeoutValue(val);
      if (userId) {
        localStorage.setItem(getVaultTimeoutKey(userId), val);
      }
    }
  }, [isLoaded, userId, userData]);

  const handleTimeoutChange = async (event) => {
    const newValue = event.target.value;
    setTimeoutValue(newValue);
    if (userId) {
      localStorage.setItem(getVaultTimeoutKey(userId), newValue);
    }

    try {
      setLoading(true);
      const response = await apiClient.patch('/api/user/update', {
        inactivityTimeout: parseInt(newValue, 10)
      });
      
      if (!response.data.success) throw new Error('Failed to update timeout');
    } catch (error) {
      console.error('Error updating timeout:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleMasterPasswordFieldChange = (event) => {
    const { name, value } = event.target;
    setMasterPasswordForm((prev) => ({ ...prev, [name]: value }));
  };

  const validateMasterPasswordChange = () => {
    const { currentPassword, newPassword, confirmPassword } = masterPasswordForm;

    if (!currentPassword || !newPassword || !confirmPassword) {
      return 'All password fields are required';
    }

    if (newPassword !== confirmPassword) {
      return 'New password and confirmation do not match';
    }

    const strengthCheck = validateMasterPasswordStrength(newPassword)
    if (!strengthCheck.isValid) {
      return strengthCheck.message
    }

    if (currentPassword === newPassword) {
      return 'New password must be different from current password';
    }

    return null;
  };

  const handleChangeMasterPassword = async (event) => {
    event.preventDefault();
    if (changingMasterPassword) return;

    setMasterPasswordMessage({ type: '', text: '' });
    setRotationProgress('');

    const validationError = validateMasterPasswordChange();
    if (validationError) {
      setMasterPasswordMessage({ type: 'error', text: validationError });
      return;
    }

    const { currentPassword, newPassword } = masterPasswordForm;
    setChangingMasterPassword(true);
    setVaultChangePending(true);

    try {
      setRotationProgress('Validating current master password...');

      const currentMasterPasswordHash = await hashMasterPassword(currentPassword);
      const newMasterPasswordHash = await hashMasterPassword(newPassword);

      const verifyResponse = await apiClient.post('/api/user/verify-password', {
        masterPasswordHash: currentMasterPasswordHash
      });

      if (!verifyResponse.data?.success || !verifyResponse.data?.masterPasswordSalt) {
        throw new Error('Unable to verify current master password');
      }

      if (typeof verifyResponse.data?.vaultStepupToken === 'string' && verifyResponse.data.vaultStepupToken.trim()) {
        setVaultStepupToken(verifyResponse.data.vaultStepupToken);
      }

      const currentMasterPasswordSalt = verifyResponse.data.masterPasswordSalt;

      setRotationProgress('Exporting encrypted vault entries...');
      const entriesResponse = await apiClient.get('/api/user/master-password-entries');
      const entries = Array.isArray(entriesResponse.data?.data) ? entriesResponse.data.data : [];

      setRotationProgress('Deriving encryption keys...');
      const oldKey = await deriveKeyFromPassword(currentPassword, currentMasterPasswordSalt);
      const newMasterPasswordSalt = generateSaltHex(16);
      const newKey = await deriveKeyFromPassword(newPassword, newMasterPasswordSalt);

      const rotatedPasswords = [];
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        setRotationProgress(`Re-encrypting entries (${i + 1}/${entries.length})...`);

        let decrypted;
        try {
          decrypted = await decryptPasswordEntry(
            { encryptedData: entry.encryptedData, iv: entry.iv, authTag: entry.authTag },
            oldKey
          );
        } catch (decryptError) {
          const label = entry.title || entry.id;
          throw new Error(`Unable to decrypt vault entry \"${label}\" with current master password. Please verify from /secure and try again.`);
        }

        const reEncrypted = await encryptPasswordEntry(decrypted, newKey);
        rotatedPasswords.push({
          id: entry.id,
          version: entry.version,
          encryptedData: reEncrypted.encryptedData,
          iv: reEncrypted.iv,
          authTag: reEncrypted.authTag
        });
      }

      setRotationProgress('Committing master password change...');
      const changeResponse = await apiClient.post('/api/user/change-master-password', {
        currentMasterPasswordHash,
        newMasterPasswordHash,
        newMasterPasswordSalt,
        rotatedPasswords
      });

      if (!changeResponse.data?.success) {
        throw new Error(changeResponse.data?.message || 'Failed to change master password');
      }

      if (changeResponse.data?.newPasswordVerified !== true) {
        throw new Error('Master password update could not be confirmed. Please keep using your previous master password and try again.');
      }

      // Force a fresh unlock flow with the new master password.
      lockVault();
      await getCurrentUser();

      setMasterPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setMasterPasswordMessage({
        type: 'success',
        text: `Master password changed successfully. Re-encrypted ${changeResponse.data.rotatedCount || entries.length} entries. Please verify again to unlock vault.`
      });

      broadcastVaultReverify({
        userId,
        title: 'Master Password Updated',
        text: 'Master password changed successfully. Verify with your new master password to unlock the vault.'
      });

      navigate('/secure', {
        replace: true,
        state: {
          flashMessage: {
            severity: 'success',
            title: 'Master Password Updated',
            text: 'Master password changed successfully. Verify with your new master password to unlock the vault.'
          }
        }
      });
    } catch (error) {
      const readableMessage = getReadableErrorMessage(error, 'Failed to change master password');

      if (readableMessage.includes('Unable to decrypt vault entry')) {
        lockVault();
        broadcastVaultReverify({
          userId,
          title: 'Verification Required',
          text: readableMessage
        });
        navigate('/secure', {
          replace: true,
          state: {
            flashMessage: {
              severity: 'warning',
              title: 'Verification Required',
              text: readableMessage
            }
          }
        });
        return;
      }

      setMasterPasswordMessage({
        type: 'error',
        text: readableMessage
      });
    } finally {
      setVaultChangePending(false);
      setChangingMasterPassword(false);
      setRotationProgress('');
    }
  };

  return (
    <div>
      <Box
        sx={{
          p: { xs: 2, sm: 4 },
          minHeight: 'calc(100vh - 64px)',
          bgcolor: 'background.default'
        }}
      >
        <Box sx={{ position: 'fixed', top: { xs: 56, sm: 64 }, left: 0, right: 0, px: { xs: 2, sm: 4 }, boxSizing: 'border-box', zIndex: (theme) => theme.zIndex.appBar - 1, bgcolor: 'background.default', py: 1 }}>
          <Typography variant="h4" sx={{ fontWeight: 'bold' }}>
            Settings
          </Typography>
        </Box>
        <Box sx={{ height: { xs: 72, sm: 80 } }} />
        <List disablePadding>
          <ListItem sx={{ py: 1, px: 0, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Box sx={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: { xs: 'wrap', sm: 'nowrap' }, gap: 2 }}>
              <ListItemText 
                primary="Vault Timeout" 
                secondary="Automatically lock the vault after a period of inactivity" 
              />
              <FormControl variant="outlined" size="small" sx={{ minWidth: 150 }}>
                <Select
                  value={timeout}
                  onChange={handleTimeoutChange}
                  disabled={loading}
                >
                  <MenuItem value="2">2 Minutes</MenuItem>
                  <MenuItem value="5">5 Minutes</MenuItem>
                  <MenuItem value="10">10 Minutes</MenuItem>
                  <MenuItem value="15">15 Minutes</MenuItem>
                  <MenuItem value="30">30 Minutes</MenuItem>
                </Select>
              </FormControl>
            </Box>
          </ListItem>
        </List>

        <Paper elevation={2} sx={{ mt: 4, p: { xs: 2, sm: 3 }, borderRadius: 2 }}>
          <Typography variant="h6" sx={{ mb: 1.5, fontWeight: 700 }}>
            Change Master Password
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Your vault entries are decrypted locally in the browser and re-encrypted with the new master password before the change is saved. {getMasterPasswordPolicyDescription()}
          </Typography>

          {masterPasswordMessage.text ? (
            <Alert severity={masterPasswordMessage.type} sx={{ mb: 2 }}>
              {masterPasswordMessage.text}
            </Alert>
          ) : null}

          <Box component="form" onSubmit={handleChangeMasterPassword} sx={{ display: 'grid', gap: 2 }}>
            <TextField
              name="currentPassword"
              label="Current Master Password"
              type={showCurrentPassword ? 'text' : 'password'}
              value={masterPasswordForm.currentPassword}
              onChange={handleMasterPasswordFieldChange}
              disabled={changingMasterPassword}
              autoComplete="current-password"
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <LockIcon color="action" />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label="toggle current password visibility"
                      onClick={() => setShowCurrentPassword((prev) => !prev)}
                      edge="end"
                    >
                      {showCurrentPassword ? <VisibilityOff /> : <Visibility />}
                    </IconButton>
                  </InputAdornment>
                )
              }}
            />

            <TextField
              name="newPassword"
              label="New Master Password"
              type={showNewPassword ? 'text' : 'password'}
              value={masterPasswordForm.newPassword}
              onChange={handleMasterPasswordFieldChange}
              disabled={changingMasterPassword}
              autoComplete="new-password"
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <LockIcon color="action" />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label="toggle new password visibility"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      edge="end"
                    >
                      {showNewPassword ? <VisibilityOff /> : <Visibility />}
                    </IconButton>
                  </InputAdornment>
                )
              }}
            />

            <TextField
              name="confirmPassword"
              label="Confirm New Master Password"
              type={showConfirmPassword ? 'text' : 'password'}
              value={masterPasswordForm.confirmPassword}
              onChange={handleMasterPasswordFieldChange}
              disabled={changingMasterPassword}
              autoComplete="new-password"
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <LockIcon color="action" />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label="toggle confirm password visibility"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      edge="end"
                    >
                      {showConfirmPassword ? <VisibilityOff /> : <Visibility />}
                    </IconButton>
                  </InputAdornment>
                )
              }}
            />

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Button type="submit" variant="contained" disabled={changingMasterPassword}>
                {changingMasterPassword ? 'Changing...' : 'Change Master Password'}
              </Button>
              {changingMasterPassword ? <CircularProgress size={20} /> : null}
              {rotationProgress ? (
                <Typography variant="body2" color="text.secondary">
                  {rotationProgress}
                </Typography>
              ) : null}
            </Box>
          </Box>
        </Paper>
      </Box>
    </div>
  );
};

export default Settings;