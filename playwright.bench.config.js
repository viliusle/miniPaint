// Benchmark: npm run bench (see tests/README.md). Builds production bundle to tests/bench/.build first.
const { defineConfig } = require('@playwright/test');

const PORT = process.env.BENCH_PORT || 8124;

module.exports = defineConfig({
	testDir: './tests/bench',
	workers: 1,
	timeout: 10 * 60 * 1000,
	reporter: [['list']],
	outputDir: './tests/bench/.results/playwright',
	use: {
		baseURL: 'http://localhost:' + PORT + '/',
		channel: process.env.SMOKE_BROWSER === 'chromium' ? undefined : 'chrome',
		viewport: { width: 1400, height: 900 },
	},
	webServer: {
		command: 'npx webpack --mode production --output-path tests/bench/.build && node tests/bench/server.js tests/bench/.build ' + PORT,
		url: 'http://localhost:' + PORT + '/',
		reuseExistingServer: false,
		timeout: 180 * 1000,
	},
});
