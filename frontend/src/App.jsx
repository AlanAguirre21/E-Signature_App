import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, RequireAuth } from './app/auth.jsx'
import Layout from './app/Layout.jsx'
import { Spinner } from './components/ui.jsx'
import LoginPage from './features/auth/LoginPage.jsx'
import InboxPage from './features/inbox/InboxPage.jsx'

// Heavier screens (pdf.js viewer, admin) load on demand.
const DocumentsPage = lazy(() => import('./features/documents/DocumentsPage.jsx'))
const UploadPage = lazy(() => import('./features/documents/UploadPage.jsx'))
const DocumentPage = lazy(() => import('./features/documents/DocumentPage.jsx'))
const ProfilePage = lazy(() => import('./features/profile/ProfilePage.jsx'))
const AdminDashboard = lazy(() => import('./features/admin/AdminDashboard.jsx'))
const UsersPage = lazy(() => import('./features/admin/UsersPage.jsx'))
const RolesPage = lazy(() => import('./features/admin/RolesPage.jsx'))
const CatalogsPage = lazy(() => import('./features/admin/CatalogsPage.jsx'))
const AppsPage = lazy(() => import('./features/admin/AppsPage.jsx'))
const DeletionsPage = lazy(() => import('./features/admin/DeletionsPage.jsx'))
const AuditPage = lazy(() => import('./features/admin/AuditPage.jsx'))
const OttoQuestionsPage = lazy(() => import('./features/admin/OttoQuestionsPage.jsx'))

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, staleTime: 15_000 } },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<Spinner />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/setup" element={<LoginPage mode="setup" />} />
              <Route element={<RequireAuth />}>
                <Route element={<Layout />}>
                  <Route index element={<InboxPage />} />
                  <Route path="documents" element={<DocumentsPage />} />
                  <Route path="upload" element={<UploadPage />} />
                  <Route path="d/:id" element={<DocumentPage />} />
                  <Route path="profile" element={<ProfilePage />} />
                  <Route path="admin" element={<RequireAuth admin />}>
                    <Route index element={<AdminDashboard />} />
                    <Route path="documents" element={<DocumentsPage admin />} />
                    <Route path="users" element={<UsersPage />} />
                    <Route path="roles" element={<RolesPage />} />
                    <Route path="catalogs" element={<CatalogsPage />} />
                    <Route path="apps" element={<AppsPage />} />
                    <Route path="deletions" element={<DeletionsPage />} />
                    <Route path="audit" element={<AuditPage />} />
                    <Route path="otto" element={<OttoQuestionsPage />} />
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  )
}
