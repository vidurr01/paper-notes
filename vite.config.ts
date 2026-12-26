import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { offline } from './offline.ts'

export default defineConfig({ base: './', plugins: [react(), offline()] })
