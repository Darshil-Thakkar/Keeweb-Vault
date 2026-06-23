import React, { useState, useEffect, useRef } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import FolderIcon from '@mui/icons-material/Folder';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Checkbox from '@mui/material/Checkbox';
import SearchIcon from '@mui/icons-material/Search';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

const FolderForm = ({ open, handleClose, onSave, passwords = [], initialData, isSubmitting }) => {
  const [folderName, setFolderName] = useState('');
  const [checked, setChecked] = useState([]);
  const [nameError, setNameError] = useState('');
  const [passwordSearch, setPasswordSearch] = useState('');
  const isSubmittingRef = useRef(false);
  const isOnline = useNetworkStatus();

  const normalizedPasswordSearch = String(passwordSearch || '').trim().toLowerCase();
  const filteredPasswords = normalizedPasswordSearch
    ? passwords.filter((pwd) => {
      const title = String(pwd?.title || '').toLowerCase();
      return title.includes(normalizedPasswordSearch);
    })
    : passwords;

  const validateFolderName = (value) => {
    const trimmed = String(value || '').trim();

    if (!trimmed) {
      return 'Folder name is required';
    }

    if (trimmed.length > 100) {
      return 'Folder name must be 100 characters or less';
    }

    return '';
  };

  useEffect(() => {
    if (open) {
      isSubmittingRef.current = false;
      setNameError('');
      setPasswordSearch('');
      if (initialData) {
        setFolderName(initialData.title)
        setChecked(initialData.associatedPwdIds || [])
      } else {
        setFolderName('')
        setChecked([])
      }
    }
  }, [open, initialData])

  const handleToggle = (value) => () => {
    const currentIndex = checked.indexOf(value);
    const newChecked = [...checked];

    if (currentIndex === -1) {
      newChecked.push(value);
    } else {
      newChecked.splice(currentIndex, 1);
    }
    setChecked(newChecked);
  };

  const handleDialogClose = (event, reason) => {
    if (isSubmitting || isSubmittingRef.current) {
      return;
    }
    handleClose();
  };

  const handleSave = async () => {
    if (isSubmitting || isSubmittingRef.current) return;
    if (!isOnline) {
      setNameError('You are offline. Connect to the internet to save changes.');
      return;
    }

    const validationMessage = validateFolderName(folderName);
    if (validationMessage) {
      setNameError(validationMessage);
      return;
    }

    const normalizedFolderName = folderName.trim();

    if (onSave) {
      isSubmittingRef.current = true;
      try {
        await onSave(normalizedFolderName, checked);
      } finally {
        isSubmittingRef.current = false;
      }
    }
  };

  return (
    <Dialog 
      open={open} 
      onClose={handleDialogClose}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {initialData ? 'Edit Folder' : 'Add Folder'}
        <FolderIcon />
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <Box>
            <Typography variant="subtitle2">Folder Name</Typography>
            <TextField
              autoFocus
              id="folderName"
              type="text"
              fullWidth
              variant="outlined"
              size="small"
              value={folderName}
              onChange={(e) => {
                const nextValue = e.target.value;
                setFolderName(nextValue);
                if (nameError) {
                  setNameError(validateFolderName(nextValue));
                }
              }}
              error={Boolean(nameError)}
              helperText={nameError || ' '}
            />
            <Box sx={{ overflow: 'hidden', width: '100%', mt: 0.5, bgcolor: 'rgba(255, 0, 0, 0.05)', borderRadius: 1, py: 0.5 }}>
              <Typography variant="caption" sx={{ 
                color: 'red', 
                display: 'block', 
                whiteSpace: 'nowrap',
                animation: 'marquee 10s linear infinite',
                '@keyframes marquee': {
                  '0%': { transform: 'translateX(100%)' },
                  '100%': { transform: 'translateX(-100%)' }
                }
              }}>
                Note: If the selected password already exists in another folder, it will be moved to this new folder.
              </Typography>
            </Box>
          </Box>
          {passwords.length > 0 && (
            <Box>
              <Typography variant="subtitle2">Select Passwords</Typography>
              <TextField
                size="small"
                fullWidth
                placeholder="Search passwords by title"
                value={passwordSearch}
                onChange={(e) => setPasswordSearch(e.target.value)}
                sx={{ mt: 1 }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" color="action" />
                    </InputAdornment>
                  )
                }}
              />
              <List sx={{ width: '100%', bgcolor: 'background.paper', maxHeight: 200, overflow: 'auto', border: '1px solid #e0e0e0', borderRadius: 1, mt: 1 }}>
                {filteredPasswords.map((pwd, index) => {
                  const pwdId = pwd._id || pwd.id;
                  const labelId = `checkbox-list-label-${pwdId}`;
                  return (
                    <ListItem key={pwdId || index} disablePadding>
                      <ListItemButton role={undefined} onClick={handleToggle(pwdId)} dense>
                        <ListItemIcon>
                          <Checkbox
                            edge="start"
                            checked={checked.indexOf(pwdId) !== -1}
                            tabIndex={-1}
                            disableRipple
                            inputProps={{ 'aria-labelledby': labelId }}
                          />
                        </ListItemIcon>
                        <ListItemText id={labelId} primary={pwd.title} secondary={pwd.username} />
                      </ListItemButton>
                    </ListItem>
                  );
                })}
              </List>
              {filteredPasswords.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  No passwords match your search.
                </Typography>
              ) : null}
            </Box>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} color="inherit" disabled={isSubmitting}>
          Cancel
        </Button>
        <Button onClick={handleSave} variant="contained" disabled={isSubmitting || !isOnline}>
          {isSubmitting ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default FolderForm;