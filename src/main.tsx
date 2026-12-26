import { createRoot } from 'react-dom/client'
import '@fontsource/patrick-hand/400.css'
import '@fontsource/kalam/400.css'
import '@fontsource/kalam/700.css'
import '@fontsource/literata/400.css'
import '@fontsource/literata/400-italic.css'
import '@fontsource/literata/700.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import 'mathlive/fonts.css'
import 'mathlive/static.css'
import './style.css'
import { App } from './App'

// Keeps a copy of the app in the browser, so it also opens without internet (see offline.ts).
if (import.meta.env.PROD) navigator.serviceWorker?.register('./sw.js').catch(console.warn)

createRoot(document.getElementById('root')!).render(<App />)
