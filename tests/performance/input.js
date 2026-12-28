// Record local feedback, independent of any device acknowledgement.
() => {
  const probe = window.inputProbe = {
    commands: [], intervals: [], moves: [], longTasks: [], running: false,
  };
  const send = mock.callService.bind(mock);
  mock.callService = (domain, action, data) => {
    probe.commands.push({ action, final: data.final === true });
    return send(domain, action, data);
  };

  let previous;
  function frame() {
    const now = performance.now();
    if (probe.running && previous) probe.intervals.push(now - previous);
    previous = now;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  new PerformanceObserver((list) => {
    if (probe.running) probe.longTasks.push(...list.getEntries().map((task) => task.duration));
  }).observe({ type: "longtask" });

  ui.shadowRoot.addEventListener("pointerdown", () => {
    if (probe.running) probe.current = { down: performance.now() };
  }, true);
  const preview = ui.previewSlide.bind(ui);
  ui.previewSlide = (...args) => {
    const result = preview(...args);
    if (probe.running && probe.current && ui.g?.slide) {
      const move = probe.current;
      probe.current = null;
      requestAnimationFrame(() => {
        move.ms = performance.now() - move.down;
        move.moved = ui.$("#scene .slide").getBoundingClientRect().left !== 0;
        probe.moves.push(move);
      });
    }
    return result;
  };
}
