import { useState, useMemo, lazy, Suspense, useEffect, useLayoutEffect } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, Outlet } from 'react-router-dom'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import CssBaseline from '@mui/material/CssBaseline'
import Box from '@mui/material/Box'
import { VaultProvider, useVault } from './context/VaultContext'
import { useAuth } from './context/AuthContext'
import RouteErrorBoundary from './components/RouteErrorBoundary.jsx'
import OfflineNotification from './components/OfflineNotification.jsx'
import PWAUpdateNotification from './components/PWAUpdateNotification.jsx'
import AdminProtectedRoute from './components/AdminProtectedRoute.jsx'
// Safe lazy loader to handle ChunkLoadError during new production deployments
const safeLazy = (importFunction) => {
  return lazy(async () => {
    try {
      return await importFunction()
    } catch (error) {
      // Only handle genuine chunk load errors, not all import failures
      const isChunkError =
        error?.name === 'ChunkLoadError' ||
        error?.message?.includes('Failed to fetch dynamically imported module') ||
        error?.message?.includes('Importing a module script failed') ||
        error?.message?.includes('error loading dynamically imported module')

      if (!isChunkError) throw error // Let other errors surface normally

      let lastReload = 0
      try {
        lastReload = Number(sessionStorage.getItem('chunk-load-error-reloaded') || 0)
      } catch (storageError) {
        // Edge Strict Tracking Prevention blocks sessionStorage and throws an error
      }
      
      const now = Date.now()
      if (now - lastReload > 10000) { // Only allow one reload per 10 seconds to prevent infinite loops
        try {
          sessionStorage.setItem('chunk-load-error-reloaded', String(now))
        } catch (storageError) {
          // Ignore storage write failures in Edge
        }
        window.location.reload()
        return new Promise(() => {}) // Prevent React suspense from throwing while reloading
      }

      throw error
    }
  })
}

const Index = safeLazy(() => import('./pages/index.jsx'))
const MasterPassword = safeLazy(() => import('./pages/masterpassword.jsx'))
const VaultDataProviders = safeLazy(() => import('./components/VaultDataProviders.jsx'))
const Home = safeLazy(() => import('./pages/home.jsx'))
const Profile = safeLazy(() => import('./pages/profile.jsx'))
const Passwords = safeLazy(() => import('./pages/passwords.jsx'))
const Shared = safeLazy(() => import('./pages/shared.jsx'))
const Teams = safeLazy(() => import('./pages/teams.jsx'))
const Folders = safeLazy(() => import('./pages/folders.jsx'))
const Trash = safeLazy(() => import('./pages/trash.jsx'))
const Validity = safeLazy(() => import('./pages/validity.jsx'))
const Tags = safeLazy(() => import('./pages/tags.jsx'))
const Settings = safeLazy(() => import('./pages/settings.jsx'))
const AuditLogs = safeLazy(() => import('./pages/auditlogs.jsx'))
const Admin = safeLazy(() => import('./pages/admin.jsx'))
const AdminInsights = safeLazy(() => import('./pages/admininsights.jsx'))
const AdminManageUsers = safeLazy(() => import('./pages/adminmanageusers.jsx'))
const AdminManageTeams = safeLazy(() => import('./pages/adminmanageteams.jsx'))
const AdminUserVault = safeLazy(() => import('./pages/adminuservault.jsx'))
const NotFound = safeLazy(() => import('./pages/notfound.jsx'))
const Navbar = safeLazy(() => import('./components/navbar.jsx'))

const getCurrentSecurePath = (location) => {
  const pathname = String(location?.pathname || '')
  const search = String(location?.search || '')
  const hash = String(location?.hash || '')
  if (!pathname.startsWith('/secure')) return '/secure/dashboard'
  return `${pathname}${search}${hash}`
}

const PageLoadingFallback = () => {
  return (
    <Box
      sx={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 9999,
        background: 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)'
      }}
    />
  )
}

