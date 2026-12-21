import { defineConfig, devices } from '@playwright/test';

// Runs against the docker compose stack (nginx on 8080), not a dev server.
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:8080' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
