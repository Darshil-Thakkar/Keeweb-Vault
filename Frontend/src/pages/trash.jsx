import React, { useEffect, useState } from 'react'
import DisplayTrash from '../components/displaytrash'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'

const Trash = ({ toggleTheme, themeMode }) => {
  const [refreshKey, setRefreshKey] = useState(0)
  const { lastMessage } = useKeeWebWebSocket()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    if (lastMessage !== null) {
      if (['passwordDeleted', 'passwordRestored', 'passwordPermanentlyDeleted'].includes(lastMessage.type)) {
        setRefreshKey(prev => prev + 1)
      }
    }
  }, [lastMessage])

  return (
    <div>
      <DisplayTrash key={refreshKey} />
    </div>
  )
}

export default Trash