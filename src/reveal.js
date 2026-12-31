// Bringing a node into sight in the scroller around it, on every renderer:
// a DOM element and a canvas item are measured and scrolled where they are;
// a worker's Handle has no box, so it carries the ask to the main thread,
// which does the same there.

/** Where a worker's Handle keeps the ask it sends to the main thread. */
export const REVEAL = Symbol.for('ren.reveal');

/**
 * Scrolls `scroller` (a Scroll's node, from its ref) down or up as little as
 * brings `node`, inside it, into sight: nothing when the whole of it is
 * already, its top edge when it is taller than the box. Only `scroller`
 * moves, at once; the boxes around it and the page do not (the DOM's
 * `scrollIntoView` moves them all). Nothing before either is laid out: a
 * canvas lays out by its next frame. The boxes read are as painted, so in a
 * scroller scaled as it opens the way to go is scaled back. In worker mode
 * the ask crosses with the view's changes made before it, and the main
 * thread answers it once they are applied and presented.
 * @param {any} scroller @param {any} node
 * @returns {void}
 */
export function reveal(scroller, node) {
  if (scroller == null || node == null) return;
  if (typeof scroller[REVEAL] === 'function') return void scroller[REVEAL](node);
  if (typeof scroller.getBoundingClientRect !== 'function' || typeof node.getBoundingClientRect !== 'function') return;
  const box = scroller.getBoundingClientRect();
  const item = node.getBoundingClientRect();
  if (!(box.height > 0) || !(item.height > 0)) return;
  const above = item.top - box.top;
  const below = item.top + item.height - box.top - box.height;
  const by = above < 0 ? above : below > 0 ? Math.min(below, above) : 0;
  if (by !== 0) scroller.scrollTop += by * ((scroller.offsetHeight || scroller.clientHeight || box.height) / box.height);
}
