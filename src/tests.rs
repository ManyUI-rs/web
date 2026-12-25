use super::*;

/// A treemap of `/home` (a frame holding `a` and `b`) and its tree, with a
/// choice, at `revision`.
fn document(revision: u64, selected: Option<&str>) -> String {
    let mut tiles = json!({
        "type": "tiles", "id": "map", "equivalent": "tree",
        "tiles": [
            {"id": "/home", "x": 0, "y": 0, "w": 10000, "h": 10000, "tone": "neutral", "depth": 0, "frame": true, "label": "home"},
            {"id": "/home/a", "x": 0, "y": 1000, "w": 5000, "h": 9000, "tone": {"category": 0}, "depth": 1, "frame": false, "label": "a"},
            {"id": "/home/b", "x": 5000, "y": 1000, "w": 5000, "h": 9000, "tone": {"category": 11}, "depth": 1, "frame": false, "label": "b"}
        ]
    });
    if let Some(selected) = selected {
        tiles["selected"] = json!(selected);
    }
    json!({
        "version": "manyui-document/1", "screen_id": "usage", "title": "Disk usage",
        "revision": revision,
        "root": {"type": "group", "id": "g", "label": "", "children": [
            tiles,
            {"type": "tree", "id": "tree",
             "columns": [{"header": "Name", "align": "start"}],
             "rows": [
                {"id": "/home", "depth": 0, "expandable": true, "expanded": true, "cells": ["home"]},
                {"id": "/home/a", "depth": 1, "expandable": false, "expanded": false, "cells": ["a"]},
                {"id": "/home/b", "depth": 1, "expandable": false, "expanded": false, "cells": ["b"]}
             ]},
            {"type": "choice", "id": "rescan", "label": "Rescan", "enabled": true},
            {"type": "choice", "id": "off", "label": "Delete", "enabled": false}
        ]}
    })
    .to_string()
}

fn call(engine: &mut Engine, request: Value) -> Value {
    engine.call(&request.to_string())
}

#[test]
fn a_document_is_shown_with_its_focus() {
    let mut engine = Engine::new();
    let answer = engine.show(&document(1, Some("/home/a")));
    assert_eq!(answer["ok"], json!(true), "{answer}");
    assert_eq!(answer["focus"]["map"], json!("/home/a"));
    assert_eq!(answer["focus"]["tree"], json!("/home"));
}

#[test]
fn an_invalid_document_is_refused_and_the_previous_one_dropped() {
    let mut engine = Engine::new();
    engine.show(&document(1, None));
    let answer = engine.show(&document(1, Some("/nowhere")));
    assert_eq!(answer["ok"], json!(false));
    assert_eq!(answer["error"]["code"], json!("collection.selection"));
    assert_eq!(answer["error"]["widget"], json!("map"));
    // Nothing is shown any more.
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "map", "key": "right"}),
    );
    assert_eq!(answer["error"]["code"], json!("no-document"));
    // Text never comes back in an error.
    let answer = engine.show(r#"{"version": "manyui-document/1", "title": "secret"#);
    assert_eq!(answer["error"]["code"], json!("json.syntax"));
    assert!(!answer.to_string().contains("secret"));
}

#[test]
fn keys_and_pointers_give_checked_events() {
    let mut engine = Engine::new();
    engine.show(&document(1, Some("/home/a")));
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "map", "key": "right"}),
    );
    assert_eq!(
        answer["event"],
        json!({"type": "item", "version": "manyui-intent/1", "screen_id": "usage", "revision": 1,
               "widget": "map", "action": {"type": "select", "item": "/home/b"}})
    );
    assert_eq!(answer["focus"]["map"], json!("/home/b"));
    // Not drawn yet: Enter does nothing; once drawn, it activates.
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "map", "key": "activate"}),
    );
    assert_eq!(answer["event"], Value::Null);
    call(&mut engine, json!({"op": "shown"}));
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "map", "key": "activate"}),
    );
    assert_eq!(
        answer["event"]["action"],
        json!({"type": "activate", "item": "/home/b"})
    );
    // A click names a tile; one not held is refused by the check.
    let answer = call(
        &mut engine,
        json!({"op": "point", "widget": "map", "item": "/home/a"}),
    );
    assert_eq!(
        answer["event"]["action"],
        json!({"type": "select", "item": "/home/a"})
    );
    let answer = call(
        &mut engine,
        json!({"op": "point", "widget": "map", "item": "/gone"}),
    );
    assert_eq!(answer["event"], Value::Null);
    // Tree keys, page size from the page.
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "tree", "key": "end", "page": 10}),
    );
    assert_eq!(
        answer["event"]["action"],
        json!({"type": "select", "item": "/home/b"})
    );
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "map", "key": "back"}),
    );
    assert_eq!(answer["event"]["action"], json!({"type": "back"}));
}

