// Smoke tests: npm test (see tests/README.md)
const { defineConfig } = require('@playwright/test');

const PORT = process.env.SMOKE_PORT || 8123;

module.exports = defineConfig({
	testDir: './tests/smoke',
	fullyParallel: true,
	workers: process.env.CI ? 2 : 4,
	timeout: 60 * 1000,
	reporter: [['list']],
	outputDir: './tests/smoke/.results',
	use: {
		baseURL: 'http://localhost:' + PORT + '/',
		//uses locally installed Chrome, so "npx playwright install" is not required.
		//set SMOKE_BROWSER=chromium to use Playwright's own browser instead.
		channel: process.env.SMOKE_BROWSER === 'chromium' ? undefined : 'chrome',
		viewport: { width: 1400, height: 900 },
		acceptDownloads: true,
		trace: 'retain-on-failure',
	},
	webServer: {
		command: 'npx webpack serve --mode development --env development --no-open --no-hot --no-live-reload --port ' + PORT,
		url: 'http://localhost:' + PORT + '/',
		reuseExistingServer: !process.env.CI,
		timeout: 120 * 1000,
	},
});
