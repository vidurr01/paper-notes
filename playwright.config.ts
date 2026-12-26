import { defineConfig } from '@playwright/test'

// Uses the Edge that is already on the laptop, so no browser download is needed.
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  workers: 3,
  timeout: 45_000,
  // The offline copy is only wanted in the test that is about it (tests/offline.spec.ts).
  use: { serviceWorkers: 'block',
    // The opening is switched off, except in the test that is about it (tests/opening.spec.ts).
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'paper-notes:opening', value: 'off' }] }] },
    actionTimeout: 5_000, channel: 'msedge', baseURL: 'http://localhost:4173', viewport: { width: 1366, height: 768 } },
  webServer: { command: 'npm run build && npm run preview', url: 'http://localhost:4173', reuseExistingServer: false, env: { VITE_GOOGLE_CLIENT_ID: 'test-client' } },
})