#[test]
fn choices_are_checked() {
    let mut engine = Engine::new();
    engine.show(&document(1, None));
    let answer = call(&mut engine, json!({"op": "choose", "choice": "rescan"}));
    assert_eq!(
        answer["event"],
        json!({"type": "choice", "version": "manyui-intent/1", "screen_id": "usage", "choice": "rescan"})
    );
    for choice in ["off", "missing"] {
        let answer = call(&mut engine, json!({"op": "choose", "choice": choice}));
        assert_eq!(answer["error"]["code"], json!("no-choice"));
    }
}

#[test]
fn revisions_keep_focus_and_never_go_backwards() {
    let mut engine = Engine::new();
    engine.show(&document(1, Some("/home/a")));
    call(
        &mut engine,
        json!({"op": "key", "widget": "tree", "key": "down"}),
    );
    call(&mut engine, json!({"op": "shown"}));
    // The host follows the select: same items, next revision.
    let answer = engine.show(&document(2, Some("/home/a")));
    assert_eq!(answer["focus"]["tree"], json!("/home/a"));
    // Activation waits for the new revision to be drawn.
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "tree", "key": "activate"}),
    );
    assert_eq!(answer["event"], Value::Null);
    let answer = engine.show(&document(1, None));
    assert_eq!(answer["error"]["code"], json!("revision-backwards"));
}

#[test]
fn malformed_requests_are_refused() {
    let mut engine = Engine::new();
    engine.show(&document(1, None));
    for request in [
        json!({"op": "delete"}),
        json!({"op": "key", "widget": "map", "key": "right", "extra": 1}),
    ] {
        assert_eq!(
            call(&mut engine, request)["error"]["code"],
            json!("request")
        );
    }
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "map", "key": "sort_next"}),
    );
    assert_eq!(answer["error"]["code"], json!("unknown-key"));
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "nope", "key": "up"}),
    );
    assert_eq!(answer["error"]["code"], json!("unknown-widget"));
    assert_eq!(
        call(&mut engine, json!({"op": "clear"}))["focus"],
        json!({})
    );
}

/// A console view holding every widget added since the first component
/// (MUI-046 to MUI-048, MUI-055, MUI-056): column 1 of `events` holds
/// untrusted text.
fn console(revision: u64) -> Value {
    json!({
        "version": "manyui-document/1", "screen_id": "node", "title": "Node n1",
        "revision": revision,
        "root": {"type": "group", "id": "g", "label": "", "children": [
            {"type": "link", "id": "back", "label": "Nodes", "target": {"route": "nodes"}},
            {"type": "link", "id": "docs", "label": "Manual",
             "target": {"external": "https://docs.example/nodes"}},
            {"type": "status", "id": "phase", "label": "Phase", "value": "Draining",
             "tone": "caution"},
            {"type": "filter", "id": "kind", "applies_to": "events", "label": "Kind",
             "options": [{"id": "all", "label": "All"}, {"id": "drain", "label": "Drain"}],
             "selected": "all"},
            {"type": "table", "id": "events",
             "columns": [{"header": "Time", "align": "start"},
                         {"header": "Message", "align": "start"}],
             "rows": [
                {"id": "e1", "cells": ["12:00", "a\u{202E}b"]},
                {"id": "e2", "cells": ["12:01", "tab\there <x>"]}
             ]},
            {"type": "pager", "id": "pages", "applies_to": "events", "label": "Events 1 to 2",
             "previous": false, "next": true},
            {"type": "untrusted", "id": "log", "label": "Run log",
             "lines": ["\u{1B}]0;owned\u{7}", "<ESC>"]},
            {"type": "secret_entry", "id": "pass", "label": "Passphrase", "repeat": "first",
             "length": 3, "cursor": true},
            {"type": "drawing", "id": "pad", "name": "Test area", "text": "1 stroke",
             "strokes": [{"points": [[0.1, 0.2, 0.5], [0.3, 0.4, 0.6]]}]},
            {"type": "instrument", "id": "pressure", "kind": "gauge", "name": "Inlet pressure",
             "text": "4.2 bar, normal", "ranges": [{"from": 0, "to": 8, "role": "normal"}],
             "traits": {"value": 4.2, "unit": "bar", "max": 10}}
        ]},
        "footer": [
            {"type": "text_entry", "id": "host", "label": "Host name", "value": "node-1",
             "caret": 4, "max_length": 63, "enabled": true, "error": "Letters only"}
        ],
        "untrusted_columns": [{"widget": "events", "column": 1}]
    })
}

