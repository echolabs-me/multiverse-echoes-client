import { defineConfig, devices } from '@playwright/test';

// A proxy address on this machine that nothing listens on (SR51): the
// browser's proxy variables point here, so a request that went to a proxy
// would fail at once without leaving the machine.
const LOCAL_DEAD_PROXY = 'http://127.0.0.1:9';

// Environment variables that would choose Chromium's proxy settings on Linux
// other than the proxy and bypass variables the config sets below, in lower
// case: they are left out in any case, since Chromium reads a variable in the
// other case when the name it asks for is not set.
const PROXY_CHOOSING_VARIABLES = new Set([
  'auto_proxy',
  'socks_server',
  'socks_version',
  'desktop_session',
  'xdg_current_desktop',
  'kde_full_session',
  'kde_session_version',
  'gnome_desktop_session_id',
]);

export default defineConfig({
  testDir: './e2e',
  // Live-suite specs target a real backend at echolabsme.com via the
  // separate `playwright.live.config.ts` (its own globalSetup creates
  // a beta-invite + test account). The default config does NOT have a
  // backend running, so the live globalSetup's state file is missing
  // here and every live spec fails on the first preconditions check.
  // Excluding the directory keeps the default suite runnable without
  // network credentials.
  testIgnore: ['**/live/**'],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  // Under CI the whole run stops itself before its own step's timeout-minutes
  // in .github/workflows/ci-client.yml (this deadline counts from
  // Playwright's start, and the install steps before it and the upload after
  // it each have their own budget within the job's), so a hung or growing
  // suite still writes its html report and traces, and the upload step keeps
  // them. scripts/test_ci_client_e2e.py holds the budgets.
  globalTimeout: process.env.CI ? 25 * 60_000 : undefined,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // No retries, in CI or here: a spec that passes only on a retry hides a
  // failure (R691.4).
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  // Under CI the html report and each failed spec's trace go into the
  // artifact CI (Client)'s "Client e2e" job uploads when the suite fails.
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'html',

  use: {
    baseURL: 'http://localhost:1420',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // No request leaves the machine (SR51, R691.2): Chromium resolves no
    // host but localhost, so a page's request to any other host fails with
    // net::ERR_NAME_NOT_RESOLVED before a connection is opened, index.html's
    // `<link rel="preconnect">` to Google Fonts among them, which no
    // `page.route` sees. `setupMockApi`'s abort stays beside it.
    // `--proxy-server=direct://`: Chromium would otherwise send a request
    // through the HTTPS_PROXY or HTTP_PROXY the environment sets (cloud
    // sessions set one), and the proxy, not the resolver rule, would resolve
    // the host. `--no-proxy-server` does not stop that in the headless shell
    // Playwright launches (measured: no-outside-host.spec.ts's https probe
    // still failed with net::ERR_PROXY_CONNECTION_FAILED).
    // `env` is the environment Chromium's proxy settings come from, made the
    // same wherever the suite runs, so no-outside-host.spec.ts's https probe
    // fails if `--proxy-server=direct://` is dropped, not only where the
    // environment happens to set a proxy (CI sets none): the proxy variables
    // name 127.0.0.1:9, where nothing listens, and nothing is sent; the
    // bypass list is `<-loopback>`, which takes away Chromium's own bypass of
    // localhost names, so the probe's `*.localhost` host goes to that proxy;
    // and the other variables that choose Chromium's proxy settings on Linux
    // are left out (`auto_proxy`, a PAC address, or WPAD when empty;
    // `SOCKS_SERVER`; and the desktop variables that make it read a desktop's
    // proxy settings instead of these).
    launchOptions: {
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', '--proxy-server=direct://'],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([name]) => !PROXY_CHOOSING_VARIABLES.has(name.toLowerCase())),
        ),
        HTTPS_PROXY: LOCAL_DEAD_PROXY,
        https_proxy: LOCAL_DEAD_PROXY,
        HTTP_PROXY: LOCAL_DEAD_PROXY,
        http_proxy: LOCAL_DEAD_PROXY,
        ALL_PROXY: LOCAL_DEAD_PROXY,
        all_proxy: LOCAL_DEAD_PROXY,
        NO_PROXY: '<-loopback>',
        no_proxy: '<-loopback>',
      },
    },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      // The accessibility specs run in their own project below, so this one
      // leaves them out and each spec runs once (R691.3). A project's
      // testIgnore replaces the config's, so `live` is named again.
      testIgnore: ['**/live/**', '**/accessibility/**'],
    },
    {
      name: 'accessibility',
      use: { ...devices['Desktop Chrome'] },
      testDir: './e2e/accessibility',
    },
  ],

  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:1420',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
