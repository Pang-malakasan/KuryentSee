import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { syncPushSubscription, watchPushConnectivity } from '@/lib/push'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Register the service worker so the app can install and receive web push.
if ('serviceWorker' in navigator) {
  watchPushConnectivity()
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
    // Re-check the push subscription on every app start and after the device wakes.
    syncPushSubscription().catch(() => {})
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncPushSubscription().catch(() => {})
    }
  })
}