#[test]
fn every_new_widget_is_shown_with_its_untrusted_text_escaped() {
    let mut engine = Engine::new();
    let answer = engine.show(&console(1).to_string());
    assert_eq!(answer["ok"], json!(true), "{answer}");
    assert_eq!(answer["focus"], json!({"events": "e1"}));
    // Escaped by manyui-core, for the page to draw as they are.
    assert_eq!(
        answer["untrusted"],
        json!({
            "log": {"lines": ["<ESC>]0;owned<U+0007>", "<<ESC>"]},
            "events": {"columns": {"1": ["a<U+202E>b", "tab<TAB>here <<x>"]}}
        })
    );
    // A document without untrusted text answers as before.
    let answer = engine.show(&document(1, None));
    assert_eq!(answer.as_object().map(|answer| answer.len()), Some(2));
    assert!(answer.get("untrusted").is_none());
}

#[test]
fn a_text_entry_is_drawn_and_takes_nothing_yet() {
    let mut engine = Engine::new();
    assert_eq!(engine.show(&console(1).to_string())["ok"], json!(true));
    // No request edits it, and it is not a collection.
    for request in [
        json!({"op": "key", "widget": "host", "key": "left"}),
        json!({"op": "point", "widget": "host", "item": "x"}),
    ] {
        assert_eq!(
            call(&mut engine, request)["error"]["code"],
            json!("unknown-widget")
        );
    }
    let answer = call(
        &mut engine,
        json!({"op": "edit", "widget": "host", "edit": "backspace"}),
    );
    assert_eq!(answer["error"]["code"], json!("request"));
    // Widgets that take no intent.
    for id in ["pass", "pad", "pressure", "log", "phase"] {
        let answer = call(&mut engine, json!({"op": "follow", "widget": id}));
        assert_eq!(answer["error"]["code"], json!("unknown-widget"), "{id}");
    }
    // The document is still shown.
    let answer = call(&mut engine, json!({"op": "shown"}));
    assert_eq!(answer["ok"], json!(true));
    assert_eq!(answer["event"], Value::Null);
}

#[test]
fn links_filters_and_pagers_give_checked_intents() {
    let mut engine = Engine::new();
    engine.show(&console(3).to_string());
    let item = |action: Value, widget: &str| {
        json!({"type": "item", "version": "manyui-intent/1", "screen_id": "node",
               "revision": 3, "widget": widget, "action": action})
    };
    let answer = call(&mut engine, json!({"op": "follow", "widget": "back"}));
    assert_eq!(answer["event"], item(json!({"type": "follow"}), "back"));
    let answer = call(
        &mut engine,
        json!({"op": "filter", "widget": "kind", "option": "drain"}),
    );
    assert_eq!(
        answer["event"],
        item(json!({"type": "filter", "option": "drain"}), "kind")
    );
    let answer = call(
        &mut engine,
        json!({"op": "page", "widget": "pages", "step": "next"}),
    );
    assert_eq!(
        answer["event"],
        item(json!({"type": "page", "step": "next"}), "pages")
    );
    // An external link is opened by the page, if at all: no intent. A
    // missing option or move is refused.
    for request in [
        json!({"op": "follow", "widget": "docs"}),
        json!({"op": "filter", "widget": "kind", "option": "other"}),
        json!({"op": "page", "widget": "pages", "step": "previous"}),
        json!({"op": "follow", "widget": "kind"}),
    ] {
        assert_eq!(
            call(&mut engine, request.clone())["error"]["code"],
            json!("no-action"),
            "{request}"
        );
    }
    let answer = call(&mut engine, json!({"op": "follow", "widget": "nope"}));
    assert_eq!(answer["error"]["code"], json!("unknown-widget"));
    let answer = call(
        &mut engine,
        json!({"op": "page", "widget": "pages", "step": "last"}),
    );
    assert_eq!(answer["error"]["code"], json!("request"));
}

