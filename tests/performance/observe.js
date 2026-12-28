// Measure only the mounted test instance. The original methods keep their arguments,
// return values and scheduling. No observer or timer runs on the shipped dashboard.
(card) => {
  if (card.benchmark) return;
  let counts;
  card.benchmark = {
    start() {
      counts = {
        assignments: 0, queued: 0, combined: 0, attempted: 0, scenes: 0, same: 0,
        sheets: 0, sameSheets: 0, preparations: 0, reused: 0, stage: 0,
        refresh: 0, sync: 0, paintMs: [], sheetMs: [], prepareMs: [],
      };
    },
    read() { return counts; },
  };
  card.benchmark.start();

  let owner = Object.getPrototypeOf(card);
  while (owner && !Object.hasOwn(owner, "hass")) owner = Object.getPrototypeOf(owner);
  const assign = Object.getOwnPropertyDescriptor(owner, "hass").set;
  Object.defineProperty(card, "hass", {
    configurable: true,
    set(value) {
      counts.assignments++;
      assign.call(this, value);
    },
  });

  function observe(name, measure) {
    const original = card[name].bind(card);
    card[name] = (...args) => measure(() => original(...args));
  }
  for (const [name, counter] of [["refreshSoon", "refresh"], ["sync", "sync"], ["stage", "stage"]]) {
    observe(name, (run) => {
      counts[counter]++;
      return run();
    });
  }
  observe("queue", (run) => {
    counts.queued++;
    if (card.update) counts.combined++;
    return run();
  });
  observe("prepareSlides", (run) => {
    counts.preparations++;
    const previous = card.neighbors;
    const start = performance.now();
    const result = run();
    counts.prepareMs.push(performance.now() - start);
    counts.reused += card.neighbors?.filter((node, i) => node === previous?.[i]).length || 0;
    return result;
  });
  // Count deferred attempts separately from DOM replacements. Equality checks happen
  // after the measured call. A changed title must still reach the rendered scene.
  for (const scene of [true, false]) {
    const current = () => scene ? card.$("#scene").firstElementChild : card.$(".body");
    observe(scene ? "paint" : "draw", (run) => {
      if (scene) counts.attempted++;
      const old = current();
      const start = performance.now();
      const result = run();
      counts[scene ? "paintMs" : "sheetMs"].push(performance.now() - start);
      const next = current();
      if (old && next && old !== next) {
        counts[scene ? "scenes" : "sheets"]++;
        if (old.isEqualNode(next)) counts[scene ? "same" : "sameSheets"]++;
      }
      return result;
    });
  }
}
