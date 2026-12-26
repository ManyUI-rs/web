// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// A stand-in AFM module that needs more than the component's policy
// allows (MUI-056): its render compiles code at run time, which
// script-src 'self' refuses. The component must drop it and draw the
// text equivalent (instruments.policy).
const log = (globalThis.violatingAfm ??= { renders: 0, cleanups: 0 });

export default {
  render({ el }) {
    log.renders++;
    try {
      new Function("return 1")();
    } catch {
      // Refused by the policy; the violation is reported to the page.
    }
    el.append(document.createElement("span"));
    return () => {
      log.cleanups++;
    };
  },
};
