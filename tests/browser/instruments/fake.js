// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// A stand-in AFM module for the component's instrument host (MUI-056):
// it records what the host gives it and does in `globalThis.fakeAfm`, for
// tests/browser/instruments.js. It draws an SVG and the value, follows
// `change:value`, starts a timer and a document listener that its cleanup
// stops, calls set, save_changes and send as a control's pointer handler
// would, and throws for a meter.
const log = (globalThis.fakeAfm ??= {
  initializes: 0, initCleanups: 0, renders: 0, cleanups: 0, models: [], changes: [], errors: [], timers: 0,
});

export default {
  initialize({ model }) {
    log.initializes++;
    return () => {
      log.initCleanups++;
    };
  },
  render({ model, el }) {
    if (model.get("_kind") === "meter") {
      throw new Error("fake: no meter");
    }
    log.renders++;
    log.models.push(model);
    try {
      model.set("value", 99);
      model.save_changes();
      model.send({ type: "ack" });
    } catch (error) {
      log.errors.push(String(error));
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "fake-afm");
    const value = document.createElement("span");
    value.className = "fake-value";
    value.textContent = String(model.get("value"));
    el.append(svg, value);
    const onValue = (_model, next) => {
      log.changes.push([model.get("_kind"), next]);
      value.textContent = String(model.get("value"));
    };
    model.on("change:value", onValue);
    log.timers++;
    const timer = setInterval(() => {}, 1000);
    const onPointer = () => {};
    document.addEventListener("pointerdown", onPointer);
    return () => {
      log.cleanups++;
      log.timers--;
      clearInterval(timer);
      document.removeEventListener("pointerdown", onPointer);
      model.off("change:value", onValue);
    };
  },
};
