import { expect, vi, type MockInstance } from 'vitest';

/**
 * Spies for a message list's scroll to its end (R766.5(a)). happy-dom lays
 * nothing out (`client/vitest.config.ts`), so `scrollHeight` is stubbed to a
 * figure that grows with the element's descendants, and `scrollTo` and
 * `scrollIntoView` are spied on.
 */
export interface ScrollSpies {
  scrollTo: MockInstance<HTMLElement['scrollTo']>;
  scrollIntoView: MockInstance<Element['scrollIntoView']>;
  restore: () => void;
}

export function spyOnScrolling(): ScrollSpies {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.querySelectorAll('*').length * 10 + 7;
    },
  });
  const scrollTo = vi
    .spyOn(HTMLElement.prototype, 'scrollTo')
    .mockImplementation(() => {});
  const scrollIntoView = vi
    .spyOn(Element.prototype, 'scrollIntoView')
    .mockImplementation(() => {});
  return {
    scrollTo,
    scrollIntoView,
    restore: () => {
      scrollTo.mockRestore();
      scrollIntoView.mockRestore();
      delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
    },
  };
}

/** The message list that holds `text`: its nearest ancestor that scrolls. */
export function listHolding(text: HTMLElement): HTMLElement {
  const list = text.closest<HTMLElement>('.overflow-y-auto');
  expect(
    list,
    'the message list (overflow-y-auto) holding the message',
  ).not.toBeNull();
  return list as HTMLElement;
}

/** Expect the list's last scroll to have been to its end as it is now, and
 *  no `scrollIntoView` call at all. Returns how many scrolls the list had. */
export function expectScrolledToEnd(
  spies: ScrollSpies,
  list: HTMLElement,
): number {
  const own = spies.scrollTo.mock.calls.filter(
    (_, i) => spies.scrollTo.mock.contexts[i] === list,
  );
  expect(own.length, 'the list scrolled itself').toBeGreaterThan(0);
  expect(own.at(-1)?.[0]).toEqual({
    top: list.scrollHeight,
    behavior: 'smooth',
  });
  expect(spies.scrollIntoView).not.toHaveBeenCalled();
  return own.length;
}