const SecureLayout = ({ toggleTheme, themeMode }) => {
  const { isVaultUnlocked } = useVault()
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', bgcolor: 'background.default' }}>
      {isVaultUnlocked && (
        <Suspense fallback={<Box sx={{ height: { xs: 56, sm: 64 }, width: '100%' }} />}>
          <Navbar toggleTheme={toggleTheme} themeMode={themeMode} />
        </Suspense>
      )}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <Outlet />
      </Box>
    </Box>
  )
}

const SecurePageLoadingFallback = () => {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }} />
    </Box>
  )
}

const RouteBackgroundManager = ({ themeMode }) => {
  const location = useLocation()

  useLayoutEffect(() => {
    const isRootPage = location.pathname === '/'
    const backgroundValue = isRootPage
      ? 'linear-gradient(135deg, #1976D2 0%, #1565C0 100%)'
      : (themeMode === 'dark' ? '#121212' : '#ffffff')

    document.documentElement.style.background = backgroundValue
    document.documentElement.setAttribute('data-theme-mode', themeMode)
    if (document.body) {
      document.body.style.background = backgroundValue
    }
  }, [location.pathname, themeMode])

  return null
}

const ProtectedRoute = ({ children, requireUnlock = true, allowSharedOnly = true, showNavbar = true, toggleTheme, themeMode }) => {
  const { isSignedIn, isLoaded, isAdmin, userId, user } = useAuth()
  const { isVaultUnlocked, encryptionKey } = useVault()
  const location = useLocation()
  
  // Use SecurePageLoadingFallback to match the background of secure routes
  // and prevent a blue flash before the page loads.
  const Fallback = SecurePageLoadingFallback

  // Allow /secure shell to render immediately on refresh (no route-level flash).
  if (!isLoaded) {
    if (!requireUnlock) {
      return (
        <RouteErrorBoundary>
          <Suspense fallback={<Fallback />}>
            {children}
          </Suspense>
        </RouteErrorBoundary>
      )
    }
    return <Fallback />
  }

  if (!isSignedIn) {
    return <Navigate to="/" replace />
  }

  const hasActiveVaultSession = Boolean(isVaultUnlocked && encryptionKey)

  if (requireUnlock && !hasActiveVaultSession) {
    return (
      <Navigate
        to="/secure"
        replace
        state={{ returnTo: getCurrentSecurePath(location) }}
      />
    )
  }

  if (!allowSharedOnly && !isAdmin) {
    const policySharedOnly = user?.accessPolicy?.isSharedOnlyRecipient === true
    if (policySharedOnly) {
      return <Navigate to="/secure/shared" replace />
    }
  }

  return (
    <RouteErrorBoundary>
      <Suspense fallback={<SecurePageLoadingFallback />}>
        {children}
      </Suspense>
    </RouteErrorBoundary>
  )
}

