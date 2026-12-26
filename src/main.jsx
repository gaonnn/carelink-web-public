import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { isDemo } from './cloudConfig.js'

async function start() {
  let initialAuth = null
  if (isDemo) {
    const mode = new URLSearchParams(window.location.search).get('demo') ?? 'login'
    const { installMockBackend } = await import('./dev/mockBackend.js')
    initialAuth = installMockBackend(mode)
  }
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App initialAuth={initialAuth} />
    </StrictMode>,
  )
}

start()
