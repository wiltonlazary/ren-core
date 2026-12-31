// reveal(scroller, node): a node in sight in its scroller, measured where
// the boxes are: on the node itself, and across a worker on the main thread.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reveal, For } from 'ren-core';
import { $signal, $read, $write, $batch, $defer, $dispose, $root } from 'rrx-core';
import { serve } from 'ren-core/worker';
import { connect } from 'ren-core/remote';
import { Tree, find } from './fixtures/tree.js';

const [TOP, HEIGHT, ROW] = [100, 120, 30];

/** A scroller at TOP, HEIGHT high, painted at `scale`, and its row `i` of ROW. */
const list = (scale = 1) => {
  const scroller = { scrollTop: 0, offsetHeight: HEIGHT, getBoundingClientRect: () => ({ top: TOP, height: HEIGHT * scale }) };
  const row = (/** @type {number} */ i, height = ROW) => ({ getBoundingClientRect: () => ({ top: TOP + (i * ROW - scroller.scrollTop) * scale, height: height * scale }) });
  return { scroller, row };
};

describe('reveal', () => {
  it('scrolls down and up as little as it takes, and nothing for a node in sight', () => {
    const { scroller, row } = list();
    reveal(scroller, row(3));
    assert.equal(scroller.scrollTop, 0, 'the last in sight');
    reveal(scroller, row(4));
    assert.equal(scroller.scrollTop, 30, 'to the lower edge');
    reveal(scroller, row(1));
    assert.equal(scroller.scrollTop, 30, 'in sight');
    reveal(scroller, row(0));
    assert.equal(scroller.scrollTop, 0, 'to the upper edge');
    reveal(scroller, row(10, 300));
    assert.equal(scroller.scrollTop, 300, 'taller than the box: its top');
  });

  it('scales the way back in a scroller painted scaled', () => {
    const { scroller, row } = list(0.5);
    reveal(scroller, row(9));
    assert.equal(scroller.scrollTop, 180);
  });

  it('does nothing without a box, or without a node', () => {
    const { scroller, row } = list();
    const none = { getBoundingClientRect: () => ({ top: 0, height: 0 }) };
    reveal(scroller, none);
    reveal(null, row(9));
    reveal(scroller, null);
    reveal(scroller, {});
    reveal({}, row(9));
    assert.equal(scroller.scrollTop, 0);
  });
});

/** A list of rows served from a worker: its worker side's nodes, and the real one, with boxes. @param {import('node:test').TestContext} t @param {(i: number) => void} [made] hears each row made */
async function served(t, made = () => {}) {
  const H = Tree();
  const box = H.element('box', null, null);
  const W = $root('worker');
  const count = $signal(W, 10);
  const { port1, port2 } = new MessageChannel();
  /** @type {any[]} */
  const errors = [];
  const connection = connect(port2, H, box, { schedule: 'now', error: e => void errors.push(e) });
  /** @type {any} */
  let scroller = null;
  /** @type {any[]} */
  const rows = [];
  const session = serve(
    () => <pane ref={(/** @type {any} */ n) => (scroller = n)}><For by="position" each={() => Array.from({ length: $read(count) }, (_, i) => i)}>{(/** @type {any} */ _n, /** @type {number} */ i) => <row ref={(/** @type {any} */ n) => ((rows[i] = n), n !== null && made(i))} />}</For></pane>,
    { port: port1, root: W },
  );
  t.after(() => {
    session.close();
    connection.close();
    port1.close();
    port2.close();
    $dispose(W);
  });
  await connection.idle();
  const pane = /** @type {any} */ (find(box, 'pane')[0]);
  /** What the pane had been given, and how often it was presented, at each scroll. @type {number[][]} */
  const scrolls = [];
  let top = 0;
  Object.defineProperty(pane, 'scrollTop', { get: () => top, set: v => void (scrolls.push([find(pane, 'row').length, H.presented]), (top = v)) });
  pane.offsetHeight = HEIGHT;
  pane.getBoundingClientRect = () => ({ top: TOP, height: HEIGHT });
  // Every row the pane holds has its box, those added later too.
  const make = H.element;
  const boxed = (/** @type {any} */ n) => Object.assign(n, { getBoundingClientRect: () => ({ top: TOP + find(pane, 'row').indexOf(n) * ROW - top, height: find(pane, 'row').includes(n) ? ROW : 0 }) });
  find(pane, 'row').forEach(boxed);
  H.element = (tag, props, parent) => boxed(make(tag, props, parent));
  return { H, W, count, connection, pane, rows, scrolls, errors, scroller: () => scroller };
}

describe('reveal in a worker', () => {
  it('scrolls the main thread\'s node, with no change to post it', async t => {
    const s = await served(t);
    reveal(s.scroller(), s.rows[9]);
    await s.connection.idle();
    assert.equal(s.pane.scrollTop, 180);
    reveal(s.scroller(), s.rows[8]);
    await s.connection.idle();
    assert.equal(s.scrolls.length, 1, 'in sight already');
    reveal(s.scroller(), s.rows[0]);
    await s.connection.idle();
    assert.equal(s.pane.scrollTop, 0);
  });

  it('comes after the changes made before it, applied and presented', async t => {
    const s = await served(t);
    const presented = s.H.presented;
    $batch(s.W, () => $write(s.count, 20));
    reveal(s.scroller(), s.rows[19]);
    await s.connection.idle();
    assert.equal(s.pane.scrollTop, 20 * ROW - HEIGHT);
    assert.equal(s.scrolls[0][0], 20, 'every row there');
    assert.ok(s.scrolls[0][1] > presented, 'presented');
  });

  it('waits for the rows a deferred change makes', async t => {
    /** @type {() => void} */
    let last = () => {};
    const built = new Promise(resolve => (last = () => resolve(undefined)));
    const s = await served(t, i => i === 599 && last());
    $batch(s.W, () => $defer(s.W, () => $write(s.count, 600)));
    await built;
    reveal(s.scroller(), s.rows[599]);
    await s.connection.idle();
    assert.equal(s.pane.scrollTop, 600 * ROW - HEIGHT);
  });

  it('does nothing for a node gone from the view, and none is left waiting by a failure', async t => {
    const s = await served(t);
    const last = s.rows[9];
    $write(s.count, 5);
    reveal(s.scroller(), last);
    await s.connection.idle();
    assert.equal(s.scrolls.length, 0);
    s.pane.getBoundingClientRect = () => {
      throw new Error('no box');
    };
    reveal(s.scroller(), s.rows[4]);
    await s.connection.idle();
    assert.match(String(s.errors[0]), /no box/, "connect's error hears it");
    s.pane.getBoundingClientRect = () => ({ top: TOP, height: HEIGHT });
    reveal(s.scroller(), s.rows[4]);
    await s.connection.idle();
    assert.equal(s.pane.scrollTop, 30);
    assert.equal(s.errors.length, 1);
  });
});
