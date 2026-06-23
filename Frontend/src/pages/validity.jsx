import React, { useEffect, useState } from 'react'
import DisplayValidity from '../components/displayvalidity'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'

const Validity = ({ toggleTheme, themeMode }) => {
  const [refreshKey, setRefreshKey] = useState(0)
  const { lastMessage } = useKeeWebWebSocket()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    if (lastMessage !== null) {
      if (['passwordCreated', 'passwordUpdated', 'passwordDeleted', 'passwordRestored', 'passwordPermanentlyDeleted'].includes(lastMessage.type)) {
        setRefreshKey(prev => prev + 1)
      }
    }
  }, [lastMessage])

  return (
    <div>
      <DisplayValidity key={refreshKey} />
    </div>
  )
}

export default Validity