#[test]
fn invalid_new_widgets_are_refused_with_their_code() {
    let cases: [(&str, Value, &str); 12] = [
        (
            "/root/children/1/target",
            json!({"external": "https://good.example@evil.example/"}),
            "link",
        ),
        ("/root/children/2/tone", json!("loud"), "json.shape"),
        (
            "/root/children/3/selected",
            json!("none"),
            "control.selection",
        ),
        (
            "/root/children/5/applies_to",
            json!("nothing"),
            "control.applies-to",
        ),
        ("/root/children/7/length", json!(-1), "json.shape"),
        (
            "/root/children/8/strokes",
            json!([{"points": [[1.5, 0, 0]]}]),
            "drawing.point",
        ),
        (
            "/root/children/9/kind",
            json!("sparkline"),
            "instrument.kind",
        ),
        (
            "/root/children/9/traits",
            json!({"mode": "control"}),
            "instrument.mode",
        ),
        ("/footer/0/caret", json!(7), "entry.caret"),
        ("/footer/0/max_length", json!(0), "entry.max-length"),
        ("/footer/0/label", json!(""), "entry.label"),
        (
            "/untrusted_columns",
            json!([{"widget": "events", "column": 2}]),
            "untrusted-column",
        ),
    ];
    for (path, value, code) in cases {
        let mut document = console(1);
        *document.pointer_mut(path).expect("a member") = value;
        let answer = Engine::new().show(&document.to_string());
        assert_eq!(answer["ok"], json!(false), "{path}");
        assert_eq!(answer["error"]["code"], json!(code), "{path}");
    }
    // The trait concerned is named; it is public, as IDs are.
    let mut document = console(1);
    document["root"]["children"][9]["traits"] = json!({"needle": 1});
    let answer = Engine::new().show(&document.to_string());
    assert_eq!(
        answer["error"],
        json!({"code": "instrument.trait", "widget": "pressure", "trait": "needle"})
    );
    // Untrusted text and links are never in the footer.
    for (widget, code) in [
        (
            json!({"type": "untrusted", "id": "u", "label": "Note", "lines": ["Enter"]}),
            "untrusted-in-footer",
        ),
        (
            json!({"type": "link", "id": "l", "label": "L", "target": {"route": "x"}}),
            "control-in-footer",
        ),
    ] {
        let mut document = console(1);
        document["footer"] = json!([widget]);
        let answer = Engine::new().show(&document.to_string());
        assert_eq!(answer["error"]["code"], json!(code));
    }
}

/// A one-tree document whose cell is `cell`, as an adopter's tags panel.
fn tags(cell: &str) -> String {
    json!({
        "version": "manyui-document/1", "screen_id": "tags", "title": "Tags",
        "root": {"type": "group", "id": "g", "label": "", "children": [
            {"type": "tree", "id": "tree",
             "columns": [{"header": "Tag", "align": "start"}, {"header": "Notes", "align": "end"}],
             "rows": [{"id": "t", "depth": 0, "expandable": false, "expanded": false,
                       "cells": [cell, "3"]}]}
        ]}
    })
    .to_string()
}

#[test]
fn a_document_without_controls_answers_as_before() {
    let mut engine = Engine::new();
    assert_eq!(
        engine.show(&tags("reading")),
        json!({"ok": true, "focus": {"tree": "t"}})
    );
    // Right-to-left text and bidirectional formatting characters are drawn
    // as given, each text in its own isolate: nothing more to answer.
    for cell in [
        "a\u{202E}b",
        "a\u{200F}b",
        "\u{627}\u{644}\u{642}\u{631}\u{635}",
        "\u{5E9}\u{5DC}\u{5D5}\u{5DD} 12",
        "x\u{2067}y",
    ] {
        assert_eq!(
            engine.show(&tags(cell)),
            json!({"ok": true, "focus": {"tree": "t"}}),
            "{cell:?}"
        );
    }
    // A document setting its direction and language is drawn from itself.
    let mut value: Value = serde_json::from_str(&tags("\u{5D0}")).unwrap();
    value["dir"] = json!("rtl");
    value["lang"] = json!("he");
    let answer = engine.show(&value.to_string());
    assert_eq!(answer, json!({"ok": true, "focus": {"tree": "t"}}));
}

