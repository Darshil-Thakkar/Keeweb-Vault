import React, { useEffect, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import { usePasswords } from '../context/usePasswords'
import Yourpassword from '../components/yourpassword'
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket'

const Passwords = ({ toggleTheme, themeMode }) => {
  const { isLoaded, isSignedIn } = useAuth()
  const { passwords, loading, fetchPasswords } = usePasswords() || { passwords: [], loading: true, fetchPasswords: () => {} }
  const { lastMessage } = useKeeWebWebSocket()
  const isMounted = useRef(true)

  useEffect(() => {
    isMounted.current = true
    return () => { isMounted.current = false }
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    if (lastMessage !== null) {
      switch (lastMessage.type) {
        case 'passwordCreated':
        case 'passwordUpdated':
        case 'passwordRestored':
        case 'passwordDeleted':
        case 'passwordPermanentlyDeleted':
          // Context handles this via WebSocket
          break
      }
    }
  }, [lastMessage])

  if (!isLoaded || !isSignedIn) {
    return (
      <div />
    )
  }

  return (
    <div>
      <Yourpassword 
        passwords={passwords} 
        loading={loading} 
        fetchPasswords={fetchPasswords}
      />
    </div>
  )
}

export default Passwords