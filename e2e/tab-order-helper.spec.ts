/**
 * R797.5: `expectTabOrderForward` reads the previous element before it marks
 * the newly focused one, so a press of Tab that leaves focus in place fails
 * with "focus did not move" and its step's number, not with "the previous
 * element left the page".
 */

import { test, expect } from './fixtures';
import { expectTabOrderForward } from './helpers';

test('a Tab that leaves focus in place fails with "focus did not move"', async ({
  page,
}) => {
  // One focusable control, and the page's own chrome kept out of the tab
  // order: each Tab after the first lands on the same button, since a
  // keydown handler stops focus from leaving it.
  await page.setContent(
    `<button id="only" type="button">Only</button>
     <script>
       document.addEventListener('keydown', (e) => {
         if (e.key === 'Tab' && document.activeElement?.id === 'only') {
           e.preventDefault();
         }
       });
     </script>`,
  );
  let message = '';
  try {
    await expectTabOrderForward(page, 2);
  } catch (err) {
    message = err instanceof Error ? err.message : String(err);
  }
  expect(message).toContain('step 1: focus did not move');
});
