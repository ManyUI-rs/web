// Runs in the page; writes `{passed, failed: [...]}` into #result. The
// widgets of manyui-core c61a68e: links, status, filters and pagers,
// untrusted text and columns (MUI-046), secret and text entries (MUI-047,
// MUI-048), drawing areas (MUI-055) and instruments (MUI-056); editing a
// text entry (MUI-048); Unicode text in both directions (MUI-057).
import { init } from "/js/engine.js";
import { mount } from "/js/component.js";

const results = { passed: [], failed: [] };
const frames = (n = 3) =>
  new Promise((resolve) => {
    const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
    step();
  });
function check(name, condition, detail = "") {
  (condition ? results.passed : results.failed).push(condition ? name : `${name} ${detail}`);
}

const doc = (revision, { footer, previous = false } = {}) => ({
  version: "manyui-document/1",
  screen_id: "node",
  title: "Node n1",
  revision,
  root: {
    type: "group", id: "g", label: "",
    children: [
      { type: "link", id: "back", label: "Nodes", target: { route: "nodes" } },
      { type: "link", id: "docs", label: "Manual", target: { external: "https://docs.example/nodes" } },
      { type: "link", id: "other", label: "Elsewhere", target: { external: "https://other.example/" } },
      { type: "status", id: "phase", label: "Phase", value: "Draining", tone: "caution" },
      { type: "status", id: "ready", label: "Ready", value: "yes", tone: "positive" },
      { type: "status", id: "down", label: "Link", value: "down", tone: "critical" },
      {
        type: "filter", id: "kind", applies_to: "events", label: "Kind", selected: "all",
        options: [{ id: "all", label: "All" }, { id: "drain", label: "Drain" }],
      },
      {
        type: "table", id: "events",
        columns: [{ header: "Time", align: "start" }, { header: "Message", align: "start" }],
        rows: [
          { id: "e1", cells: ["12:00", "a\u202Eb"] },
          { id: "e2", cells: ["12:01", "tab\there <b>x</b>"] },
        ],
      },
      { type: "pager", id: "pages", applies_to: "events", label: "Events 1 to 2", previous, next: true },
      { type: "untrusted", id: "log", label: "Run log", lines: ["\u001b]0;owned\u0007", "<ESC>", "<b>bold</b>\u200b"] },
      { type: "secret_entry", id: "pass", label: "Passphrase", repeat: "first", length: 3, cursor: true },
      {
        type: "drawing", id: "pad", name: "Test area", text: "1 stroke",
        strokes: [{ points: [[0.1, 0.2, 0.5], [0.3, 0.4, 0.6]] }],
      },
      {
        type: "instrument", id: "pressure", kind: "gauge", name: "Inlet pressure", text: "4.2 bar, normal",
        ranges: [{ from: 0, to: 8, role: "normal" }], traits: { value: 4.2, unit: "bar", max: 10 },
      },
    ],
  },
  footer: footer ?? [
    {
      type: "text_entry", id: "host", label: "Host name", value: "node-1", caret: 4,
      max_length: 63, enabled: true, error: "Letters only",
    },
  ],
  untrusted_columns: [{ widget: "events", column: 1 }],
});

