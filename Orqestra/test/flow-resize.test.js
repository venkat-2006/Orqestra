const { test } = require('node:test');
const assert = require('node:assert/strict');

test('React Flow resize work runs once per frame and discards removed observations', async t => {
  const { FlowResizeObserver } = await import('../web/src/flow-resize-observer.mjs');
  const frames = new Map();
  const calls = [];
  const framesAdded = [];
  let native;
  class Observer {
    constructor(notify) { native = this; this.notify = notify; }
    observe(target, options) { calls.push([target, options]); }
    unobserve(target) { calls.push(['removed', target]); }
    disconnect() { calls.push('disconnected'); }
  }
  globalThis.ResizeObserver = Observer;
  globalThis.requestAnimationFrame = callback => {
    const frame = framesAdded.push(callback);
    frames.set(frame, callback);
    return frame;
  };
  globalThis.cancelAnimationFrame = frame => frames.delete(frame);
  t.after(() => {
    delete globalThis.ResizeObserver;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const delivered = [];
  const observer = new FlowResizeObserver(rows => delivered.push(rows));
  const first = {};
  const second = {};
  observer.observe(first, { box: 'border-box' });
  observer.observe(second);
  native.notify([{ target: first, width: 10 }]);
  native.notify([{ target: first, width: 20 }, { target: second, width: 10 }]);
  observer.unobserve(second);
  assert.deepEqual(delivered, []);
  assert.equal(frames.size, 1);
  frames.get(1)();
  frames.delete(1);
  assert.deepEqual(delivered, [[{ target: first, width: 20 }]]);
  native.notify([{ target: first, width: 30 }]);
  observer.disconnect();
  assert.equal(frames.size, 0);
  assert.deepEqual(calls, [[first, { box: 'border-box' }], [second, undefined], ['removed', second], 'disconnected']);
});
