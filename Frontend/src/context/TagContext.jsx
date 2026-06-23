import React, { createContext, useContext, useCallback } from 'react'
import { useAuth } from './AuthContext'
import { useVault } from './VaultContext'
import { useQuery, useQueryClient } from '@tanstack/react-query'

const TagContext = createContext(null)

export const TagProvider = ({ children }) => {
  const { isLoaded, isSignedIn, apiClient, userId } = useAuth()
  const { isVaultUnlocked } = useVault()
  const queryClient = useQueryClient()

  const queryEnabled = Boolean(isLoaded && isSignedIn && isVaultUnlocked && userId && apiClient)

  const {
    data: tags = [],
    isLoading,
    isFetching,
    isFetched: hasFetched,
    refetch
  } = useQuery({
    queryKey: ['tags', userId],
    queryFn: async () => {
      try {
        const response = await apiClient.get('/api/tag/get')
        const data = response?.data || {}
        if (data.success && Array.isArray(data.data)) {
          return data.data
        }
        return []
      } catch (error) {
        if (error?.name !== 'VaultLockedError' && error?.response?.status !== 401) {
          console.error('Error fetching tags:', error)
        }
        return []
      }
    },
    enabled: queryEnabled,
  })

  // Determine if it's currently loading/fetching
  const loading = (isLoading || isFetching) && queryEnabled

  const fetchTags = useCallback(async (options = {}) => {
    if (!queryEnabled) return { success: false }
    if (!options?.force) {
      const state = queryClient.getQueryState(['tags', userId])
      if (state && state.isStale === false && state.data) {
        return { success: true, data: state.data }
      }
    }
    const res = await refetch()
    return { success: res.isSuccess, data: res.data }
  }, [refetch, queryEnabled, queryClient, userId])

  const setTags = useCallback((updater) => {
    queryClient.setQueryData(['tags', userId], updater)
  }, [queryClient, userId])

  return (
    <TagContext.Provider value={{ tags, setTags, loading, fetchTags, hasFetched }}>
      {children}
    </TagContext.Provider>
  )
}

export const useTags = () => {
  return useContext(TagContext)
}