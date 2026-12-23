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

createRoot(document.getElementById('root')!).render(<App />)
