/**
 * The `test` and `expect` every spec under `client/e2e/` imports (but `live/`,
 * which runs against a real server with its own config).
 *
 * `setupMockApi` (`helpers.ts`) answers a request to the dev server that no
 * route answers with 404 and an empty body, as the server answers an unknown
 * route, and records it. The automatic fixture below fails the test after it
 * runs when any page it set up, in any browser context, recorded a request
 * that no `expectUnanswered` call names, listing each method and path, so a
 * spec whose page asks for something the mocks do not answer fails instead of
 * passing on the page's error or loading state (R767).
 * `scripts/test_e2e_fixture_imports.py` holds every spec to this module.
 */

import { test as base, expect } from '@playwright/test';
import { resetUnanswered, unnamedUnanswered } from './helpers';

export const test = base.extend<{ unansweredRequests: void }>({
  unansweredRequests: [
    // The fixture needs no other fixture; Playwright reads a fixture's
    // dependencies from its first parameter's object pattern, so it is empty.
    async ({}, use) => {
      resetUnanswered();
      await use();
      expect(
        unnamedUnanswered().map(
          (request) => `${request.method} ${request.path}`,
        ),
        'requests to the dev server that no mock answered (each answered 404): mock each, or name one made on purpose with expectUnanswered',
      ).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
export type { Locator, Page, Route } from '@playwright/test';