#[test]
fn controls_are_drawn_as_core_escapes_them() {
    let mut engine = Engine::new();
    let answer = engine.show(&tags("bell\u{7}"));
    assert_eq!(answer["ok"], json!(true), "{answer}");
    let display = &answer["display"];
    assert_eq!(
        display["root"]["children"][0]["rows"][0],
        json!({"id": "t", "depth": 0, "expandable": false, "expanded": false,
               "cells": ["bell<U+0007>", "3"]})
    );
    // Exactly manyui-core's escape, and the rest of the document as given.
    let mut expected: Value = serde_json::from_str(&tags("bell\u{7}")).unwrap();
    expected["root"]["children"][0]["rows"][0]["cells"][0] =
        json!(manyui_core::escape_controls("bell\u{7}"));
    assert_eq!(display, &expected);
    // The document shown is the one given: events name its IDs.
    let answer = call(
        &mut engine,
        json!({"op": "key", "widget": "tree", "key": "activate"}),
    );
    assert_eq!(answer["ok"], json!(true), "{answer}");
}

/// A document holding `text` in every public text of every widget kind,
/// but the text entry value, which holds `value`: a value refuses line
/// breaks.
fn everywhere(text: &str, value: &str) -> Value {
    json!({
        "version": "manyui-document/1", "screen_id": "all", "title": text,
        "root": {"type": "group", "id": "g", "label": text, "children": [
            {"type": "text", "id": "text", "text": text},
            {"type": "muted", "id": "muted", "text": text},
            {"type": "warning", "id": "warning", "text": text},
            {"type": "field", "id": "field", "label": text, "value": {"known": text}},
            {"type": "check", "id": "check", "label": text, "state": "passed"},
            {"type": "step", "id": "step", "label": text, "state": "done"},
            {"type": "elapsed", "id": "elapsed", "label": text, "seconds": 3, "running": false,
             "frame": 0},
            {"type": "progress", "id": "progress", "label": text, "done": 1, "total": 2,
             "unit": text},
            {"type": "choice", "id": "choice", "label": text, "enabled": true},
            {"type": "tree", "id": "tree", "ancestors": [text],
             "window": {"offset": 1, "total": 2},
             "columns": [{"header": text, "align": "start"}],
             "rows": [{"id": "tr", "depth": 1, "expandable": false, "expanded": false,
                       "cells": [text]}]},
            {"type": "table", "id": "table",
             "columns": [{"header": text, "align": "start"}],
             "rows": [{"id": "tb", "cells": [text]}]},
            {"type": "tiles", "id": "map", "equivalent": "table", "fallback": text,
             "tiles": [{"id": "tl", "x": 0, "y": 0, "w": 10000, "h": 10000, "tone": "neutral",
                        "depth": 0, "frame": false, "label": text, "detail": text}]},
            {"type": "link", "id": "link", "label": text, "target": {"route": "nodes"}},
            {"type": "status", "id": "status", "label": text, "value": text, "tone": "caution"},
            {"type": "filter", "id": "filter", "applies_to": "table", "label": text,
             "options": [{"id": "o", "label": text}]},
            {"type": "pager", "id": "pager", "applies_to": "table", "label": text,
             "previous": false, "next": true},
            {"type": "secret_entry", "id": "secret", "label": text, "length": 1, "cursor": false},
            {"type": "drawing", "id": "pad", "name": text, "text": text, "strokes": []},
            {"type": "instrument", "id": "gauge", "kind": "gauge", "name": text, "text": text,
             "display": text, "ranges": [{"from": 0, "to": 8, "role": "normal"}],
             "traits": {"value": 4.2, "unit": "bar", "max": 10}}
        ]},
        "footer": [
            {"type": "text_entry", "id": "entry", "label": text, "value": value, "caret": 0,
             "max_length": 63, "enabled": true, "error": text}
        ]
    })
}

/// Every string of `value`, keys included.
fn strings(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::String(text) => out.push(text.clone()),
        Value::Array(items) => items.iter().for_each(|item| strings(item, out)),
        Value::Object(members) => {
            for (key, member) in members {
                out.push(key.clone());
                strings(member, out);
            }
        }
        _ => {}
    }
}

