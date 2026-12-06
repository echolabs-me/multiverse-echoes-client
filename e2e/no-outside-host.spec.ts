/**
 * No host but the local one resolves in the browser (SR51, R691.2, R691.8).
 *
 * `playwright.config.ts` launches Chromium with
 * `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost` and
 * `--proxy-server=direct://`, so a request to any host but `localhost` goes to no
 * proxy and fails at name resolution, before a connection is opened. This spec does not call `setupMockApi`, so no route aborts the
 * request first: what fails it is the resolver rule alone.
 *
 * The probe host is a `*.localhost` name on a port nothing listens on (65534;
 * Chromium refuses the discard port, 9, as unsafe before it resolves). Without the
 * rule Chromium resolves every `*.localhost` name to the loopback address
 * itself, so the navigation fails with a refused connection instead of an
 * unresolved name, and neither run sends anything off the machine.
 */

import { test, expect } from '@playwright/test';

const PROBE = 'http://e2e-probe.localhost:65534/';

test('a page request to a host other than localhost is not resolved', async ({
  page,
}) => {
  const navigation = page.goto(PROBE);
  await expect(navigation).rejects.toThrow('net::ERR_NAME_NOT_RESOLVED');
});

// An https request to another host, with no proxy bypass: the config points
// the browser's proxy variables at a local address nothing listens on
// (127.0.0.1:9), as an environment's HTTPS_PROXY would point at a real proxy
// (the cloud sessions set one), and its bypass list `<-loopback>` takes away
// Chromium's own bypass of localhost names. Chromium would send the request
// to that proxy, and fail with net::ERR_PROXY_CONNECTION_FAILED, unless the
// browser runs with `--proxy-server=direct://`; so this test fails if that
// flag is dropped, wherever the suite runs. The host is a `*.localhost` name,
// as above, so dropping the resolver rule instead looks nothing up off the
// machine: Chromium resolves it to the loopback address itself.
const PROXIED_PROBE = 'https://e2e-probe-tls.localhost/';

test('an https request to another host goes to no proxy and is not resolved', async ({
  page,
}) => {
  const navigation = page.goto(PROXIED_PROBE);
  await expect(navigation).rejects.toThrow('net::ERR_NAME_NOT_RESOLVED');
});

test('the dev server on localhost still resolves', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.ok()).toBe(true);
});
