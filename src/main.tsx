import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import './index.css'
import App from './App.tsx'
import { getStoredSettings } from './services/accountService'
import { initThemeSync } from './services/themeService'
import { store } from './store'

initThemeSync(() => getStoredSettings().theme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </StrictMode>,
)