#[test]
fn every_public_text_of_every_widget_is_drawn_escaped() {
    let given = everywhere(
        "a\u{1B}[2J\u{7}\u{85}\u{2028}b\u{202E}c",
        "a\u{1B}[2J\u{7}b\u{202E}c",
    );
    let answer = Engine::new().show(&given.to_string());
    assert_eq!(answer["ok"], json!(true), "{answer}");
    let display = &answer["display"];
    let mut drawn = Vec::new();
    strings(display, &mut drawn);
    for text in &drawn {
        assert!(
            !text.chars().any(manyui_core::is_escaped_control),
            "{text:?} in {display}"
        );
    }
    // Every text is the same escape; the override stays, for the isolate.
    let escaped = "a<ESC>[2J<U+0007><U+0085><U+2028>b\u{202E}c";
    assert_eq!(display["title"], json!(escaped));
    assert_eq!(
        display["root"]["children"][9]["rows"][0]["cells"][0],
        json!(escaped)
    );
    assert_eq!(
        display["root"]["children"][11]["tiles"][0]["detail"],
        json!(escaped)
    );
    assert_eq!(display["footer"][0]["error"], json!(escaped));
    let value = "a<ESC>[2J<U+0007>b\u{202E}c";
    assert_eq!(display["footer"][0]["value"], json!(value));
    // As many texts as given, and nothing else changed.
    let mut before = Vec::new();
    strings(&given, &mut before);
    assert_eq!(before.len(), drawn.len());
    assert_eq!(display, &everywhere(escaped, value));
    // The same document without controls answers without a copy.
    let plain = "a\u{202E}b \u{5D0}";
    let answer = Engine::new().show(&everywhere(plain, plain).to_string());
    assert_eq!(answer["ok"], json!(true), "{answer}");
    assert!(answer.get("display").is_none(), "{answer}");
}

#[test]
fn a_caret_keeps_its_place_in_an_escaped_value() {
    let mut document = console(1);
    document["footer"][0]["value"] = json!("a\u{7}b\u{1B}c");
    document["footer"][0]["caret"] = json!(2);
    let answer = Engine::new().show(&document.to_string());
    assert_eq!(answer["ok"], json!(true), "{answer}");
    let entry = &answer["display"]["footer"][0];
    assert_eq!(entry["value"], json!("a<U+0007>b<ESC>c"));
    // After the bell: "a<U+0007>" is nine characters.
    assert_eq!(entry["caret"], json!(9));
    document["footer"][0]["caret"] = json!(5);
    let answer = Engine::new().show(&document.to_string());
    assert_eq!(answer["display"]["footer"][0]["caret"], json!(16));
}

#[test]
fn literal_text_shows_its_bidirectional_characters_and_controls() {
    let mut value: Value = serde_json::from_str(&tags("txt\u{202E}exe.doc")).unwrap();
    value["root"]["children"][0]["columns"][1]["header"] = json!("Disk \u{2067}x");
    value["literal_columns"] = json!([{"widget": "tree", "column": 0}]);
    let answer = Engine::new().show(&value.to_string());
    assert_eq!(answer["ok"], json!(true), "{answer}");
    let tree = &answer["display"]["root"]["children"][0];
    assert_eq!(tree["rows"][0]["cells"], json!(["txt<U+202E>exe.doc", "3"]));
    // Not literal: drawn as given, in its isolate.
    assert_eq!(tree["columns"][1]["header"], json!("Disk \u{2067}x"));
    // A whole widget: its headers and every cell, with `<` doubled as
    // untrusted text writes it.
    value.as_object_mut().unwrap().remove("literal_columns");
    value["literal"] = json!(["tree"]);
    value["root"]["children"][0]["rows"][0]["cells"][1] = json!("<3\u{200B}");
    let answer = Engine::new().show(&value.to_string());
    let tree = &answer["display"]["root"]["children"][0];
    assert_eq!(tree["columns"][1]["header"], json!("Disk <U+2067>x"));
    assert_eq!(
        tree["rows"][0]["cells"],
        json!(["txt<U+202E>exe.doc", "<<3<U+200B>"])
    );
    // Literal text with nothing to show gives no copy.
    let mut plain: Value = serde_json::from_str(&tags("sda")).unwrap();
    plain["literal"] = json!(["tree"]);
    let answer = Engine::new().show(&plain.to_string());
    assert!(answer.get("display").is_none(), "{answer}");
    // A mark naming nothing is refused by its code.
    plain["literal"] = json!(["nothing"]);
    let answer = Engine::new().show(&plain.to_string());
    assert_eq!(
        answer["error"],
        json!({"code": "literal", "widget": "nothing"})
    );
}

#[test]
fn untrusted_text_keeps_its_escape() {
    // UT-12: untrusted lines and columns are escaped as before, and left
    // out of the display copy, which the page does not draw them from.
    let answer = Engine::new().show(&console(1).to_string());
    assert_eq!(
        answer["untrusted"]["events"],
        json!({"columns": {"1": ["a<U+202E>b", "tab<TAB>here <<x>"]}})
    );
    assert!(answer.get("display").is_none(), "{answer}");
}
