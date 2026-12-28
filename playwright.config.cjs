const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests/browser', timeout: 90000, workers: 1, retries: process.env.CI ? 2 : 0,
  use: { baseURL: 'http://localhost:5000', trace: 'retain-on-failure', screenshot: 'only-on-failure', browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  reporter: [['list'], ['html', { open: 'never' }]],
  webServer: { command: 'node scripts/browser-staging.js', url: 'http://localhost:5000/ready', timeout: 180000, reuseExistingServer: false },
});
