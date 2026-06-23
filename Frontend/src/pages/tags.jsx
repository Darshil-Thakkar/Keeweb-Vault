import React, { useEffect, useState, useCallback } from 'react'
import Managetags from '../components/managetags'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'
import { useTags } from '../context/TagContext'
import { usePasswords } from '../context/usePasswords'
import { useAuth } from '../context/AuthContext'

const TagsContent = ({ refreshKey }) => {
  const { isLoaded, isSignedIn } = useAuth()
  const { tags, loading: tagsLoading, fetchTags } = useTags() || { tags: [], loading: true, fetchTags: () => {} }
  const { passwords, loading: passwordsLoading } = usePasswords() || { passwords: [], loading: false }

  useEffect(() => {
    if (refreshKey > 0) fetchTags()
  }, [refreshKey, fetchTags])

  const handleFetchTags = useCallback(() => fetchTags(), [fetchTags])

  return (
    <Managetags
      tags={tags}
      passwords={passwords}
      loading={tagsLoading || passwordsLoading}
      fetchTags={handleFetchTags}
      refreshTrigger={refreshKey}
    />
  )
}

const Tags = ({ toggleTheme, themeMode }) => {
  const [refreshKey, setRefreshKey] = useState(0)
  const { lastMessage } = useKeeWebWebSocket()
  const { isLoaded, isSignedIn } = useAuth()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    if (lastMessage !== null) {
      if (lastMessage.type && lastMessage.type.startsWith('tag')) {
        setRefreshKey(prev => prev + 1)
      }
    }
  }, [lastMessage])

  if (!isLoaded || !isSignedIn) {
    return (
      <div />
    )
  }

  const content = (
    <div>
      <TagsContent refreshKey={refreshKey} />
    </div>
  )

  return content
}

export default Tags