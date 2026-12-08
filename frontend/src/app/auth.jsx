// Session state: GET /api/me (null when not logged in). Sets the CSRF token for the API client.
import { createContext, useContext, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { ApiError, get, post, setCsrfToken } from '../lib/api.js'
import { Spinner } from '../components/ui.jsx'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const qc = useQueryClient()
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await get('/api/me')
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null
        throw err
      }
    },
    staleTime: 60_000,
    retry: (n, err) => !(err instanceof ApiError) && n < 2,
  })

  useEffect(() => {
    setCsrfToken(me.data?.csrfToken || null)
  }, [me.data])

  useEffect(() => {
    const onUnauthorized = () => qc.setQueryData(['me'], null)
    window.addEventListener('esign:unauthorized', onUnauthorized)
    return () => window.removeEventListener('esign:unauthorized', onUnauthorized)
  }, [qc])

  const value = {
    user: me.data || null,
    loading: me.isLoading,
    error: me.error,
    refresh: () => qc.invalidateQueries({ queryKey: ['me'] }),
    logout: async () => {
      await post('/api/auth/logout').catch(() => {})
      setCsrfToken(null)
      qc.clear()
      qc.setQueryData(['me'], null)
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)

export function RequireAuth({ admin = false }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <Spinner />
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (admin && !user.isAdmin) return <Navigate to="/" replace />
  return <Outlet />
}
