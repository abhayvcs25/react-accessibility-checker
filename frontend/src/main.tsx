import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import './global.css'
import App from './App.tsx'

function AccessibilityEnhancer() {
  useEffect(() => {
    // Set document language if not already set
    if (!document.documentElement.lang) {
      document.documentElement.lang = 'en'
    }
    document.title = 'React Accessibility Checker'
  }, [])
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AccessibilityEnhancer />
    <App />
  </StrictMode>,
)