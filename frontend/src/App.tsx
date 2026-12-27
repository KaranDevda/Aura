import { MotionConfig } from 'framer-motion'
import { lazy } from 'react'
import { Link, Route, Routes } from 'react-router-dom'
import { Page, Shell } from './components/Shell'
import { WorkspaceProvider } from './lib/workspace'
import { buttonClass, Empty, ToastProvider } from './components/ui'

const Overview = lazy(() => import('./pages/Overview'))
const Agents = lazy(() => import('./pages/Agents'))
const Studio = lazy(() => import('./pages/Studio'))
const Flows = lazy(() => import('./pages/Flows'))
const Voice = lazy(() => import('./pages/Voice'))
const Knowledge = lazy(() => import('./pages/Knowledge'))
const Conversations = lazy(() => import('./pages/Conversations'))
const ConversationPage = lazy(() => import('./pages/ConversationPage'))
const Bookings = lazy(() => import('./pages/Bookings'))
const Orders = lazy(() => import('./pages/Orders'))
const Queue = lazy(() => import('./pages/Queue'))
const Analytics = lazy(() => import('./pages/Analytics'))
const Integrations = lazy(() => import('./pages/Integrations'))
const SettingsPage = lazy(() => import('./pages/Settings'))

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <WorkspaceProvider><Routes>
          <Route element={<Shell />}>
            <Route index element={<Overview />} />
            <Route path="agents" element={<Agents />} />
            <Route path="studio/:id?" element={<Studio />} />
            <Route path="flows/:id?" element={<Flows />} />
            <Route path="voice/:id?" element={<Voice />} />
            <Route path="knowledge" element={<Knowledge />} />
            <Route path="conversations" element={<Conversations />} />
            <Route path="conversations/:id" element={<ConversationPage />} />
            <Route path="bookings" element={<Bookings />} />
            <Route path="orders" element={<Orders />} />
            <Route path="queue" element={<Queue />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="integrations" element={<Integrations />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Page><Empty title="This page does not exist" action={<Link to="/" className={buttonClass()}>Go to Overview</Link>} /></Page>} />
          </Route>
        </Routes></WorkspaceProvider>
      </ToastProvider>
    </MotionConfig>
  )
}
