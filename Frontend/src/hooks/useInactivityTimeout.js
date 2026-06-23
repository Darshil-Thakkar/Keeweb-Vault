import { useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import { useAuth } from '../context/AuthContext';

const getVaultTimeoutKey = (userId) => `vaultTimeout:${userId}`;

export const useInactivityTimeout = () => {
  const navigate = useNavigate();
  const vault = useVault();
  const { userId } = useAuth();
  const timerRef = useRef(null);

  // Use a ref for vault to prevent the timer from resetting on every context update
  const vaultRef = useRef(vault);
  useEffect(() => {
    vaultRef.current = vault;
  }, [vault]);

  const handleInactivity = useCallback(() => {
    const currentVault = vaultRef.current;
    if (!currentVault?.isVaultUnlocked) return;

    console.log("Inactivity timeout reached. Locking vault...");
    
    if (currentVault.lockVault) {
      currentVault.lockVault();
    } else if (currentVault.setIsVaultUnlocked) {
      currentVault.setIsVaultUnlocked(false);
    }
    
    navigate('/secure');
  }, [navigate]);

  const resetTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);

    const scopedTimeout = userId ? localStorage.getItem(getVaultTimeoutKey(userId)) : null;
    const legacyTimeout = localStorage.getItem('vaultTimeout');
    const storedTimeout = scopedTimeout || legacyTimeout;
    const timeoutMinutes = parseInt(storedTimeout || '5', 10);
    
    // Safety check for valid number
    const validMinutes = isNaN(timeoutMinutes) || timeoutMinutes <= 0 ? 5 : timeoutMinutes;
    const timeoutMS = validMinutes * 60 * 1000;

    timerRef.current = setTimeout(handleInactivity, timeoutMS);
  }, [handleInactivity, userId]);

  useEffect(() => {
    if (!vault?.isVaultUnlocked) {
      if (timerRef.current) clearTimeout(timerRef.current);
      return;
    }

    const events = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll', 'click'];
    resetTimer();
    events.forEach(event => window.addEventListener(event, resetTimer));

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      events.forEach(event => window.removeEventListener(event, resetTimer));
    };
  }, [vault?.isVaultUnlocked, resetTimer]);
};