function App() {
  const [themeMode, setThemeMode] = useState(() => {
    try {
      const stored = localStorage.getItem('themeMode')
      return stored === 'dark' ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem('themeMode', themeMode)
    } catch {
      // Ignore storage write failures in restricted environments.
    }
  }, [themeMode])

  const toggleTheme = () => {
    setThemeMode((prevMode) => (prevMode === 'light' ? 'dark' : 'light'))
  }

  const getThemeConfig = (mode) => ({
        palette: {
          mode
        },
        components: {
          MuiDialog: {
            defaultProps: {
              disableScrollLock: true,
            },
          },
          MuiDrawer: {
            defaultProps: {
              disableScrollLock: true,
            },
          },
          MuiPopover: {
            defaultProps: {
              disableScrollLock: true,
            },
          },
          MuiMenu: {
            defaultProps: {
              disableScrollLock: true,
            },
          },
          MuiSnackbar: {
            styleOverrides: {
              root: ({ theme }) => ({
                [theme.breakpoints.down('sm')]: {
                  top: '80px !important',
                  bottom: 'auto !important',
                  left: '50% !important',
                  right: 'auto !important',
                  transform: 'translateX(-50%) !important',
                  width: '90%',
                  maxWidth: '400px'
                }
              })
            }
          },
          MuiAlert: {
            styleOverrides: {
              message: ({ theme }) => ({
                [theme.breakpoints.down('sm')]: {
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  display: 'block',
                  maxWidth: 'calc(100vw - 120px)'
                }
              })
            }
          },
        }
  });

  const theme = useMemo(() => createTheme(getThemeConfig(themeMode)), [themeMode]);
  const lightTheme = useMemo(() => createTheme(getThemeConfig('light')), []);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Router>
        <VaultProvider>
            <RouteBackgroundManager themeMode={themeMode} />
            <Box component="main" role="main" sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            <Routes>
                <Route path="/" element={<ThemeProvider theme={lightTheme}><RouteErrorBoundary><Suspense fallback={<PageLoadingFallback />}><Index toggleTheme={toggleTheme} themeMode={themeMode} /></Suspense></RouteErrorBoundary></ThemeProvider>} />
                <Route path="/dashboard" element={<Navigate to="/secure/dashboard" replace />} />
                <Route element={<RouteErrorBoundary><Suspense fallback={<SecurePageLoadingFallback />}><VaultDataProviders /></Suspense></RouteErrorBoundary>}>
                  <Route element={<SecureLayout toggleTheme={toggleTheme} themeMode={themeMode} />}>
                    <Route path="/secure/dashboard" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><Home toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/passwords" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><Passwords toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/shared" element={<ProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><Shared toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/teams" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><Teams toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/folders" element={<ProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><Folders toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/trash" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><Trash toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/validity" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><Validity toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/tags" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><Tags toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/profile" element={<ProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><Profile toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/settings" element={<ProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><Settings toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/audit-logs" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><AuditLogs toggleTheme={toggleTheme} themeMode={themeMode} /></ProtectedRoute>} />
                    <Route path="/secure/admin" element={<RouteErrorBoundary><AdminProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><Admin toggleTheme={toggleTheme} themeMode={themeMode} /></AdminProtectedRoute></RouteErrorBoundary>} />
                    <Route path="/secure/admin/insights/:metricKey" element={<RouteErrorBoundary><AdminProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><AdminInsights toggleTheme={toggleTheme} themeMode={themeMode} /></AdminProtectedRoute></RouteErrorBoundary>} />
                    <Route path="/secure/admin/manage-users" element={<RouteErrorBoundary><AdminProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><AdminManageUsers toggleTheme={toggleTheme} themeMode={themeMode} /></AdminProtectedRoute></RouteErrorBoundary>} />
                    <Route path="/secure/admin/manage-teams" element={<RouteErrorBoundary><AdminProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><AdminManageTeams toggleTheme={toggleTheme} themeMode={themeMode} /></AdminProtectedRoute></RouteErrorBoundary>} />
                    <Route path="/secure/admin/users/:userId/vault" element={<RouteErrorBoundary><AdminProtectedRoute toggleTheme={toggleTheme} themeMode={themeMode}><AdminUserVault toggleTheme={toggleTheme} themeMode={themeMode} /></AdminProtectedRoute></RouteErrorBoundary>} />
                    
                    {/* Catch-all for /secure/* so unknown routes behave identically to obfuscated routes */}
                    <Route path="/secure/*" element={<ProtectedRoute allowSharedOnly={false} toggleTheme={toggleTheme} themeMode={themeMode}><NotFound /></ProtectedRoute>} />
                  </Route>
                </Route>
                <Route
                  path="/secure"
                  element={(
                    <ProtectedRoute requireUnlock={false} showNavbar={false} toggleTheme={toggleTheme} themeMode={themeMode}>
                      <MasterPassword toggleTheme={toggleTheme} themeMode={themeMode} />
                    </ProtectedRoute>
                  )}
                />
                <Route path="*" element={<RouteErrorBoundary><Suspense fallback={<PageLoadingFallback />}><NotFound /></Suspense></RouteErrorBoundary>} />
            </Routes>
            </Box>
        </VaultProvider>
      </Router>
      <OfflineNotification />
      <PWAUpdateNotification />
    </ThemeProvider>
  )
}

export default App
