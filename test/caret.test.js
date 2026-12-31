// offsetAt(node, x, y): the character of a text under a point, as each
// platform says it.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { offsetAt } from 'ren-core';

it('finds the character under a point on each platform', () => {
  assert.equal(offsetAt({ offsetAt: () => 3 }, 0, 0), 3, 'a canvas Label');
  assert.equal(offsetAt({ offsetAt: () => -1 }, 0, 0), null, 'not drawn');
  const text = {};
  const node = { contains: (/** @type {any} */ n) => n === text, ownerDocument: { caretPositionFromPoint: () => ({ offsetNode: text, offset: 2 }) } };
  assert.equal(offsetAt(node, 0, 0), 2, 'the DOM');
  assert.equal(offsetAt({ contains: () => true, ownerDocument: { caretRangeFromPoint: () => ({ startContainer: text, startOffset: 1 }) } }, 0, 0), 1, 'caretRangeFromPoint');
  assert.equal(offsetAt({ contains: () => false, ownerDocument: node.ownerDocument }, 0, 0), null, 'a point in another node');
  const root = { host: {} };
  const shadowed = { ...node, getRootNode: () => root, ownerDocument: { caretPositionFromPoint: (/** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ options) => (options?.shadowRoots?.[0] === root ? { offsetNode: text, offset: x + y } : null) } };
  assert.equal(offsetAt(shadowed, 3, 4), 7, 'in a shadow root');
  assert.equal(offsetAt(null, 0, 0), null);
  assert.equal(offsetAt({}, 0, 0), null);
});
