import React, { useEffect, useCallback } from 'react'
import YourFolder from '../components/yourfolder'
import { useFolders } from '../context/FolderContext'
import { useAuth } from '../context/AuthContext'

const FoldersContent = () => {
  const { folders, loading, fetchFolders } = useFolders() || { folders: [], loading: true, fetchFolders: () => {} }

  const handleFetchFolders = useCallback(() => fetchFolders(), [fetchFolders])

  return <YourFolder folders={folders} loading={loading} fetchFolders={handleFetchFolders} />
}

const Folders = ({ toggleTheme, themeMode }) => {
  const { isLoaded, isSignedIn } = useAuth()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  const content = (
    <div>
      <FoldersContent />
    </div>
  )

  if (!isLoaded || !isSignedIn) {
    return (
      <div />
    )
  }

  return content
}

export default Folders