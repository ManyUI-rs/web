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
        ("/footer/0/value", json!("a\nb"), "entry.value"),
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
fn public_text_with_a_control_or_bidi_control_is_refused() {
    let mut engine = Engine::new();
    assert_eq!(engine.show(&tags("reading"))["ok"], json!(true));
    for cell in ["a\u{202E}b", "a\u{200F}b", "bell\u{7}"] {
        let answer = engine.show(&tags(cell));
        assert_eq!(
            answer,
            json!({"ok": false, "error": {"code": "text.control", "widget": "tree"}}),
            "{cell:?}"
        );
        // Nothing stays drawn: a request finds no document.
        let answer = call(&mut engine, json!({"op": "shown"}));
        assert_eq!(answer["ok"], json!(false), "{answer}");
    }
    // The same characters in untrusted lines and columns are escaped instead
    // (the console document above holds both).
    assert_eq!(engine.show(&console(1).to_string())["ok"], json!(true));
}
