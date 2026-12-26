import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './shared/auth/AuthContext'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ApiProblem } from './shared/api/session'
import { runtimeConfigError } from './shared/config/runtime'
import '@fontsource-variable/manrope'
import './styles.css'
import './console-workspaces.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => error instanceof ApiProblem && (error.status === 401 || error.status === 403 || error.status === 404) ? false : count < 1,
    },
    mutations: { retry: false },
  },
})

const router = createBrowserRouter([{
  path: '*',
  errorElement: <div className="auth-error" role="alert">
    <h1>页面暂时不可用</h1>
    <button className="button primary" type="button" onClick={() => window.location.reload()}>刷新页面</button>
  </div>,
  element: runtimeConfigError
    ? <div className="auth-error" role="alert"><h1>无法启动交易中枢</h1><p>{runtimeConfigError.message}</p></div>
    : <AuthProvider><App /></AuthProvider>,
}])

const root = document.getElementById('root')!
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
