// What a worker's nodes (Handles) and events (Inputs) tell and ask: boxes,
// scroll, focus, pointer capture and selection, held on the main thread by
// an in-memory host whose nodes have them.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { $focus, offsetAt, $moves, $surface, Show, View, Action, Edit, Label } from 'ren-core';
import { $signal, $read, $write, $batch, $dispose, $root } from 'rrx-core';
import { serve } from 'ren-core/worker';
import { connect } from 'ren-core/remote';
import { TEXT } from 'ren-core/host';
import { Tree, find } from './fixtures/tree.js';

/** The tags of the host that take the focus. */
const FOCUSED = new Set(['Action', 'Edit']);

/** A Tree whose nodes have what a renderer's do: a box (`node.box`), a scroll, the focus and pointers down. */
function Live() {
  const H = Tree();
  /** @type {any} */
  const surface = { activeElement: null };
  /** Pointers down, and what each is captured by. @type {Map<number, any>} */
  const down = new Map();
  /** @type {any[][]} */
  const log = [];
  /** @param {any} n */
  const live = n => {
    n.box = [0, 0, 0, 0];
    n.getRootNode = () => surface;
    n.getBoundingClientRect = () => ({ x: n.box[0], y: n.box[1], width: n.box[2], height: n.box[3] });
    n.focus = (/** @type {any} */ options) => {
      log.push(['focus', n.tag, options?.preventScroll === true]);
      if (!FOCUSED.has(n.tag) || n.props.disabled === true) return;
      surface.activeElement = n;
    };
    n.blur = () => void (surface.activeElement === n && (surface.activeElement = null));
    const reach = (/** @type {any} */ at) => at.children.flatMap((/** @type {any} */ c) => [...(FOCUSED.has(c.tag) ? [c] : []), ...reach(c)]);
    n.focusFirst = () => reach(n)[0]?.focus() === undefined && reach(n).length > 0;
    n.focusLast = () => reach(n).at(-1)?.focus() === undefined && reach(n).length > 0;
    n.setPointerCapture = (/** @type {number} */ id) => {
      if (!down.has(id)) throw new Error('no such pointer');
      down.set(id, n);
    };
    n.releasePointerCapture = (/** @type {number} */ id) => void down.set(id, null);
    n.hasPointerCapture = (/** @type {number} */ id) => down.get(id) === n;
    return n;
  };
  const make = H.element;
  H.element = (tag, props, parent) => live(make(tag, props, parent));
  live(H.layer());
  /** Sends an event to `node` and up from it, as a renderer does. @param {any} node @param {string} name @param {Record<string, any>} [event] */
  const send = (node, name, event = {}) => {
    const e = { type: name, target: node, ...event };
    for (let n = node; n !== null; n = n.parent) n.on[name]?.(e);
  };
  return { H, surface, down, log, send };
}

/** A view served to a Live host. @param {import('node:test').TestContext} t @param {(W: any) => any} view @param {any} [W] */
async function served(t, view, W = $root('worker')) {
  const live = Live();
  const box = live.H.element('box', null, null);
  const { port1, port2 } = new MessageChannel();
  const connection = connect(port2, live.H, box, { schedule: 'now' });
  const session = serve(() => view(W), { port: port1, root: W });
  t.after(() => {
    session.close();
    connection.close();
    port1.close();
    port2.close();
    $dispose(W);
  });
  await connection.idle();
  /** The real node of a tag. @param {string} tag */
  const real = tag => /** @type {any} */ (find(box, tag)[0]);
  return { ...live, W, box, real, connection, idle: () => connection.idle() };
}

