import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import Layout from './Layout'
import ProtectedRoute from './ProtectedRoute'

const SaUsersPage = lazy(() => import('../pages/superadmin/SaUsersPage'))
const SaTrialRequestsPage = lazy(() => import('../pages/superadmin/SaTrialRequestsPage'))
const AdminAnalyticsPage = lazy(() => import('../pages/admin/AdminAnalyticsPage'))
const AdminAuditLogPage = lazy(() => import('../pages/admin/AdminAuditLogPage'))
const AdminCabinetsPage = lazy(() => import('../pages/admin/AdminCabinetsPage'))
const AdminHomePage = lazy(() => import('../pages/admin/AdminHomePage'))
const AdminAccessPage = lazy(() => import('../pages/admin/AdminAccessPage'))
const AdminProblemsPage = lazy(() => import('../pages/admin/AdminProblemsPage'))
const AdminDailyReportPage = lazy(() => import('../pages/admin/AdminDailyReportPage'))
const AdminLayout = lazy(() => import('../pages/admin/AdminLayout'))
const QrPosterPage = lazy(() => import('../pages/admin/QrPosterPage'))
const AdminOrganizationPage = lazy(() => import('../pages/admin/AdminOrganizationPage'))
const AdminQueueSchedulePage = lazy(() => import('../pages/admin/AdminQueueSchedulePage'))
const BookingPage = lazy(() => import('../pages/booking/BookingPage'))
const BookingPass = lazy(() => import('../pages/booking/BookingPass'))
const AdminBookings = lazy(() => import('../pages/booking/AdminBookings'))
const AdminQueuesPage = lazy(() => import('../pages/admin/AdminQueuesPage'))
const AdminTvScreensPage = lazy(() => import('../pages/admin/AdminTvScreensPage'))
const AdminUsersPage = lazy(() => import('../pages/admin/AdminUsersPage'))
const AdminAttendancePage = lazy(() => import('../pages/admin/AdminAttendancePage'))
const AdminAttendanceDepartmentsPage = lazy(() => import('../pages/admin/AdminAttendanceDepartmentsPage'))
const AdminWorkforcePage = lazy(() => import('../pages/admin/AdminWorkforcePage'))
const AttendanceKioskPage = lazy(() => import('../pages/attendance/AttendanceKioskPage'))
const AttendancePhonePage = lazy(() => import('../pages/attendance/AttendancePhonePage'))
const AttendanceEnrollPage = lazy(() => import('../pages/attendance/AttendanceEnrollPage'))
const DemoPage = lazy(() => import('../pages/demo/DemoPage'))
const LandingPage = lazy(() => import('../pages/landing/LandingPage'))
const LegalPage = lazy(() => import('../pages/legal/LegalPage'))
const LoginPage = lazy(() => import('../pages/login/LoginPage'))
const ProfilePage = lazy(() => import('../pages/profile/ProfilePage'))
const CabinetSelectPage = lazy(() => import('../pages/operator/CabinetSelectPage'))
const OperatorQueuePage = lazy(() => import('../pages/operator/OperatorQueuePage'))
const RegistrarPage = lazy(() => import('../pages/registrar/RegistrarPage'))
const ScanPage = lazy(() => import('../pages/scan/ScanPage'))
const SaAnalyticsPage = lazy(() => import('../pages/superadmin/SaAnalyticsPage'))
const SaAuditLogPage = lazy(() => import('../pages/superadmin/SaAuditLogPage'))
const AnnouncementsPage = lazy(() => import('../pages/superadmin/AnnouncementsPage'))
const SaLayout = lazy(() => import('../pages/superadmin/SaLayout'))
const SaOrganizationDetailPage = lazy(() => import('../pages/superadmin/SaOrganizationDetailPage'))
const SaOrganizationsPage = lazy(() => import('../pages/superadmin/SaOrganizationsPage'))
const TicketPage = lazy(() => import('../pages/ticket/TicketPage'))
const TvPage = lazy(() => import('../pages/tv/TvPage'))
const TvPreviewPage = lazy(() => import('../pages/tv/TvPreviewPage'))
const TvPairPage = lazy(() => import('../pages/tv/TvPairPage'))
const AdminSignagePage = lazy(() => import('../pages/admin/AdminSignagePage'))
const AdminQueueKiosksPage = lazy(() => import('../pages/admin/AdminQueueKiosksPage'))
const QueueKioskPage = lazy(() => import('../pages/kiosk/QueueKioskPage'))

