/**
 * Scroll a message list's own scrolling element to its end (R766.5(a)).
 *
 * The lists used to call `scrollIntoView` on an empty `div` after their last
 * message. Chrome then starts sequential focus navigation from that element,
 * so the first Tab press on a page skipped everything before the Oracle's
 * list. Scrolling the container itself moves no focus start and scrolls no
 * ancestor of the list.
 */
export function scrollToEnd(
  container: HTMLElement | null,
  behavior: ScrollBehavior,
): void {
  if (container === null) return;
  container.scrollTo({ top: container.scrollHeight, behavior });
}
