// Smoke tests: npm test (see tests/README.md)
const { defineConfig } = require('@playwright/test');

const os = require('os');

const PORT = process.env.SMOKE_PORT || 8123;

//Each worker runs its own Chrome and needs about 1.2 GB of memory that is free now, and 2.5 GB of all memory
//(system, test runner, build): with too many of them the system (or the tool that started tests) stops the run.
//8 GB computer runs 3 workers. Override with --workers=N.
function get_workers() {
	if (process.env.CI) return 2;
	const GB = 1024 * 1024 * 1024;
	const by_free = Math.floor(os.freemem() / (1.2 * GB));
	const by_total = Math.floor(os.totalmem() / (2.5 * GB));
	return Math.max(1, Math.min(4, by_free, by_total));
}

module.exports = defineConfig({
	testDir: './tests/smoke',
	fullyParallel: true,
	workers: get_workers(),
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
		//build once and serve files: webpack dev server would keep over 1 GB of memory during the whole run
		command: 'npx webpack --mode development --output-path tests/smoke/.build && node tests/bench/server.js tests/smoke/.build ' + PORT,
		url: 'http://localhost:' + PORT + '/',
		//a server left from another run would serve an old build, so it is used only when asked
		reuseExistingServer: !!process.env.SMOKE_REUSE,
		timeout: 120 * 1000,
	},
});
