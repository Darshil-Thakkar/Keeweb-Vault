import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { AuthProvider } from './context/AuthContext'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
    },
  },
})

// Block drag gestures on inline SVGs and .svg image assets site-wide.
const preventSvgDrag = (event) => {
  const target = event.target
  if (!(target instanceof Element)) {
    return
  }

  if (target.closest('svg')) {
    event.preventDefault()
    return
  }

  if (target instanceof HTMLImageElement) {
    const source = (target.currentSrc || target.src || '').toLowerCase()
    if (source.endsWith('.svg') || source.includes('.svg?')) {
      event.preventDefault()
    }
  }
}

window.addEventListener('dragstart', preventSvgDrag, true)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        // Poll for SW updates every 60 minutes
        setInterval(() => registration.update(), 60 * 60 * 1000);

        // When a new service worker is found, notify the UI
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          if (!newWorker) return;

          newWorker.addEventListener('statechange', () => {
            // 'installed' + existing controller = a NEW version is ready
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              window.dispatchEvent(
                new CustomEvent('swUpdateFound', { detail: { registration } })
              );
            }
          });
        });
      })
      .catch((error) => {
        console.warn('[PWA] Service worker registration failed:', error);
      });
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>
)
