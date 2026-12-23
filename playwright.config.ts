import { defineConfig } from '@playwright/test'

// Uses the Edge that is already on the laptop, so no browser download is needed.
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  workers: 3,
  timeout: 45_000,
  use: { actionTimeout: 5_000, channel: 'msedge', baseURL: 'http://localhost:4173', viewport: { width: 1366, height: 768 } },
  webServer: { command: 'npm run build && npm run preview', url: 'http://localhost:4173', reuseExistingServer: false, env: { VITE_GOOGLE_CLIENT_ID: 'test-client' } },
})