export default function AppRouter() {
  return (
    <Suspense fallback={<div className="ob-loading" role="status" aria-busy="true" />}>
      <Routes>
        <Route path="/demo" element={<DemoPage />} />
        {/* TV screens run fullscreen, chrome-free — no shared app header. */}
        <Route path="/tv/pair" element={<TvPairPage />} />
        <Route path="/tv" element={<TvPage />} />
        <Route
          path="/tv/preview/:id"
          element={
            <ProtectedRoute role={['org_admin', 'superadmin']}>
              <TvPreviewPage />
            </ProtectedRoute>
          }
        />
        <Route path="/attendance/kiosk" element={<AttendanceKioskPage />} />
        <Route path="/book/:orgSlug" element={<BookingPage />} />
        <Route path="/book/b/:bookingId" element={<BookingPass />} />
        <Route path="/kiosk" element={<QueueKioskPage />} />

        <Route element={<Layout />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/q" element={<ScanPage />} />
          <Route path="/t/:id" element={<TicketPage />} />
          <Route path="/privacy" element={<LegalPage page="privacy" />} />
          <Route path="/terms" element={<LegalPage page="terms" />} />
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/profile"
            element={
              <ProtectedRoute role={['superadmin', 'org_admin', 'operator', 'registrar']}>
                <ProfilePage />
              </ProtectedRoute>
            }
          />
          <Route path="/attendance/phone" element={<AttendancePhonePage />} />
          <Route path="/attendance/enroll" element={<AttendanceEnrollPage />} />
          <Route
            path="/operator"
            element={
              <ProtectedRoute role="operator">
                <CabinetSelectPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/operator/queue"
            element={
              <ProtectedRoute role="operator">
                <OperatorQueuePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/registrar"
            element={
              <ProtectedRoute role="registrar">
                <RegistrarPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/admin"
            element={
              <ProtectedRoute role="org_admin">
                <AdminLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<AdminHomePage />} />
            <Route path="access" element={<AdminAccessPage />} />
            <Route path="problems" element={<AdminProblemsPage />} />
            <Route path="daily-report" element={<AdminDailyReportPage />} />
            <Route path="analytics" element={<AdminAnalyticsPage />} />
            <Route path="audit-logs" element={<AdminAuditLogPage />} />
            <Route path="organization/qr-poster" element={<QrPosterPage />} />
            <Route path="organization" element={<AdminOrganizationPage />} />
            <Route path="bookings" element={<AdminBookings />} />
            <Route path="queues" element={<AdminQueuesPage />} />
            <Route path="queue-kiosks" element={<AdminQueueKiosksPage />} />
            <Route path="queues/:id/schedule" element={<AdminQueueSchedulePage />} />
            <Route path="cabinets" element={<AdminCabinetsPage />} />
            <Route path="users" element={<AdminUsersPage />} />
            <Route path="attendance" element={<AdminAttendancePage section="summary" />} />
            <Route path="attendance/departments" element={<AdminAttendanceDepartmentsPage />} />
            <Route path="attendance/employees" element={<AdminAttendancePage section="employees" />} />
            <Route path="attendance/events" element={<AdminAttendancePage section="events" />} />
            <Route path="attendance/settings" element={<AdminAttendancePage section="settings" />} />
            <Route path="attendance/calendar" element={<AdminWorkforcePage mode="calendar" />} />
            <Route path="attendance/timesheet" element={<AdminWorkforcePage mode="timesheet" />} />
            <Route path="tv-screens" element={<AdminTvScreensPage />} />
            <Route path="signage" element={<AdminSignagePage />} />
          </Route>

          <Route
            path="/sa"
            element={
              <ProtectedRoute role="superadmin">
                <SaLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="/sa/analytics" replace />} />
            <Route path="users" element={<SaUsersPage />} />
            <Route path="trial-requests" element={<SaTrialRequestsPage />} />
            <Route path="announcements" element={<AnnouncementsPage />} />
            <Route path="organizations" element={<SaOrganizationsPage />} />
            <Route path="organizations/:id" element={<SaOrganizationDetailPage />} />
            <Route path="analytics" element={<SaAnalyticsPage />} />
            <Route path="audit-logs" element={<SaAuditLogPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}
