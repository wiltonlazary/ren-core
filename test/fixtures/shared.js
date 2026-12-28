// Which handlers of a log got the same event object: in both modes, those
// one dispatch reaches, whatever name each listens to.

/** The event the last handler of each log got. @type {WeakMap<any[], any>} */
const lasts = new WeakMap();

/**
 * '=' when the event is the very object the last handler got, else ''.
 * Never for a frozen event, which unrelated dispatches may share: it has no
 * number to cross to a worker with.
 * @param {any[]} log @param {any} event
 */
export function shared(log, event) {
  const same = lasts.get(log) === event && !Object.isFrozen(event);
  lasts.set(log, event);
  return same ? '=' : '';
}
