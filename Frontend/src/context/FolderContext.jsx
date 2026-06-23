import React, { createContext, useContext, useCallback, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { useVault } from './VaultContext';
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket';
import { useQuery, useQueryClient } from '@tanstack/react-query';

const FolderContext = createContext(null);

const getFolderId = (folder) => {
  if (!folder) return null;
  if (typeof folder === 'string' || typeof folder === 'number') return String(folder);
  return String(folder._id || folder.id || '');
};

const hasRenderableFolderFields = (folder) => {
  if (!folder || typeof folder !== 'object') return false;
  const hasTitle = String(folder?.title || '').trim().length > 0;
  const hasOwner = folder?.userId != null;
  return hasTitle && hasOwner;
};

export const FolderProvider = ({ children }) => {
  const { isLoaded, isSignedIn, userId, apiClient } = useAuth();
  const { isVaultUnlocked } = useVault();
  const { lastMessage } = useKeeWebWebSocket();
  const queryClient = useQueryClient();

  const queryEnabled = Boolean(isLoaded && isSignedIn && isVaultUnlocked && userId && apiClient);

  const {
    data: folders = [],
    isLoading,
    isFetching,
    isFetched: hasFetched,
    refetch
  } = useQuery({
    queryKey: ['folders', userId],
    queryFn: async () => {
      try {
        const response = await apiClient.get('/api/folder/get');
        const data = response?.data || {};
        if (data.success && Array.isArray(data.data)) {
          return data.data;
        }
        return [];
      } catch (error) {
        console.error('Error fetching folders:', error);
        return [];
      }
    },
    enabled: queryEnabled,
  });

  const loading = (isLoading || isFetching) && queryEnabled;

  const fetchFolders = useCallback(async (options = {}) => {
    if (!queryEnabled) return;
    if (!options?.force) {
      const state = queryClient.getQueryState(['folders', userId]);
      if (state && state.isStale === false) return;
    }
    await refetch();
  }, [refetch, queryEnabled, queryClient, userId]);

  const setFolders = useCallback((updater) => {
    queryClient.setQueryData(['folders', userId], updater);
  }, [queryClient, userId]);

  useEffect(() => {
    if (lastMessage && isVaultUnlocked) {
      if (lastMessage.type === 'vaultSecurityEvent') {
        const payload = lastMessage.data || {}
        if (payload.type === 'vaultRecoveryCompleted') {
          fetchFolders({ force: true })
        }
        return
      }

      if (lastMessage.type === 'sharedDataChanged') {
        fetchFolders({ force: true })
        return
      }

      if (!lastMessage.type || !lastMessage.type.startsWith('folder')) {
        return;
      }

      if (lastMessage.type === 'folderCreated' || lastMessage.type === 'folderUpdated') {
        const incoming = lastMessage.data;
        const incomingId = getFolderId(incoming);

        if (!incoming || !incomingId) {
          fetchFolders({ force: true });
          return;
        }

        const incomingRenderable = hasRenderableFolderFields(incoming);

        setFolders((prev = []) => {
          const existingIndex = prev.findIndex((f) => getFolderId(f) === incomingId);

          if (existingIndex === -1 && !incomingRenderable) {
            fetchFolders({ force: true });
            return prev;
          }

          if (existingIndex === -1) {
            return [...prev, incoming].sort((a, b) =>
              String(a?.title || '').localeCompare(String(b?.title || ''), undefined, { sensitivity: 'base' })
            );
          }

          if (!incomingRenderable) {
            fetchFolders({ force: true });
            return prev;
          }

          const next = [...prev];
          next[existingIndex] = {
            ...next[existingIndex],
            ...incoming
          };
          return next.sort((a, b) =>
            String(a?.title || '').localeCompare(String(b?.title || ''), undefined, { sensitivity: 'base' })
          );
        });
      }

      if (lastMessage.type === 'folderDeleted') {
        const deletedId = getFolderId(lastMessage.id || lastMessage.data);
        if (!deletedId) {
          fetchFolders({ force: true });
          return;
        }

        setFolders((prev = []) => prev.filter((f) => getFolderId(f) !== deletedId));
      }
    }
  }, [lastMessage, fetchFolders, isVaultUnlocked, setFolders]);

  return (
    <FolderContext.Provider value={{ folders, loading, hasFetched, fetchFolders, setFolders }}>
      {children}
    </FolderContext.Provider>
  );
};

export const useFolders = () => {
  return useContext(FolderContext);
};