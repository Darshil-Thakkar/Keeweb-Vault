import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import Box from '@mui/material/Box';
import Snackbar from '@mui/material/Snackbar';
import Alert from '@mui/material/Alert';
import SpeedDial from '@mui/material/SpeedDial';
import SpeedDialIcon from '@mui/material/SpeedDialIcon';
import SpeedDialAction from '@mui/material/SpeedDialAction';
import FolderIcon from '@mui/icons-material/Folder';
import LockIcon from '@mui/icons-material/Lock';
import CreditCardIcon from '@mui/icons-material/CreditCard';
import PasswordForm from './passwordform';
import FolderForm from './folderform';
import { usePasswords } from '../context/usePasswords';
import { useFolders } from '../context/FolderContext';
import { csrfFetch } from '../utils/csrf';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

const actions = [
  { icon: <LockIcon />, name: 'Password' },
  { icon: <FolderIcon />, name: 'Folder' },
  { icon: <CreditCardIcon />, name: 'Cards' },
];

const ActionButton = () => {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const isOnline = useNetworkStatus();
  const [open, setOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [importNotice, setImportNotice] = useState({ open: false, message: '', severity: 'info' });

  const showImportNotice = (message, severity = 'info') => {
    setImportNotice({ open: true, message, severity });
  };
  const { passwords = [], fetchPasswords: refreshPasswords } = usePasswords() || {};
  const { fetchFolders, folders } = useFolders() || {};
  const [isSubmitting, setIsSubmitting] = useState(false);
  const ownedPasswordsForFolderForm = passwords.filter((password) => {
    const ownerId = String(password?.userId || '').trim();
    if (!ownerId) return true;
    return ownerId === String(userId || '');
  });

  const handleOpen = () => setOpen(true);
  const handleClose = () => setOpen(false);

  const handlePasswordModalOpen = () => {
    handleClose();
    setTimeout(() => setPasswordModalOpen(true), 0);
  };
  const handlePasswordModalClose = () => setPasswordModalOpen(false);

  const handleFolderModalOpen = () => {
    handleClose();
    setTimeout(() => setFolderModalOpen(true), 0);
  };
  const handleFolderModalClose = () => setFolderModalOpen(false);

  const handleAddFolder = async (name, selectedIds) => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      const apiUrl = import.meta.env.VITE_API_URL;
      const headers = { 
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      };

      const response = await csrfFetch(`${apiUrl}/api/folder/create`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: name })
      }, apiUrl);
      
      const data = await response.json();

      if (data.success) {
        if (selectedIds && selectedIds.length > 0) {
          const folderId = data.data._id;
          await Promise.all(selectedIds.map(id => csrfFetch(`${apiUrl}/api/password/update/${id}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ folder: folderId })
          }, apiUrl)));
        }
        if (fetchFolders) fetchFolders({ silent: true });
        if (refreshPasswords) refreshPasswords({ silent: true });
        showImportNotice('Folder created successfully', 'success');
        setFolderModalOpen(false);
      } else {
        showImportNotice(data.message || 'Failed to create folder', 'error');
      }
    } catch (error) {
      console.error('Error creating folder:', error);
      showImportNotice('An error occurred while creating folder', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Box
      sx={{
        position: 'fixed',
        bottom: 32,
        right: 32,
      }}
    >
      <>
        <SpeedDial
          ariaLabel="SpeedDial for adding items"
          icon={<SpeedDialIcon />}
          onClose={handleClose}
          onOpen={isOnline ? handleOpen : undefined}
          open={open}
          FabProps={{
            disabled: !isOnline,
            sx: !isOnline ? { 
              pointerEvents: 'auto', // Allow tooltip to work even when disabled
              opacity: 0.5 
            } : {}
          }}
        >
          {actions.map((action) => (
            <SpeedDialAction
              key={action.name}
              icon={action.icon}
              tooltipTitle={action.name}
              FabProps={{ disabled: !isOnline }}
              disabled={!isOnline}
              onClick={
                action.name === 'Password'
                  ? handlePasswordModalOpen
                  : action.name === 'Folder'
                  ? handleFolderModalOpen
                  : handleClose
              }
            />
          ))}
        </SpeedDial>
        <PasswordForm
          open={passwordModalOpen}
          handleClose={handlePasswordModalClose}
          onSuccess={() => {
            if (refreshPasswords) refreshPasswords({ silent: true });
            showImportNotice('Password created successfully', 'success');
          }}
          folders={folders}
        />
        <FolderForm
          open={folderModalOpen}
          handleClose={handleFolderModalClose}
          passwords={ownedPasswordsForFolderForm}
          onSave={handleAddFolder}
          isSubmitting={isSubmitting}
        />
        <Snackbar
          open={importNotice.open}
          autoHideDuration={5000}
          onClose={() => setImportNotice(prev => ({ ...prev, open: false }))}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        >
          <Alert
            severity={importNotice.severity}
            variant="filled"
            onClose={() => setImportNotice(prev => ({ ...prev, open: false }))}
            sx={{ width: '100%' }}
          >
            {importNotice.message}
          </Alert>
        </Snackbar>
      </>
    </Box>
  );
};

export default ActionButton;