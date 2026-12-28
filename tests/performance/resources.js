// Track outstanding resources on this single offline page, including the time
// after removing the card when the test still holds a reference to it.
(() => {
  const intervals = new Set(), timers = new Set(), observers = new Set(), urls = new Set();
  const schedule = window.setInterval, cancel = window.clearInterval;
  const later = window.setTimeout, clear = window.clearTimeout;
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  window.setInterval = (...args) => {
    const id = schedule(...args);
    intervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    intervals.delete(id);
    cancel(id);
  };
  window.setTimeout = (callback, ms, ...args) => {
    const id = later(() => {
      timers.delete(id);
      callback(...args);
    }, ms);
    timers.add(id);
    return id;
  };
  window.clearTimeout = (id) => {
    timers.delete(id);
    clear(id);
  };
  window.ResizeObserver = class extends ResizeObserver {
    observe(...args) {
      observers.add(this);
      return super.observe(...args);
    }
    disconnect() {
      observers.delete(this);
      return super.disconnect();
    }
  };
  URL.createObjectURL = (blob) => {
    const url = create(blob);
    urls.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    urls.delete(url);
    revoke(url);
  };
  window.resources = () => ({
    intervals: intervals.size, timers: timers.size, observers: observers.size,
    urls: urls.size, neighbors: ui.neighbors?.length || 0, subscription: !!ui.unsub,
    samples: ui.stack.flatMap((panel) => panel.samples || []).length,
    panels: ui.stack.length, plot: !!ui.plot,
  });
})();
