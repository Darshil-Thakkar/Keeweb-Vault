import { useState, useEffect, useCallback } from 'react';
import Snackbar from '@mui/material/Snackbar';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';

/**
 * PWAUpdateNotification
 *
 * Listens for the custom `swUpdateFound` event dispatched by main.jsx
 * when a new service worker version is installed and waiting.
 * Shows a non-intrusive Snackbar prompting the user to reload.
 *
 * On "Update", it sends `SKIP_WAITING` to the new SW and reloads.
 */
const PWAUpdateNotification = () => {
  const [showUpdate, setShowUpdate] = useState(false);
  const [waitingRegistration, setWaitingRegistration] = useState(null);

  useEffect(() => {
    const handleUpdateFound = (event) => {
      setWaitingRegistration(event.detail?.registration || null);
      setShowUpdate(true);
    };

    window.addEventListener('swUpdateFound', handleUpdateFound);
    return () => window.removeEventListener('swUpdateFound', handleUpdateFound);
  }, []);

  const handleUpdate = useCallback(() => {
    if (waitingRegistration?.waiting) {
      // Tell the waiting SW to activate immediately
      waitingRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });

      // Reload once the new SW takes control
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.location.reload();
      }, { once: true });
    } else {
      // Fallback: just reload
      window.location.reload();
    }
    setShowUpdate(false);
  }, [waitingRegistration]);

  const handleDismiss = useCallback(() => {
    setShowUpdate(false);
  }, []);

  if (!showUpdate) return null;

  return (
    <Snackbar
      open={showUpdate}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      sx={{
        bottom: { xs: 90, sm: 24 },
        zIndex: 9999
      }}
    >
      <Alert
        icon={<SystemUpdateAltIcon fontSize="inherit" />}
        severity="info"
        variant="filled"
        sx={{ width: '100%', alignItems: 'center', boxShadow: 3 }}
        action={
          <>
            <Button
              color="inherit"
              size="small"
              onClick={handleDismiss}
              sx={{ textTransform: 'none', mr: 0.5 }}
            >
              Later
            </Button>
            <Button
              color="inherit"
              size="small"
              variant="outlined"
              onClick={handleUpdate}
              sx={{ textTransform: 'none', fontWeight: 600, borderColor: 'rgba(255,255,255,0.5)' }}
            >
              Update
            </Button>
          </>
        }
      >
        A new version is available.
      </Alert>
    </Snackbar>
  );
};

export default PWAUpdateNotification;
