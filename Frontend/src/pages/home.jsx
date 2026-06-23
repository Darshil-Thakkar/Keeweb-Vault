import React, { useEffect } from 'react'
import ActionButton from '../components/actionbutton'
import Dashboard from '../components/dashboard'
import { useAuth } from '../context/AuthContext'
import Box from '@mui/material/Box'

const HomeContent = ({ toggleTheme, themeMode }) => {
  return (
    <Box sx={{ width: '100%', minHeight: 'calc(100vh - 64px)' }}>
      <Dashboard />
      <ActionButton toggleTheme={toggleTheme} themeMode={themeMode} />
    </Box>
  )
}

const Home = ({ toggleTheme, themeMode }) => {
  const { isLoaded, isSignedIn } = useAuth()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  if (!isLoaded || !isSignedIn) {
    return <div />
  }

  const content = <HomeContent toggleTheme={toggleTheme} themeMode={themeMode} />

  return content
}

export default Home