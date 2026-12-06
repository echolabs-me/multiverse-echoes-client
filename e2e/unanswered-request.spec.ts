/**
 * A request to the dev server that no mock answers fails the spec that made
 * it (R767). `setupMockApi` answers it 404 with an empty body and records it,
 * and the automatic fixture in `fixtures.ts` fails the test after it runs.
 *
 * The tests that expect the fixture to fail them call `test.fail()` after
 * their body's last check: a check that fails before that call fails the test
 * as an unexpected failure, so Playwright reports the test as passing only
 * when every check passed and the fixture then failed it; if the fixture
 * stopped failing it, the test would pass, and `test.fail()` would report that
 * as a failure. The other tests check which requests an allowance admits, and
 * that a page left from an earlier test does not record into the next one.
 */

import { test, expect, type Page } from './fixtures';
import {
  expectUnanswered,
  resetUnanswered,
  setupMockApi,
  unnamedUnanswered,
} from './helpers';

// A path on the dev server that no route in setupMockApi answers.
const PROBE_PATH = '/e2e-unanswered-probe';

async function open(page: Page) {
  await setupMockApi(page);
  await page.goto('/');
}

function request(page: Page, method: string, path: string) {
  return page.evaluate(
    async ({ method, path }) => {
      const response = await fetch(path, { method });
      return { status: response.status, body: await response.text() };
    },
    { method, path },
  );
}

/** What the record holds that no allowance names, as `METHOD path`. */
function unnamed() {
  return unnamedUnanswered().map((r) => `${r.method} ${r.path}`);
}

test('a request no mock answers fails its test', async ({ page }) => {
  await open(page);
  // Answered as the server answers an unknown route.
  expect(await request(page, 'GET', PROBE_PATH)).toEqual({
    status: 404,
    body: '',
  });
  expect(unnamed()).toEqual([`GET ${PROBE_PATH}`]);
  test.fail();
});

test('a request named with expectUnanswered does not fail its test', async ({
  page,
}) => {
  expectUnanswered(page, 'GET', /^\/e2e-unanswered-probe$/);
  await open(page);
  expect(await request(page, 'GET', PROBE_PATH)).toEqual({
    status: 404,
    body: '',
  });
  expect(unnamed()).toEqual([]);
});

test('a request is recorded by its path, with no query', async ({ page }) => {
  await open(page);
  expect(await request(page, 'GET', `${PROBE_PATH}?x=1`)).toEqual({
    status: 404,
    body: '',
  });
  expect(unnamed()).toEqual([`GET ${PROBE_PATH}`]);
  // An allowance matches the path alone, so an anchored pattern names it.
  expectUnanswered(page, 'GET', /^\/e2e-unanswered-probe$/);
  expect(unnamed()).toEqual([]);
});

test('an allowance admits only its method, its path and its page', async ({
  page,
  context,
}) => {
  expectUnanswered(page, 'GET', /^\/e2e-unanswered-probe$/);
  await open(page);
  const other = await context.newPage();
  await open(other);
  await request(page, 'POST', PROBE_PATH);
  await request(page, 'GET', `${PROBE_PATH}-other`);
  await request(other, 'GET', PROBE_PATH);
  expect(unnamed()).toEqual([
    `POST ${PROBE_PATH}`,
    `GET ${PROBE_PATH}-other`,
    `GET ${PROBE_PATH}`,
  ]);
  // Each is named now, so the fixture passes the test.
  expectUnanswered(page, 'POST', /^\/e2e-unanswered-probe$/);
  expectUnanswered(page, 'GET', /^\/e2e-unanswered-probe-other$/);
  expectUnanswered(other, 'GET', /^\/e2e-unanswered-probe$/);
  expect(unnamed()).toEqual([]);
});

test('a global or sticky pattern admits every request it matches', async ({
  page,
}) => {
  expectUnanswered(page, 'GET', /^\/e2e-unanswered-probe$/g);
  expectUnanswered(page, 'POST', /^\/e2e-unanswered-probe$/y);
  await open(page);
  for (const method of ['GET', 'GET', 'POST', 'POST']) {
    await request(page, method, PROBE_PATH);
  }
  expect(unnamed()).toEqual([]);
});

test('a request from a page in another browser context fails its test', async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await open(page);
    await request(page, 'GET', PROBE_PATH);
    expect(unnamed()).toEqual([`GET ${PROBE_PATH}`]);
  } finally {
    await context.close();
  }
  test.fail();
});

test('a page set up before the log was started records into the earlier log', async ({
  page,
}) => {
  await open(page);
  // What the fixture does at the next test's start, with this page left open.
  resetUnanswered();
  // Answered by the recording route, which records every request it answers.
  expect(await request(page, 'GET', PROBE_PATH)).toEqual({
    status: 404,
    body: '',
  });
  expect(unnamed()).toEqual([]);
});
