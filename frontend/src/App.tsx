import { useState } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { Activity, CalendarDays, Info, FileWarning } from 'lucide-react'
import Layout from '@/components/Layout'
import MapView from '@/pages/MapView'
import ComingSoonPage from '@/pages/ComingSoonPage'
import LocationSetup from '@/components/LocationSetup'
import InstallPromptToast from '@/components/InstallPromptToast'
import { loadUserLocation, type UserLocation } from '@/lib/location'

function App() {
  const [location, setLocation] = useState<UserLocation | null>(() => loadUserLocation())
  const [isEditingLocation, setIsEditingLocation] = useState(false)
  const [showInstallTip, setShowInstallTip] = useState(false)

  const showLocationPicker = !location || isEditingLocation

  return (
    <>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout onChangeLocation={() => setIsEditingLocation(true)} />}>
            <Route path="/" element={<MapView />} />
            <Route
              path="/activity"
              element={
                <ComingSoonPage
                  icon={Activity}
                  title="Activity Feed"
                  description="Track real-time power outage updates and restoration activity in your area."
                />
              }
            />
            <Route
              path="/report"
              element={
                <ComingSoonPage
                  icon={FileWarning}
                  title="Report Outage"
                  description="Report a power outage in your area and help your community stay informed."
                />
              }
            />
            <Route
              path="/schedule"
              element={
                <ComingSoonPage
                  icon={CalendarDays}
                  title="Maintenance Schedule"
                  description="View planned power interruptions and scheduled maintenance in your area."
                />
              }
            />
            <Route
              path="/about"
              element={
                <ComingSoonPage
                  icon={Info}
                  title="About KuryentSee"
                  description="Learn more about KuryentSee and how it helps track electricity outages across the Philippines."
                />
              }
            />
          </Route>
        </Routes>
      </BrowserRouter>

      {showLocationPicker && (
        <LocationSetup
          initialLocation={location}
          onCancel={location ? () => setIsEditingLocation(false) : undefined}
          onComplete={(next) => {
            setLocation(next)
            setIsEditingLocation(false)
            setShowInstallTip(true)
          }}
        />
      )}

      {!showLocationPicker && location && showInstallTip && (
        <InstallPromptToast location={location} onClose={() => setShowInstallTip(false)} />
      )}
    </>
  )
}

export default App
