import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './styles.css'
import App from './App.tsx'
import { cappedBackoffDelay, shouldRetryQuery } from './utils/retry.ts'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      // Keep retrying while the server is down, with capped backoff. A server that answers
      // with an error (500) gets a few tries, and a refused request (4xx) stays refused.
      retry: shouldRetryQuery,
      retryDelay: (attempt) => cappedBackoffDelay(attempt),
      // The server is often this computer, which works without an internet connection.
      networkMode: 'always',
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
    },
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
)
