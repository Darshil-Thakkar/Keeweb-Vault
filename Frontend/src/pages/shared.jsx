import React, { useEffect, useState, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import YourFolder from '../components/yourfolder'
import Yourpassword from '../components/yourpassword'
import { useFolders } from '../context/FolderContext'
import { usePasswords } from '../context/usePasswords'
import Box from '@mui/material/Box'
import Tabs from '@mui/material/Tabs'
import Tab from '@mui/material/Tab'
import Typography from '@mui/material/Typography'
import LockIcon from '@mui/icons-material/Lock'
import FolderIcon from '@mui/icons-material/Folder'

const SharedContent = () => {
  const location = useLocation()
  const [tab, setTab] = useState('passwords')
  const { passwords, loading: passwordsLoading, fetchPasswords } = usePasswords() || { passwords: [], loading: true, fetchPasswords: () => {} }
  const { folders, loading: foldersLoading, fetchFolders } = useFolders() || { folders: [], loading: true, fetchFolders: () => {} }

  useEffect(() => {
    const hasFolderFocus = Boolean(String(location?.state?.folderId || '').trim())
    const hasPasswordFocus = Boolean(String(location?.state?.passwordId || '').trim())

    if (hasFolderFocus) {
      setTab('folders')
      return
    }

    if (hasPasswordFocus) {
      setTab('passwords')
    }
  }, [location.key, location?.state])

  const handleFetchPasswords = useCallback(() => fetchPasswords({ silent: true }), [fetchPasswords])
  const handleFetchFolders = useCallback(() => fetchFolders({ silent: true }), [fetchFolders])

  return (
    <Box sx={{ width: '100%' }}>
      <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2 }}>
        <Typography variant="h4" sx={{ fontWeight: 'bold', color: 'text.primary', mb: 1.5, fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>
          Shared Data
        </Typography>
        <Tabs
          value={tab}
          onChange={(_, nextTab) => setTab(nextTab)}
          variant="fullWidth"
          sx={{
            bgcolor: 'background.paper',
            borderRadius: 2,
            border: '1px solid',
            borderColor: 'divider',
            minHeight: 40,
            '& .MuiTab-root': {
              minHeight: 40,
              py: 0.25,
              px: 1,
              fontSize: { xs: '0.78rem', sm: '0.85rem' },
              fontWeight: 600,
              textTransform: 'none'
            },
            '& .MuiSvgIcon-root': {
              fontSize: 16
            }
          }}
        >
          <Tab icon={<LockIcon />} iconPosition="start" label="Passwords" value="passwords" />
          <Tab icon={<FolderIcon />} iconPosition="start" label="Folders" value="folders" />
        </Tabs>
      </Box>

      {tab === 'passwords' ? (
        <Yourpassword
          passwords={passwords}
          loading={passwordsLoading}
          fetchPasswords={handleFetchPasswords}
          viewMode="shared"
          embedded
          hideTopHeader
        />
      ) : (
        <YourFolder
          folders={folders}
          loading={foldersLoading}
          fetchFolders={handleFetchFolders}
          viewMode="shared"
          embedded
          hideTopHeader
        />
      )}
    </Box>
  )
}

const Shared = ({ toggleTheme, themeMode }) => {
  const { isLoaded, isSignedIn } = useAuth()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  if (!isLoaded || !isSignedIn) {
    return (
      <div />
    )
  }

  const content = (
    <div>
      <SharedContent />
    </div>
  )

  return content
}

export default Shared
