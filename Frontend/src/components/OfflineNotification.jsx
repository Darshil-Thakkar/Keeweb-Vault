import React, { useState, useEffect } from 'react';
import { Snackbar, Alert } from '@mui/material';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import WifiIcon from '@mui/icons-material/Wifi';

const OfflineNotification = () => {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [showBackOnline, setShowBackOnline] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setShowBackOnline(true);
      setTimeout(() => setShowBackOnline(false), 4000);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setShowBackOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline && !showBackOnline) return null;

  return (
    <Snackbar
      open={!isOnline || showBackOnline}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      sx={{ 
        bottom: { xs: 90, sm: 24 }, // Above mobile navbar if present
        zIndex: 9999 // Ensure it's above everything
      }} 
    >
      <Alert
        icon={!isOnline ? <WifiOffIcon fontSize="inherit" /> : <WifiIcon fontSize="inherit" />}
        severity={!isOnline ? "error" : "success"}
        variant="filled"
        sx={{ width: '100%', alignItems: 'center', boxShadow: 3 }}
      >
        {!isOnline 
          ? "No internet connection." 
          : "Back online! Connection restored."}
      </Alert>
    </Snackbar>
  );
};

export default OfflineNotification;