describe('a worker\'s nodes', () => {
  it('have the box their event is heard with, and the event its nodes', async t => {
    /** @type {any[]} */
    const seen = [];
    /** @type {any} */
    let inner = null;
    /** @type {any} */
    let outer = null;
    const read = (/** @type {any} */ e) => {
      const b = e.currentTarget.getBoundingClientRect();
      seen.push([e.currentTarget === outer ? 'outer' : 'inner', e.target === inner, b.left, b.top, b.right, b.bottom, e.clientX, e.clientY, e.pointerType, e.pointerId, e.buttons, e.isPrimary]);
    };
    const s = await served(t, () => (
      <outer ref={(/** @type {any} */ n) => (outer = n)} onPointerDown={read}>
        <inner ref={(/** @type {any} */ n) => (inner = n)} onPointerDown={read} />
      </outer>
    ));
    assert.equal(inner.getBoundingClientRect().width, 0, 'not told yet');
    s.real('outer').box = [10, 20, 300, 200];
    s.real('inner').box = [30, 40, 100, 50];
    s.send(s.real('inner'), 'pointerdown', { x: 55, y: 60, button: 0, buttons: 1, pointerId: 7, pointerType: 'touch', isPrimary: true });
    await s.idle();
    assert.deepEqual(seen, [
      ['inner', true, 30, 40, 130, 90, 55, 60, 'touch', 7, 1, true],
      ['outer', true, 10, 20, 310, 220, 55, 60, 'touch', 7, 1, true],
    ]);
  });

  it('once their box is read, are told it before any event, a key\'s too, until they go', async t => {
    /** @type {any} */
    let far = null;
    /** @type {any[]} */
    const seen = [];
    const W = $root('worker');
    const shown = $signal(W, true);
    const s = await served(t, () => (
      <page>
        <Show when={() => $read(shown)}>{() => <far ref={(/** @type {any} */ n) => (far = n)} />}</Show>
        <row onKey={() => seen.push(far.getBoundingClientRect().left)} />
      </page>
    ), W);
    const real = s.real('far');
    let measured = 0;
    const box = real.getBoundingClientRect;
    real.getBoundingClientRect = () => (measured++, box());
    real.box = [5, 0, 10, 10];
    s.send(s.real('row'), 'key', { key: 'a' });
    await s.idle();
    await s.idle();
    assert.deepEqual([seen, measured, far.getBoundingClientRect().left], [[0], 1, 5], 'told once asked for');
    real.box = [9, 0, 10, 10];
    s.send(s.real('row'), 'key', { key: 'a' });
    await s.idle();
    assert.deepEqual([seen, measured], [[0, 9], 2]);
    Object.assign(real, { scrollTop: 4, scrollLeft: 0, clientWidth: 10, clientHeight: 10, scrollWidth: 10, scrollHeight: 90 });
    assert.equal(far.scrollHeight, 0, 'how far it scrolls the same way');
    await s.idle();
    await s.idle();
    assert.deepEqual([far.scrollTop, far.clientHeight, far.scrollHeight], [4, 10, 90]);
    $write(shown, false);
    await s.idle();
    s.send(s.real('row'), 'key', { key: 'a' });
    await s.idle();
    assert.deepEqual([seen, measured], [[0, 9, 9], 3], 'out of the view, it is not measured');
  });

  it('measured: calls back once what is read lies as the changes made leave it, again while it reads one there first, not once cancelled', async t => {
    /** @type {any} */
    let box = null;
    /** @type {any} */
    let far = null;
    /** @type {any} */
    let H = null;
    const W = $root('worker');
    const wide = $signal(W, 10);
    const s = await served(t, () => ((H = $surface()), (
      <box2 ref={(/** @type {any} */ n) => (box = n)} width={() => $read(wide)}>
        <box3 ref={(/** @type {any} */ n) => (far = n)} />
      </box2>
    )), W);
    const real = s.real('box2');
    const inner = s.real('box3');
    inner.scrollHeight = 7;
    inner.getBoundingClientRect = () => ({ x: 0, y: 0, width: 3, height: 1 });
    real.getBoundingClientRect = () => ({ x: 0, y: 0, width: real.props.width, height: 1 });
    /** @type {number[]} */
    const seen = [];
    const read = () => void seen.push(box.getBoundingClientRect().width);
    H.measured(read);
    for (let i = 0; i < 4; i++) await s.idle();
    assert.deepEqual(seen, [0, 10]);
    // What it reads by what it read is told too, round after round; a cancel ends those left.
    /** @type {any[]} */
    const steps = [];
    const chain = () => void steps.push(far.scrollHeight > 0 ? far.scrollHeight + (far.getBoundingClientRect().width || 0) : 0);
    H.measured(chain);
    for (let i = 0; i < 6; i++) await s.idle();
    assert.deepEqual(steps, [0, 7, 10]);
    $write(wide, 50);
    H.measured(read);
    H.measured(() => seen.push(-1))();
    for (let i = 0; i < 4; i++) await s.idle();
    assert.deepEqual(seen, [0, 10, 50]);
  });

  it('measured: a scroll the view set since it asked reads as it was when the boxes were told, and as set after', async t => {
    /** @type {any} */
    let strip = null;
    /** @type {any} */
    let item = null;
    /** @type {any} */
    let H = null;
    const s = await served(t, () => ((H = $surface()), (
      <strip ref={(/** @type {any} */ n) => (strip = n)}>
        <item ref={(/** @type {any} */ n) => (item = n)} />
      </strip>
    )));
    const real = s.real('strip');
    Object.assign(real, { scrollLeft: 0, scrollTop: 0, clientWidth: 100, scrollWidth: 400, clientHeight: 10, scrollHeight: 10 });
    s.real('item').getBoundingClientRect = () => ({ x: 150 - real.scrollLeft, y: 0, width: 20, height: 10 });
    /** @type {number[][]} */
    const seen = [];
    const read = () => void seen.push([strip.scrollLeft, item.getBoundingClientRect().x]);
    H.measured(read);
    for (let i = 0; i < 4; i++) await s.idle();
    seen.length = 0;
    H.measured(read);
    await Promise.resolve(); // posted
    strip.scrollLeft = 30;
    await s.idle();
    assert.deepEqual([seen, strip.scrollLeft], [[[0, 150]], 30]);
    // Asked after it, both are told as it leaves them.
    H.measured(read);
    for (let i = 0; i < 2; i++) await s.idle();
    assert.deepEqual([seen, strip.scrollLeft], [[[0, 150], [30, 120]], 30]);
    // Set again by what was called back, it reads as set from there on.
    H.measured(() => {
      read();
      strip.scrollLeft = 80;
      seen.push([strip.scrollLeft]);
    });
    await Promise.resolve(); // posted
    strip.scrollLeft = 60;
    await s.idle();
    assert.deepEqual([seen.slice(2), strip.scrollLeft], [[[30, 120], [80]], 80]);
  });

  it('are the target of an event on them, or the nearest the view holds, and hold the value it tells', async t => {
    /** @type {any[]} */
    const seen = [];
    /** @type {any} */
    let field = null;
    const s = await served(t, () => (
      <form onChange={(/** @type {any} */ e) => seen.push(e.target === field, e.target.value, e.target === e.currentTarget)}>
        <Edit ref={(/** @type {any} */ n) => (field = n)} />
      </form>
    ));
    const real = s.real('Edit');
    real.value = 'typed';
    s.send(real, 'change', { value: 'typed' });
    // A node the worker knows nothing of, inside the field (a host's own).
    const own = s.H.element('own', null, null);
    s.H.insert(real, own, null);
    s.send(own, 'change', { value: 'again' });
    await s.idle();
    assert.deepEqual(seen, [true, 'typed', false, true, 'again', false]);
    assert.equal(field.value, 'again');
  });

  it('tell the key: its code, a repeat, a word being composed, a default prevented and the way of the row', async t => {
    /** @type {any[]} */
    const seen = [];
    const s = await served(t, () => <row onKey={(/** @type {any} */ e) => seen.push([e.key, e.code, e.repeat, e.isComposing, e.defaultPrevented, e.rtl])} />);
    s.H.rtl = () => true;
    s.send(s.real('row'), 'key', { key: 'ArrowLeft', code: 'ArrowLeft', repeat: true });
    s.send(s.real('row'), 'key', { key: 'a', code: 'KeyA', isComposing: true, defaultPrevented: true });
    await s.idle();
    assert.deepEqual(seen, [
      ['ArrowLeft', 'ArrowLeft', true, false, false, true],
      ['a', 'KeyA', false, true, true, undefined],
    ]);
  });

  it('read the way the main thread tells: with a press, a size, a move and an arrow, for what is around too', async t => {
    /** @type {any} */
    let row = null;
    /** @type {any} */
    let item = null;
    /** @type {any[]} */
    const seen = [];
    const s = await served(t, () => (
      <page><row ref={(/** @type {any} */ n) => (row = n)}><item ref={(/** @type {any} */ n) => (item = n)} onPointerDown={() => seen.push(row.rtl)} onKey={() => seen.push(row.rtl)} onPress={() => seen.push(item.rtl)} /></row><other onResize={() => seen.push('other', item.rtl)} /></page>
    ));
    assert.equal(row.rtl, undefined);
    let rtl = true;
    s.H.rtl = () => rtl;
    s.send(s.real('other'), 'resize', { width: 1, height: 1 });
    s.send(s.real('item'), 'pointerdown', {});
    await s.idle();
    rtl = false;
    s.send(s.real('item'), 'press', {});
    s.send(s.real('item'), 'key', { key: 'ArrowRight' });
    await s.idle();
    assert.deepEqual(seen, ['other', true, true, true, false]);
  });

  it('asked for the focus in a press leave it to what was pressed, in a Tab go on from it, as a handler on the main thread', async t => {
    /** @type {any} */
    let field = null;
    const ask = () => field.focus();
    let asks = true;
    const s = await served(t, () => (
      <View>
        <Edit ref={(/** @type {any} */ n) => (field = n)} />
        <Action onPointerDown={() => asks && ask()} onKey={() => asks && ask()} onPress={() => asks && ask()} />
      </View>
    ));
    /** @type {any[]} */
    const on = [];
    s.H.onward = (/** @type {any} */ node, /** @type {boolean} */ back) => on.push([node === s.real('Edit'), back]);
    const action = s.real('Action');
    const focused = async (/** @type {string} */ type, /** @type {any} */ event) => {
      action.focus();
      on.length = 0;
      s.send(action, type, event);
      await s.idle();
      await s.idle();
      return [s.surface.activeElement === action ? 'pressed' : 'asked', ...on.flat()];
    };
    assert.deepEqual(await focused('pointerdown', { pointerType: 'mouse' }), ['pressed']);
    assert.deepEqual(await focused('pointerdown', { pointerType: 'mouse', defaultPrevented: true }), ['asked']);
    assert.deepEqual(await focused('pointerdown', { pointerType: 'touch' }), ['asked'], 'it moves the focus as it lifts');
    assert.deepEqual(await focused('press', {}), ['asked']);
    assert.deepEqual(await focused('key', { key: 'Tab', shiftKey: true }), ['asked', true, true]);
    assert.deepEqual(await focused('key', { key: 'Tab' }), ['asked', true, false]);
    assert.deepEqual(await focused('key', { key: 'Tab', defaultPrevented: true }), ['asked']);
    assert.deepEqual(await focused('key', { key: 'Enter' }), ['asked']);
    // Asked for before the worker heard of a press or a Tab: before its own move too.
    const crossed = async (/** @type {string} */ type, /** @type {any} */ event) => {
      action.focus();
      on.length = 0;
      ask();
      s.send(action, type, event);
      await s.idle();
      await s.idle();
      return [s.surface.activeElement === action ? 'pressed' : 'asked', ...on.flat()];
    };
    asks = false;
    assert.deepEqual(await crossed('pointerdown', { pointerType: 'mouse' }), ['pressed']);
    assert.deepEqual(await crossed('pointerdown', { pointerType: 'mouse', defaultPrevented: true }), ['asked']);
    assert.deepEqual(await crossed('key', { key: 'Tab' }), ['asked', true, false]);
    assert.deepEqual(await crossed('press', {}), ['asked']);
  });

  it('hear a drag with what it carries, and the files of the drop', async t => {
    /** @type {any[]} */
    const seen = [];
    const heard = (/** @type {any} */ e) => seen.push([e.type, e.files, e.types, e.x]);
    const s = await served(t, () => <row onDragEnter={heard} onDragLeave={heard} onDrop={heard} onPress={heard} />);
    const row = s.real('row');
    const file = new File(['abc'], 'a.txt', { type: 'text/plain' });
    s.send(row, 'dragenter', { files: 2, types: ['text/plain', ''], x: 4 });
    s.send(row, 'dragleave', { files: 0, types: [], x: 5 });
    s.send(row, 'drop', { files: [file], x: 6 });
    s.send(row, 'press', { x: 7 });
    await s.idle();
    const [dropped] = seen[2][1];
    assert.deepEqual([dropped.name, dropped.type, await dropped.text()], ['a.txt', 'text/plain', 'abc']);
    seen[2][1] = 1;
    assert.deepEqual(seen, [['dragenter', 2, ['text/plain', ''], 4], ['dragleave', 0, [], 5], ['drop', 1, undefined, 6], ['press', undefined, undefined, 7]]);
  });

  it('know the character a press was on, at its point', async t => {
    /** @type {any} */
    let label = null;
    /** @type {any[]} */
    const seen = [];
    const at = (/** @type {any} */ e) => seen.push([e.type, offsetAt(label, e.clientX, e.clientY), offsetAt(label, 0, 0), offsetAt(e.currentTarget, e.clientX, e.clientY)]);
    const s = await served(t, () => <row onPress={at} onPointerDown={at} onPointerMove={at}><Label ref={(/** @type {any} */ n) => (label = n)} text="abcdef" /></row>);
    const real = s.real('Label');
    real.offsetAt = (/** @type {number} */ x) => (x < 60 ? Math.round(x / 10) : -1);
    s.send(real, 'pointerdown', { x: 21, y: 5 });
    await s.idle();
    s.send(real, 'pointermove', { x: 42, y: 5 });
    s.send(real, 'press', { x: 39, y: 5 });
    await s.idle();
    s.send(real, 'press', { x: 90, y: 5 });
    await s.idle();
    assert.deepEqual(seen, [['pointerdown', 2, null, null], ['pointermove', null, null, null], ['press', 4, null, null], ['press', null, null, null]]);
  });

  it('know the character of the text drawn under a press on what holds it, where the renderer tells the text', async t => {
    /** @type {any} */
    let label = null;
    /** @type {any[]} */
    const seen = [];
    const s = await served(t, () => <row onPress={(/** @type {any} */ e) => seen.push(offsetAt(label, e.clientX, e.clientY))}><Label ref={(/** @type {any} */ n) => (label = n)} text="abcdef" /></row>);
    const [row, text] = [s.real('row'), s.real('Label')];
    text.offsetAt = (/** @type {number} */ x) => Math.round(x / 10);
    const root = { [TEXT]: { at: (/** @type {any} */ e) => (e.x < 60 ? { node: text, text: 'abcdef', pressed: true } : null) } };
    row.getRootNode = () => root;
    s.send(row, 'press', { x: 21, y: 5 });
    await s.idle();
    s.send(row, 'press', { x: 90, y: 5 });
    await s.idle();
    assert.deepEqual(seen, [2, null]);
  });

  it("hear the presses of a Label's runs, as they come and go, before those of the Label", async t => {
    /** @type {any[]} */
    const seen = [];
    const W = $root('worker');
    const run = (/** @type {string} */ text) => ({ text, onPress: (/** @type {any} */ e) => seen.push(text, e.type, e.currentTarget === node) });
    /** @type {any} */
    let H = null;
    /** @type {any} */
    let node = null;
    const [a, b] = ['a', 'b'].map(run);
    const list = $signal(W, /** @type {any} */ ([a, { text: ' plain ' }, b]));
    const on = $signal(W, true);
    const s = await served(t, () => ((H = $surface()), <Show when={() => $read(on)}><Label ref={(/** @type {any} */ n) => (node = n)} runs={() => $read(list)} onPress={() => seen.push('label')} /></Show>), W);
    const label = s.real('Label');
    const press = async (/** @type {any} */ of) => {
      seen.length = 0;
      of.onPress?.({ type: 'press', target: label });
      s.send(label, 'press', {});
      await s.idle();
      return [...seen];
    };
    const first = label.props.runs;
    assert.deepEqual(first.map((/** @type {any} */ r) => [r.text, typeof r.onPress]), [['a', 'function'], [' plain ', 'undefined'], ['b', 'function']]);
    assert.deepEqual([await press(first[0]), await press(first[1])], [['a', 'press', true, 'label'], ['label']]);
    $write(list, [b, run('c')]);
    await s.idle();
    const now = label.props.runs;
    assert.deepEqual([await press(now[0]), await press(now[1]), await press(first[0])], [['b', 'press', true, 'label'], ['c', 'press', true, 'label'], ['label']], 'one gone is heard no more, nor another in its place');
    const listening = () => H.handlers.filter((/** @type {any} */ h) => h != null).length;
    const before = listening();
    $write(on, false);
    await s.idle();
    assert.equal(before - listening(), 3, 'the Label gone, so are the listeners of its runs');
  });

  it('take the focus and give it, known at once and as the main thread answers', async t => {
    /** @type {Record<string, any>} */
    const refs = {};
    const ref = (/** @type {string} */ k) => (/** @type {any} */ n) => (refs[k] = n);
    const s = await served(t, () => (
      <View ref={ref('view')}>
        <Action ref={ref('first')} />
        <View ref={ref('empty')} />
        <Action ref={ref('off')} disabled />
        <View ref={ref('region')} tabIndex={-1}><Edit ref={ref('last')} /></View>
      </View>
    ));
    const active = () => refs.view.getRootNode().activeElement;
    assert.equal(active(), null);
    refs.first.focus({ preventScroll: true });
    assert.equal(active(), refs.first, 'at once');
    await s.idle();
    assert.equal(s.surface.activeElement, s.real('Action'));
    assert.deepEqual(s.log.at(-1), ['focus', 'Action', true]);
    refs.empty.focus();
    refs.off.focus();
    assert.equal(active(), refs.first, 'neither takes it');
    refs.first.blur();
    assert.equal(active(), null);
    await s.idle();
    assert.equal(s.surface.activeElement, null);
    assert.equal($focus(refs.view), true);
    assert.equal(active(), refs.first);
    assert.equal($focus(refs.view, true), true);
    assert.equal(active(), refs.last, 'its last');
    assert.equal($focus(refs.empty), false, 'none inside');
    await s.idle();
    assert.equal(s.surface.activeElement?.tag, 'Edit');
    assert.equal(active(), refs.last);
    // One the view takes for a focusable, which the renderer refuses.
    refs.region.focus();
    assert.equal(active(), refs.region);
    await s.idle();
    // The answer crosses back by the next round.
    await s.idle();
    assert.equal(active(), refs.last, 'as it is there');
  });

  it('tell the focus the user moved, heard or not, and none for a node gone', async t => {
    /** @type {any} */
    let first = null;
    /** @type {any} */
    let last = null;
    /** @type {any} */
    let shown = null;
    const s = await served(t, W => {
      shown = $signal(W, true);
      return <View><Action ref={(/** @type {any} */ n) => (first = n)} /><Show when={() => $read(shown)}>{() => <Edit ref={(/** @type {any} */ n) => (last = n)} />}</Show></View>;
    });
    s.surface.activeElement = s.real('Edit');
    s.box.on.focusin?.(/** @type {any} */ ({ type: 'focusin' }));
    await s.idle();
    assert.equal(first.getRootNode().activeElement, last);
    $batch(s.W, () => $write(shown, false));
    assert.equal(first.getRootNode().activeElement, null);
  });

  it('take a focus asked for before they are shown', async t => {
    /** @type {any} */
    let field = null;
    /** @type {any} */
    let shown = null;
    const s = await served(t, W => {
      shown = $signal(W, false);
      return <View><Show when={() => $read(shown)}>{() => <Edit ref={(/** @type {any} */ n) => (field = n)} />}</Show></View>;
    });
    $batch(s.W, () => $write(shown, true));
    field.focus();
    await s.idle();
    assert.equal(s.surface.activeElement, s.real('Edit'));
  });

  it('keep a pointer until its release, and hear the end of a press that ended first', async t => {
    /** @type {string[]} */
    const seen = [];
    const hear = (/** @type {any} */ e) => {
      seen.push(e.type);
      if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
      if (e.type === 'pointermove') seen.push(String(e.currentTarget.hasPointerCapture(e.pointerId)));
    };
    const s = await served(t, () => <track onPointerDown={hear} onPointerMove={hear} onPointerUp={hear} onPointerCancel={hear} />);
    const track = s.real('track');
    s.down.set(3, null);
    s.send(track, 'pointerdown', { pointerId: 3, x: 1, y: 1 });
    await s.idle();
    assert.equal(s.down.get(3), track, 'captured');
    s.send(track, 'pointermove', { pointerId: 3, x: 500, y: 1 });
    s.send(track, 'pointerup', { pointerId: 3, x: 500, y: 1 });
    s.down.delete(3);
    s.send(track, 'pointermove', { pointerId: 3, x: 1, y: 1 });
    await s.idle();
    assert.deepEqual(seen.splice(0), ['pointerdown', 'pointermove', 'true', 'pointerup', 'pointermove', 'false']);
    // Released elsewhere before the ask crossed.
    s.down.set(4, null);
    s.send(track, 'pointerdown', { pointerId: 4, x: 1, y: 1 });
    s.down.delete(4);
    await s.idle();
    await s.idle();
    assert.deepEqual(seen.splice(0), ['pointerdown', 'pointercancel']);
    // Released on it before the ask crossed: it heard so.
    s.down.set(5, null);
    s.send(track, 'pointerdown', { pointerId: 5, x: 1, y: 1 });
    s.send(track, 'pointerup', { pointerId: 5, x: 1, y: 1 });
    s.down.delete(5);
    await s.idle();
    await s.idle();
    assert.deepEqual(seen, ['pointerdown', 'pointerup']);
  });

  it('scroll, and tell how far they are and can go, as what they scroll grows too', async t => {
    /** @type {any} */
    let pane = null;
    /** @type {any[]} */
    const seen = [];
    const s = await served(t, () => (
      <pane ref={(/** @type {any} */ n) => (pane = n)} onScroll={() => seen.push([pane.scrollLeft, pane.scrollTop])}>
        <inside onResize={(/** @type {any} */ e) => seen.push([e.width, pane.scrollWidth, pane.clientWidth])} />
      </pane>
    ));
    assert.equal(pane.scrollTop, 0);
    pane.scrollTop = 60;
    pane.scrollLeft = 5.5;
    assert.equal(pane.scrollTop, 60, 'read back as set');
    await s.idle();
    const real = s.real('pane');
    assert.deepEqual([real.scrollTop, real.scrollLeft], [60, 5.5]);
    Object.assign(real, { scrollTop: 40, clientWidth: 100, clientHeight: 50, scrollWidth: 400, scrollHeight: 90 });
    s.send(real, 'scroll');
    await s.idle();
    real.scrollWidth = 700;
    s.send(s.real('inside'), 'resize', { width: 700, height: 90 });
    await s.idle();
    assert.deepEqual(seen, [[5.5, 40], [700, 700, 100]]);
    assert.deepEqual([pane.clientHeight, pane.scrollHeight], [50, 90]);
    /** What it reads back, set past its ends. */
    const ends = () => [-30, 9999].flatMap(to => ((pane.scrollLeft = to), (pane.scrollTop = to), [pane.scrollLeft, pane.scrollTop]));
    assert.deepEqual(ends(), [0, 0, 600, 40], 'within its ends, as an element');
    s.H.rtl = () => true;
    s.send(s.real('inside'), 'resize', { width: 700, height: 90 });
    await s.idle();
    assert.deepEqual(ends(), [-30, 0, 0, 40], 'right to left, below 0');
  });

  it('follow a node by its moves, with its box', async t => {
    /** @type {any[]} */
    const seen = [];
    /** @type {any} */
    let node = null;
    const Follow = () => {
      const view = <item ref={(/** @type {any} */ n) => ((node = n), $moves(n, () => seen.push([node.getBoundingClientRect().left, node.getBoundingClientRect().width])))} />;
      return view;
    };
    const s = await served(t, () => <Follow />);
    s.real('item').box = [8, 0, 40, 10];
    s.send(s.real('item'), 'move', { x: 8, y: 0 });
    await s.idle();
    assert.deepEqual(seen, [[8, 40]]);
  });

  it('select in a field, with the caret and its row told, and not over an edit made since', async t => {
    /** @type {any} */
    let field = null;
    /** @type {any[]} */
    const seen = [];
    const s = await served(t, () => <Edit ref={(/** @type {any} */ n) => (field = n)} onKey={() => seen.push([field.selectionStart, field.selectionEnd, field.selectionDirection, field.caretRow()])} onChange={() => {}} />);
    const real = s.real('Edit');
    Object.assign(real, { value: '', selectionStart: 2, selectionEnd: 5, selectionDirection: 'backward', caretRow: () => ({ row: 1, rows: 3 }) });
    /** @type {any[]} */
    const asked = [];
    real.setSelectionRange = (/** @type {any[]} */ ...a) => asked.push(a);
    assert.equal(field.selectionStart, undefined);
    assert.deepEqual(field.caretRow(), { row: 0, rows: 1 });
    s.send(real, 'key', { key: 'ArrowUp' });
    await s.idle();
    assert.deepEqual(seen, [[2, 5, 'backward', { row: 1, rows: 3 }]]);
    field.setSelectionRange(1, 3);
    await s.idle();
    assert.deepEqual(asked.splice(0), [[1, 3, 'forward']]);
    assert.equal(field.selectionEnd, 3);
    field.setSelectionRange(0, 0);
    s.send(real, 'change', { value: 'more' });
    await s.idle();
    assert.deepEqual(asked, [], 'the caret is the user\'s');
  });

  it('say where they show on the page from a panel of a scene', async t => {
    /** @type {any} */
    let at = null;
    const s = await served(t, () => <item onPress={(/** @type {any} */ e) => (at = e.currentTarget.getRootNode())} />);
    const real = s.real('item');
    real.box = [10, 10, 100, 50];
    real.getRootNode = () => ({ panel: true, activeElement: null, screen: (/** @type {any} */ _c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r, /** @type {number} */ b) => [200 + x / 2, 300 + y / 2, (r - x) / 2, (b - y) / 2] });
    s.send(real, 'press', { x: 20, y: 20 });
    await s.idle();
    assert.equal(at.panel, true);
    assert.deepEqual(at.screen(null, 20, 20, 40, 30), [210, 310, 10, 5]);
  });

  it('do nothing out of a view', async t => {
    /** @type {any} */
    let node = null;
    /** @type {any} */
    let shown = null;
    const s = await served(t, W => {
      shown = $signal(W, true);
      return <Show when={() => $read(shown)}>{() => <Action ref={(/** @type {any} */ n) => n !== null && (node = n)} />}</Show>;
    });
    $batch(s.W, () => $write(shown, false));
    await s.idle();
    node.focus();
    node.blur();
    node.setPointerCapture(1);
    node.scrollTop = 4;
    node.setSelectionRange(0, 1);
    assert.equal(node.getRootNode(), null);
    assert.equal(node.hasPointerCapture(1), false);
    assert.equal($focus(node), false);
    await s.idle();
    assert.equal(s.log.length, 0);
  });
});
