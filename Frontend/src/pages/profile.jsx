import React, { useEffect, useState, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import Manageprofile from '../components/manageprofile'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import Skeleton from '@mui/material/Skeleton'
import Typography from '@mui/material/Typography'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import { getReadableErrorMessage } from '../utils/errorMessages'

const Profile = ({ toggleTheme, themeMode }) => {
  // Consume userData and fetchUserData from AuthContext — avoids a second /api/user/get call.
  const { isLoaded, isSignedIn, user, apiClient, userData, fetchUserData } = useAuth()
  const [loading, setLoading] = useState(!userData)
  const [error, setError] = useState(null)
  const isMounted = useRef(true)
  const { lastMessage } = useKeeWebWebSocket()

  useEffect(() => {
    isMounted.current = true
    return () => { isMounted.current = false }
  }, [])

  // If AuthContext already has userData (from login fetch), skip the fetch.
  // Otherwise fetch once on mount.
  useEffect(() => {
    if (!isLoaded) return
    if (!isSignedIn) {
      setLoading(false)
      return
    }
    if (userData) {
      setLoading(false)
      return
    }
    setLoading(true)
    fetchUserData()
      .catch((err) => {
        if (isMounted.current) setError(getReadableErrorMessage(err, 'Failed to load profile data'))
      })
      .finally(() => {
        if (isMounted.current) setLoading(false)
      })
  }, [isLoaded, isSignedIn, userData, fetchUserData])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  // Re-fetch on window focus
  const handleFocus = () => {
    if (!isLoaded || !isSignedIn) return
    fetchUserData().catch(() => {})
  }

  useEffect(() => {
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  })

  // Re-fetch on relevant socket events
  useEffect(() => {
    if (lastMessage?.type === 'userUpdated' || lastMessage?.type === 'userCreated') {
      fetchUserData().catch(() => {})
    }
  }, [lastMessage, fetchUserData])

  const handleSave = async (dataToSave) => {
    try {
      const response = await apiClient.patch('/api/user/update', {
        firstname: dataToSave.firstName ?? dataToSave.firstname ?? userData?.firstname ?? "",
        lastname: dataToSave.lastName ?? dataToSave.lastname ?? userData?.lastname ?? "",
        email: dataToSave.email ?? userData?.email ?? "",
        gender: dataToSave.gender ?? userData?.gender ?? "",
        mobile: dataToSave.mobile ?? userData?.mobile ?? "",
        inactivityTimeout: dataToSave.inactivityTimeout ?? userData?.inactivityTimeout ?? 5
      })

      if (response.data.success) {
        await fetchUserData()
      } else {
        throw new Error(response.data.message || "Update failed")
      }
      return response.data
    } catch (error) {
      console.error('API Error:', error)
      throw error
    }
  }

  // Map userData (from AuthContext) to the profile shape Manageprofile expects
  const profileData = userData ? {
    firstname: userData.firstname || "",
    lastname: userData.lastname || "",
    email: userData.email || "",
    mobile: userData.mobile || "",
    gender: userData.gender || "",
    imageUrl: userData.imageUrl || "",
    version: userData.version,
    inactivityTimeout: userData.inactivityTimeout ?? 5
  } : null

  return (
    <div>
      <Box sx={{ minHeight: 'calc(100vh - 64px)', bgcolor: 'background.default' }}>
        {loading ? (
          <Box sx={{ p: { xs: 2, sm: 4 }, maxWidth: 800, mx: 'auto' }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', mb: 4 }}>
              <Skeleton variant="circular" width={100} height={100} sx={{ mb: 2 }} />
              <Skeleton variant="text" width={150} height={32} />
              <Skeleton variant="text" width={200} height={24} />
            </Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              <Skeleton variant="rectangular" height={56} sx={{ borderRadius: 1 }} />
              <Skeleton variant="rectangular" height={56} sx={{ borderRadius: 1 }} />
              <Skeleton variant="rectangular" height={56} sx={{ borderRadius: 1 }} />
              <Skeleton variant="rectangular" height={56} sx={{ borderRadius: 1 }} />
            </Box>
          </Box>
        ) : profileData ? (
          <Manageprofile
            key={JSON.stringify(profileData)}
            onSave={handleSave}
            initialData={profileData}
            disableEmail={true}
          />
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '80vh', gap: 2 }}>
            <Typography>No user profile data found.</Typography>
            {error && (
              <Typography color="error" variant="body2">Error: {error}</Typography>
            )}
          </Box>
        )}
      </Box>
    </div>
  )
}

export default Profile
