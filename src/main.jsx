import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { installGlobalErrorHandlers } from './utils/telemetry'

// Excepciones y promesas rechazadas que nadie atrapó → /api/client-error (solo producción)
installGlobalErrorHandlers()

ReactDOM.createRoot(document.getElementById('root')).render(
  <App />
)