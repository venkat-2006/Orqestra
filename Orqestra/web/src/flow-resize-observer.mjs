// React Flow updates its node and viewport stores synchronously when it measures
// an element. Deliver those measurements outside the browser's resize loop so
// the resulting DOM work cannot invalidate another observer in that loop.
export class FlowResizeObserver {
  #observer;
  #frame = null;
  #pending = new Map();

  constructor(callback) {
    this.#observer = new ResizeObserver(entries => {
      for (const entry of entries) this.#pending.set(entry.target, entry);
      if (this.#frame === null) {
        this.#frame = requestAnimationFrame(() => {
          this.#frame = null;
          const pending = Array.from(this.#pending.values());
          this.#pending.clear();
          if (pending.length) callback(pending, this);
        });
      }
    });
  }

  observe(target, options) {
    this.#observer.observe(target, options);
  }

  unobserve(target) {
    this.#pending.delete(target);
    this.#observer.unobserve(target);
  }

  disconnect() {
    if (this.#frame !== null) {
      cancelAnimationFrame(this.#frame);
      this.#frame = null;
    }
    this.#pending.clear();
    this.#observer.disconnect();
  }
}