try {
  const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
  const host = document.getElementById("host");
  const intents = [];
  const errors = [];
  const component = mount(host, {
    manyui,
    externalOrigins: ["https://docs.example"],
    onIntent: (event) => intents.push(event),
    onError: (error) => errors.push(error),
  });
  check("render", component.render(doc(1)), JSON.stringify(errors));
  await frames();
  const $ = (selector) => host.querySelector(selector);
  const big = (node) => {
    const box = node?.getBoundingClientRect();
    return box && box.width >= 44 && box.height >= 44;
  };

  // Links: a route gives the follow intent; an allowed origin opens in a
  // new tab; any other external link is text.
  const route = $('[data-widget="back"]');
  check("route link", route?.getAttribute("role") === "link" && route.tabIndex === 0 && !route.hasAttribute("href"));
  check("route link text", route?.parentElement.textContent === "Nodes <nodes>", route?.parentElement.textContent);
  route.click();
  check("route link follows", intents.at(-1)?.widget === "back" && intents.at(-1).action.type === "follow", JSON.stringify(intents.at(-1)));
  route.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  check("Enter follows", intents.length === 2 && intents.at(-1).action.type === "follow");
  route.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true }));
  check("a held Enter follows nothing", intents.length === 2);
  check("route link is 44 px", big(route), JSON.stringify(route.getBoundingClientRect()));
  const allowed = $('[data-widget="docs"]');
  check("allowed external link opens in a new tab",
    allowed?.getAttribute("href") === "https://docs.example/nodes" && allowed.target === "_blank" && allowed.rel === "noopener noreferrer");
  check("external link shows its URL", allowed?.parentElement.textContent === "Manual <https://docs.example/nodes>");
  const other = [...host.querySelectorAll(".manyui-link-line")].find((line) => line.textContent.startsWith("Elsewhere"));
  check("other external link is text only", other && !other.querySelector("a") && other.textContent === "Elsewhere <https://other.example/>");

  // Status: the word for caution and critical, and a tone token.
  const statuses = [...host.querySelectorAll(".manyui-status")];
  check("status text", statuses.map((p) => p.textContent).join("|") === "Phase: Draining (caution)|Ready: yes|Link: down (critical)",
    statuses.map((p) => p.textContent).join("|"));
  check("caution tone from CSS", getComputedStyle(statuses[0]).borderInlineStartColor === "rgb(161, 92, 0)",
    getComputedStyle(statuses[0]).borderInlineStartColor);
  check("critical drawn like a warning", Number(getComputedStyle(statuses[2]).fontWeight) >= 700);

  // Filter: one button per option, the chosen one marked [x] and pressed.
  const options = [...host.querySelectorAll('.manyui-option[data-widget="kind"]')];
  check("filter options", options.map((b) => b.textContent).join("|") === "[x] All|[ ] Drain", options.map((b) => b.textContent).join("|"));
  check("chosen option pressed", options[0]?.getAttribute("aria-pressed") === "true" && options[1]?.getAttribute("aria-pressed") === "false");
  check("filter named and controls its list", $(".manyui-filter").getAttribute("aria-labelledby") && $(".manyui-filter").getAttribute("aria-controls") === $('[data-widget="events"]').id);
  check("filter label", $(".manyui-filter-label").textContent === "Kind: ");
  check("filter options are 44 px", options.every(big));
  options[1].click();
  check("filter intent", intents.at(-1)?.action?.type === "filter" && intents.at(-1).action.option === "drain" && intents.at(-1).revision === 1,
    JSON.stringify(intents.at(-1)));

  // Pager: only the moves that exist.
  const pager = $(".manyui-pager");
  check("pager text", pager?.textContent === "Events 1 to 2 >", pager?.textContent);
  const next = pager.querySelector('[data-part="next"]');
  check("pager move named", next?.getAttribute("aria-label") === "Next page" && !pager.querySelector('[data-part="previous"]'));
  check("pager move is 44 px", big(next));
  next.focus();
  next.click();
  check("page intent", intents.at(-1)?.action?.type === "page" && intents.at(-1).action.step === "next", JSON.stringify(intents.at(-1)));
  // The host answers with the next page: focus stays on the same move.
  check("next revision", component.render(doc(2, { previous: true })));
  check("focus kept on the move", document.activeElement?.dataset.part === "next" && document.activeElement.dataset.widget === "pages");
  check("both moves", $(".manyui-pager").textContent === "< Events 1 to 2 >", $(".manyui-pager").textContent);

  // Untrusted text: apart, labelled, escaped by the engine, never markup.
  const log = $(".manyui-untrusted");
  check("untrusted heading", log?.querySelector("h3")?.textContent === "Run log (unverified):", log?.querySelector("h3")?.textContent);
  const lines = [...log.querySelectorAll(".manyui-untrusted-line")].map((p) => p.textContent);
  check("untrusted lines escaped", JSON.stringify(lines) === JSON.stringify(["<ESC>]0;owned<U+0007>", "<<ESC>", "<<b>bold<</b><U+200B>"]),
    JSON.stringify(lines));
  // A heading and three lines, each text in its isolate.
  check("untrusted text is never markup", !host.querySelector("b") && log.querySelectorAll("*:not(bdi)").length === 4
    && log.querySelectorAll("bdi").length === 4);
  check("untrusted apart", getComputedStyle(log).borderTopStyle === "dashed");
  const headers = [...host.querySelectorAll('[data-widget="events"] th')].map((th) => th.textContent);
  check("untrusted column marked", headers.join("|") === "Time|Message (unverified)", headers.join("|"));
  const cells = [...host.querySelectorAll('[data-widget="events"] .manyui-untrusted-cell')].map((td) => td.textContent);
  check("untrusted cells escaped", JSON.stringify(cells) === JSON.stringify(["a<U+202E>b", "tab<TAB>here <<b>x<</b>"]), JSON.stringify(cells));
  check("trusted cells as given", host.querySelector('[data-widget="events"] td')?.textContent === "12:00");

  // A secret entry: the count only.
  const secret = $(".manyui-secret");
  check("secret mask", secret?.firstChild.textContent === "Passphrase (1/2): ***_" && secret.firstChild.getAttribute("aria-hidden") === "true",
    secret?.firstChild.textContent);
  check("secret spoken", secret?.querySelector(".manyui-hidden")?.textContent === "Passphrase, 1 of 2, masked field, 3 characters");
  check("secret not live", !secret.closest("[aria-live]"));
  check("a secret entry is never editable", !secret.isContentEditable && !secret.querySelector("[contenteditable]"));

  // A text entry: label, the host's value, error; editing it is below.
  const field = $('[data-widget="host"]');
  check("text entry label", document.getElementById(field?.getAttribute("aria-labelledby"))?.textContent === "Host name:");
  check("text entry value", field?.textContent === "node-1" && field.getAttribute("role") === "textbox" && field.getAttribute("aria-readonly") === "false",
    field?.textContent);
  check("text entry takes the focus and edits", field.isContentEditable && field.tabIndex === 0 && !host.querySelector("input, textarea"));
  check("no caret drawn but the browser's", field.querySelectorAll("*").length === 1 && field.firstElementChild.localName === "bdi");
  const error = document.getElementById(field.getAttribute("aria-describedby"));
  check("text entry error", error?.textContent === "Warning: Letters only" && field.getAttribute("aria-invalid") === "true", error?.textContent);
  check("disabled entry", component.render(doc(3, {
    footer: [{ type: "text_entry", id: "host", label: "Host name", value: "", caret: 0, max_length: 8, enabled: false }],
  })) && $('[data-widget="host"]').getAttribute("aria-disabled") === "true" && $(".manyui-entry-label").textContent === "Host name: [unavailable]",
  $(".manyui-entry-label")?.textContent);
  check("a disabled entry is read only", !$('[data-widget="host"]').isContentEditable
    && $('[data-widget="host"]').getAttribute("aria-readonly") === "true" && $('[data-widget="host"]').tabIndex === -1);

  // Drawing areas and instruments: their text equivalent only.
  check("drawing text", $(".manyui-drawing")?.textContent === "Test area: 1 stroke");
  check("no strokes drawn", !$(".manyui-drawing svg, .manyui-drawing canvas"));
  check("instrument text", $(".manyui-instrument")?.textContent === "Inlet pressure: 4.2 bar, normal" && $(".manyui-instrument").dataset.kind === "gauge");

  // Refusals, by code.
  check("untrusted text never in the footer", !component.render(doc(4, {
    footer: [{ type: "untrusted", id: "u", label: "Note", lines: ["Enter to confirm"] }],
  })) && errors.at(-1)?.code === "untrusted-in-footer", JSON.stringify(errors.at(-1)));
  check("nothing drawn after a refusal", host.querySelector(".manyui").children.length === 0);
  const bad = doc(5);
  bad.root.children[12].traits = { needle: 1 };
  check("instrument trait refused by name", !component.render(bad) && errors.at(-1)?.code === "instrument.trait"
    && errors.at(-1).widget === "pressure" && errors.at(-1).trait === "needle", JSON.stringify(errors.at(-1)));
  const link = doc(6);
  link.root.children[1].target.external = "https://good.example@evil.example/";
  check("link refused", !component.render(link) && errors.at(-1)?.code === "link");
  component.unmount();

  // The host's labels: a French separator and words.
  const french = mount(host, {
    manyui,
    labels: { separator: "\u202f: ", caution: "prudence", untrusted: "non vérifié" },
  });
  check("french render", french.render(doc(1)));
  check("french status", $(".manyui-status")?.textContent === "Phase\u202f: Draining (prudence)");
  check("french heading drops the trailing space", $(".manyui-untrusted h3")?.textContent === "Run log (non vérifié)\u202f:");
  check("french instrument", $(".manyui-instrument")?.textContent === "Inlet pressure\u202f: 4.2 bar, normal");
  check("no external link opens by default", !$('a[href]'));
  french.unmount();

  // Editing a text entry (MUI-048): the host owns the value. Each input is
  // one edit for the host, and the field changes only with its document.
  const edits = [];
  const entry = mount(host, { manyui, onIntent: (event) => edits.push(event), onError: (error) => errors.push(error) });
  const form = (revision, value, caret = Array.from(value).length) => ({
    version: "manyui-document/1", screen_id: "form", title: "Host", revision, ok: true,
    root: {
      type: "group", id: "g", label: "",
      children: [
        { type: "text_entry", id: "name", label: "Host name", value, caret, max_length: 63, enabled: true },
        { type: "choice", id: "ok", label: "OK", enabled: true },
      ],
    },
  });
  const named = () => $('[data-widget="name"]');
  const typed = (data) => named().dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, bubbles: true, cancelable: true }));
  const press = (key) => named().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const last = () => JSON.stringify(edits.at(-1));
  check("form render", entry.render(form(1, "ab")), JSON.stringify(errors.at(-1)));
  await frames();
  named().focus();
  // The caret is the browser's, at the document's caret, in scalar values.
  const caretAt = () => {
    const selection = document.getSelection();
    const text = named().querySelector("bdi")?.firstChild;
    return selection?.anchorNode === text ? Array.from(text.data.slice(0, selection.anchorOffset)).length : null;
  };
  check("the caret is at the document's on focus", caretAt() === 2, String(caretAt()));
  check("Enter's key says go on a screen marked OK", named().getAttribute("enterkeyhint") === "go");
  check("a text keyboard", named().getAttribute("inputmode") === "text");
  check("typing is cancelled", !typed("c"));
  check("typing gives one insert", edits.length === 1 && edits[0].type === "entry" && edits[0].widget === "name"
    && edits[0].revision === 1 && JSON.stringify(edits[0].edit) === '{"insert":"c"}', JSON.stringify(edits));
  check("nothing typed is drawn", named().textContent === "ab", named().textContent);
  check("the host's document draws it", entry.render(form(2, "abc")) && named().textContent === "abc");
  check("focus stays in the entry", document.activeElement === named());
  check("the caret follows the document's after a draw", caretAt() === 3, String(caretAt()));
  check("Backspace is cancelled", !press("Backspace"));
  check("Backspace gives a delete back", edits.length === 2 && edits.at(-1).edit === "backspace", last());
  press("ArrowLeft");
  check("Left moves the caret", JSON.stringify(edits.at(-1).edit) === '{"caret":"left"}', last());
  check("still the host's value", named().textContent === "abc");
  const clipboard = new DataTransfer();
  clipboard.setData("text/plain", "x\r\ny\tz");
  named().dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  check("a paste is one insert, a line break as a space", edits.length === 4 && JSON.stringify(edits.at(-1).edit) === '{"insert":"x yz"}', last());
  // Three edits in flight: Enter waits for the host's answer to the last.
  check("Enter is cancelled", !press("Enter"));
  check("Enter is held while edits are in flight", edits.length === 4, last());
  entry.render(form(3, "ab"));
  entry.render(form(4, "ab", 1));
  await frames();
  check("held until the last answer", edits.length === 4, last());
  entry.render(form(5, "ax yzb", 5));
  await frames();
  check("released once the last answer is drawn", edits.length === 5 && edits.at(-1).type === "choice" && edits.at(-1).choice === "ok", last());
  await frames();
  check("released once", edits.length === 5);
  press("Enter");
  check("Enter at once with nothing in flight", edits.length === 6 && edits.at(-1).type === "choice", last());
  // A press maps the place in the text drawn to the host's value: "b" is
  // drawn at 9 in "a<U+0007>b", and is 2 in the value (TA-57).
  check("a control drawn escaped", entry.render(form(6, "a\u0007b")) && named().textContent === "a<U+0007>b", named().textContent);
  await frames();
  const text = named().querySelector("bdi").firstChild;
  const at = (from, to) => {
    const range = document.createRange();
    range.setStart(text, from);
    range.setEnd(text, to);
    const box = range.getBoundingClientRect();
    named().dispatchEvent(new MouseEvent("mousedown", {
      button: 0, clientX: box.right - 1, clientY: box.top + box.height / 2, bubbles: true, cancelable: true,
    }));
  };
  at(9, 10);
  check("a press after the b is 3 in the value", JSON.stringify(edits.at(-1).edit) === '{"caret":{"to":3}}' && edits.at(-1).revision === 6, last());
  at(8, 9);
  check("a press at the end of the escape is 2 in the value", JSON.stringify(edits.at(-1).edit) === '{"caret":{"to":2}}', last());
  check("a press focuses the entry", document.activeElement === named());
  // An input method: its text is never sent, and a document that comes
  // while it composes is drawn once it ends.
  const field2 = named();
  const keys = edits.length;
  const composing = new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
  check("an input method's key is its own", field2.dispatchEvent(composing) && edits.length === keys, last());
  field2.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
  entry.render(form(7, "a\u0007bz"));
  check("drawing waits for the composition", named() === field2 && field2.textContent === "a<U+0007>b", named().textContent);
  const composed = edits.length;
  // The platform draws the composed text at the caret, as
  // insertCompositionText does, then commits it.
  field2.querySelector("bdi").firstChild.appendData("日本");
  field2.dispatchEvent(new CompositionEvent("compositionend", { data: "日本", bubbles: true }));
  check("a composition commits one insert", edits.length === composed + 1 && JSON.stringify(edits.at(-1).edit) === '{"insert":"日本"}', last());
  check("then the host's document is drawn", named() !== field2 && named().textContent === "a<U+0007>bz", named().textContent);
  check("the field keeps the focus after a composition", document.activeElement === named());
  check("and the caret, at the document's", caretAt() === 11, String(caretAt()));
  // A phone's keyboard recomposes a committed word the caret entered, and
  // corrects it: its committed text is the whole word, "nide" becoming
  // "node". What changed replaces what it changed, never the word inserted
  // again (ClusterConsole's review). Another screen, so that nothing is in
  // flight from the presses above.
  entry.render({ ...form(8, "nide one", 8), screen_id: "rename" });
  await frames();
  const field3 = named();
  const before = edits.length;
  field3.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
  const word = field3.querySelector("bdi").firstChild;
  word.replaceData(0, 4, "node");
  field3.dispatchEvent(new CompositionEvent("compositionend", { data: "node", bubbles: true }));
  const recomposed = edits.slice(before);
  const replaced = recomposed.map((event) => JSON.stringify(event.edit));
  check("a recomposed word is replaced", JSON.stringify(replaced) === JSON.stringify([
    '{"caret":{"to":2}}', '"backspace"', '{"insert":"o"}',
  ]), JSON.stringify(replaced));
  check("each on the revision drawn", recomposed.length > 0 && recomposed.every((event) => event.revision === 8), last());
  check("the field shows the host's value only", named().textContent === "nide one", named().textContent);
  // A word recomposed unchanged (the caret only put in it) gives nothing.
  entry.render(form(9, "nodes one", 9));
  await frames();
  const field4 = named();
  const unchanged = edits.length;
  field4.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
  field4.dispatchEvent(new CompositionEvent("compositionend", { data: "nodes", bubbles: true }));
  check("a word recomposed unchanged gives no edit", edits.length === unchanged, last());
  // Enter does nothing on a screen not marked OK, whose first choice may
  // be Power off.
  const unmarked = { ...form(10, "n1"), screen_id: "power", ok: undefined };
  unmarked.root.children[1] = { type: "choice", id: "off", label: "Power off", enabled: true };
  check("an unmarked form renders", entry.render(JSON.parse(JSON.stringify(unmarked))), JSON.stringify(errors.at(-1)));
  await frames();
  const quiet = edits.length;
  press("Enter");
  await frames();
  check("Enter never chooses on a screen not marked OK", edits.length === quiet, last());
  check("Enter's key says done there", named().getAttribute("enterkeyhint") === "done");
  entry.unmount();

  // OK and Back (MUI-052), on the playground's right-to-left question: OK
  // does what Enter does, the first enabled choice, which is marked; Back
  // is the host's Escape, an outcome, drawn for a host that hears it.
  const chosen = [];
  const outcomes = [];
  const question = mount(host, {
    manyui,
    onIntent: (event) => chosen.push(event),
    onOutcome: (outcome) => outcomes.push(outcome),
    onError: (error) => errors.push(error),
  });
  const language = (extra = {}) => ({
    version: "manyui-document/1", screen_id: "language", title: "\u0627\u0644\u0625\u0639\u062f\u0627\u062f\u0627\u062a",
    dir: "rtl", lang: "ar", ok: true, back: true, ...extra,
    root: {
      type: "group", id: "main", label: "",
      children: [
        { type: "text", id: "intro", text: "\u0627\u062e\u062a\u0631 \u0644\u063a\u0629 \u0627\u0644\u0648\u0627\u062c\u0647\u0629." },
        { type: "choice", id: "arabic", label: "\u0627\u0644\u0639\u0631\u0628\u064a\u0629", enabled: true },
        { type: "choice", id: "english", label: "English", enabled: true },
      ],
    },
  });
  check("question render", question.render(language()), JSON.stringify(errors.at(-1)));
  await frames();
  const drawnParts = () => JSON.stringify([...host.querySelectorAll(".manyui-buttons button")].map((b) => b.dataset.part));
  check("Back then OK", drawnParts() === '["back","ok"]', drawnParts());
  const okButton = $('.manyui-buttons [data-part="ok"]');
  const backButton = $('.manyui-buttons [data-part="back"]');
  check("OK and Back named", okButton?.textContent === "OK" && backButton?.textContent === "Back");
  check("OK and Back are 44 px", big(okButton) && big(backButton));
  check("Back at the start, right of OK, in a right-to-left screen",
    okButton && backButton && backButton.getBoundingClientRect().left >= okButton.getBoundingClientRect().right,
    JSON.stringify([backButton?.getBoundingClientRect().left, okButton?.getBoundingClientRect().right]));
  const arabicChoice = $('[data-choice="arabic"]');
  const englishChoice = $('[data-choice="english"]');
  check("the choice OK answers is current", arabicChoice?.getAttribute("aria-current") === "true"
    && !englishChoice?.hasAttribute("aria-current"));
  check("OK is described by it", arabicChoice?.id !== "" && okButton?.getAttribute("aria-describedby") === arabicChoice?.id
    && document.getElementById(okButton.getAttribute("aria-describedby")) === arabicChoice);
  const dot = (node) => getComputedStyle(node, "::before");
  check("marked by a dot and bold, not by colour alone",
    Number(getComputedStyle(arabicChoice).fontWeight) >= 700 && dot(arabicChoice).borderTopStyle === "solid"
      && parseFloat(dot(arabicChoice).borderTopWidth) > 0 && dot(englishChoice).content === "none"
      && Number(getComputedStyle(englishChoice).fontWeight) < 700,
    JSON.stringify([getComputedStyle(arabicChoice).fontWeight, dot(arabicChoice).borderTopWidth, dot(englishChoice).content]));
  check("the dot is no text", arabicChoice?.textContent === "\u0627\u0644\u0639\u0631\u0628\u064a\u0629");
  okButton.click();
  check("OK chooses it", chosen.length === 1 && chosen[0].type === "choice" && chosen[0].choice === "arabic",
    JSON.stringify(chosen));
  backButton.click();
  check("Back is the host's Escape, no event", JSON.stringify(outcomes) === '["cancel"]' && chosen.length === 1,
    JSON.stringify(outcomes));
  // A revision that disables the choice OK answers moves the target by
  // itself (KG-08d): nothing is marked, the next OK only confirms where it
  // went and marks it, and the one after chooses it.
  const skipped = language();
  skipped.root.children[1].enabled = false;
  check("skipped render", question.render(skipped));
  check("a target a revision moved is not marked",
    !$('[aria-current="true"]') && !$('[data-part="ok"]')?.hasAttribute("aria-describedby"));
  const unconfirmed = chosen.length;
  $('[data-part="ok"]').click();
  check("the next OK only confirms it, and marks it", chosen.length === unconfirmed
    && $('[aria-current="true"]')?.dataset.choice === "english"
    && $('[data-part="ok"]').getAttribute("aria-describedby") === $('[data-choice="english"]').id,
    JSON.stringify(chosen.slice(unconfirmed)));
  $('[data-part="ok"]').click();
  check("and the one after chooses it", chosen.length === unconfirmed + 1 && chosen.at(-1)?.choice === "english",
    JSON.stringify(chosen.at(-1)));
  // A screen with an action of its own has no OK, and nothing is marked.
  check("actions render", question.render(language({ actions: ["english"] })), JSON.stringify(errors.at(-1)));
  check("no OK beside an action", drawnParts() === '["back"]' && !$("[aria-current]"), drawnParts());
  check("unmarked render", question.render(language({ ok: undefined, back: undefined })));
  check("no button on a screen not marked", !$(".manyui-buttons") && !$("[aria-current]"));
  // Without choices, OK is the host's Enter.
  const notice = {
    version: "manyui-document/1", screen_id: "notice", title: "Notice", ok: true,
    root: { type: "group", id: "g", label: "", children: [{ type: "text", id: "t", text: "Done." }] },
  };
  check("notice render", question.render(notice));
  $('[data-part="ok"]')?.click();
  check("OK without choices confirms", JSON.stringify(outcomes) === '["cancel","confirm"]', JSON.stringify(outcomes));
  question.unmount();
  // A host that hears no outcome gets no button that would do nothing.
  const deaf = mount(host, { manyui, onError: (error) => errors.push(error) });
  check("deaf render", deaf.render(language()));
  check("without onOutcome, OK only", drawnParts() === '["ok"]', drawnParts());
  check("deaf notice render", deaf.render(notice));
  check("without onOutcome, no OK without choices", !$(".manyui-buttons"));
  deaf.unmount();

  // CA-03: Enter from a text entry takes the option it answers, never an
  // action, which acts only by itself; and an action has no mark.
  const picked = [];
  const saver = mount(host, { manyui, onIntent: (event) => picked.push(event), onError: (error) => errors.push(error) });
  const saving = (plain) => ({
    version: "manyui-document/1", screen_id: plain ? "save-1" : "save-2", title: "Host", ok: true, actions: ["save"],
    root: {
      type: "group", id: "g", label: "",
      children: [
        { type: "text_entry", id: "name", label: "Host name", value: "n1", caret: 2, max_length: 63, enabled: true },
        { type: "choice", id: "plain", label: "Plain", enabled: plain },
        { type: "choice", id: "save", label: "Save", enabled: true },
      ],
    },
  });
  check("an option and an action render", saver.render(saving(true)), JSON.stringify(errors.at(-1)));
  await frames();
  check("no OK beside the action, the option marked",
    !$('[data-part="ok"]') && $('[aria-current="true"]')?.dataset.choice === "plain");
  named().focus();
  press("Enter");
  check("Enter from the entry takes the option", picked.at(-1)?.type === "choice" && picked.at(-1).choice === "plain",
    JSON.stringify(picked));
  check("only an action enabled renders", saver.render(saving(false)), JSON.stringify(errors.at(-1)));
  await frames();
  named().focus();
  const taken = picked.length;
  press("Enter");
  await frames();
  check("Enter from the entry never takes the action, which is not marked",
    picked.length === taken && !$("[aria-current]"), JSON.stringify(picked.at(-1)));
  $('[data-choice="save"]').click();
  check("the action acts by itself", picked.at(-1)?.choice === "save", JSON.stringify(picked.at(-1)));
  saver.unmount();

  // Unicode text in both directions (MUI-057): each text in its own
  // isolate, controls as manyui-core escapes them.
  const unicode = mount(host, { manyui, onError: (error) => errors.push(error) });
  const arabic = "\u0627\u0644\u0642\u0631\u0635";
  const tags = (cells, extra = {}) => ({
    version: "manyui-document/1", screen_id: "tags", title: "Tags", ...extra,
    root: {
      type: "group", id: "g", label: "",
      children: [
        {
          type: "tree", id: "tree",
          columns: [{ header: "Tag", align: "start" }, { header: "Notes", align: "end" }],
          rows: cells.map((cell, index) => ({
            id: `t${index}`, depth: 0, expandable: false, expanded: false, cells: [cell, "3"],
          })),
        },
        { type: "status", id: "phase", label: "Phase", value: "ab\u202Ecd", tone: "caution" },
      ],
    },
  });
  check("unicode render", unicode.render(tags([arabic, "x\u202Eyz", "bell\u0007"])), JSON.stringify(errors.at(-1)));
  const first = () => [...host.querySelectorAll('[data-widget="tree"] tbody tr')].map((tr) => tr.cells[0].querySelector("bdi"));
  let cell = first();
  check("an Arabic cell is drawn with dir=auto", cell[0]?.getAttribute("dir") === "auto" && cell[0].textContent === arabic);
  check("an Arabic cell is isolated", cell[0] && getComputedStyle(cell[0]).unicodeBidi === "isolate");
  check("an Arabic cell runs right to left", cell[0] && getComputedStyle(cell[0]).direction === "rtl",
    cell[0] && getComputedStyle(cell[0]).direction);
  check("a left-to-right cell stays left to right", cell[1] && getComputedStyle(cell[1]).direction === "ltr");
  // An override in a cell applies within its isolate: "yz" is drawn "zy",
  // and the text is not escaped.
  const box = (node, from, to) => {
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    return range.getBoundingClientRect();
  };
  const overridden = cell[1]?.firstChild;
  check("an override is kept as given", overridden?.data === "x\u202Eyz", JSON.stringify(overridden?.data));
  check("an override applies within its cell", overridden && box(overridden, 3, 4).right <= box(overridden, 2, 3).left + 0.5);
  check("an override stays inside its isolate", cell[1] && cell[1].getBoundingClientRect().right
    <= cell[1].closest("td").getBoundingClientRect().right + 0.5);
  // An override left open is closed at the end of its text: the mark after
  // the status's value is not reordered.
  const status = $(".manyui-status");
  const value = status?.querySelectorAll("bdi")[1];
  const mark = status?.lastChild;
  check("status text with an override", status?.textContent === "Phase: ab\u202Ecd (caution)", status?.textContent);
  check("an override never reaches the next text", value && mark?.nodeType === Node.TEXT_NODE
    && value.getBoundingClientRect().right <= box(mark, 0, mark.data.length).left + 0.5);
  // A control is shown as manyui-core's escape, never raw.
  check("a bell is shown as its escape", cell[2]?.textContent === "bell<U+0007>", JSON.stringify(cell[2]?.textContent));
  check("no control in the page", !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(host.querySelector(".manyui").textContent.replace(/[\n\t ]/g, "")));
  // The root carries the document's direction and language, only when set.
  check("rtl render", unicode.render(tags([arabic], { dir: "rtl", lang: "ar" })));
  const root = host.querySelector(".manyui");
  check("root dir and lang", root.getAttribute("dir") === "rtl" && root.getAttribute("lang") === "ar");
  check("title isolated", $(".manyui-title bdi")?.getAttribute("dir") === "auto");
  check("plain render", unicode.render(tags(["plain"])));
  check("no dir or lang when unset", !root.hasAttribute("dir") && !root.hasAttribute("lang"));
  // Literal text (UT-13): the override shown, not applied.
  check("literal render", unicode.render(tags(["x\u202Eyz"], { literal_columns: [{ widget: "tree", column: 0 }] })));
  cell = first();
  check("a literal cell shows its override", cell[0]?.textContent === "x<U+202E>yz", JSON.stringify(cell[0]?.textContent));
  check("bad dir refused", !unicode.render(tags(["x"], { dir: "auto" })) && errors.at(-1)?.code === "dir", JSON.stringify(errors.at(-1)));
  unicode.unmount();
  check("unmount removes everything", host.children.length === 0);
} catch (error) {
  results.failed.push(`exception ${error?.stack ?? error}`);
}
document.getElementById("result").textContent = JSON.stringify(results);
