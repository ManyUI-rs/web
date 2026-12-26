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
fn a_text_entry_takes_edits_and_nothing_else() {
    let mut engine = Engine::new();
    assert_eq!(engine.show(&console(1).to_string())["ok"], json!(true));
    // It is not a collection: no key or point request names it.
    for request in [
        json!({"op": "key", "widget": "host", "key": "left"}),
        json!({"op": "point", "widget": "host", "item": "x"}),
    ] {
        assert_eq!(
            call(&mut engine, request)["error"]["code"],
            json!("unknown-widget")
        );
    }
    // Widgets that take no intent.
    for id in ["pass", "pad", "pressure", "log", "phase"] {
        let answer = call(&mut engine, json!({"op": "follow", "widget": id}));
        assert_eq!(answer["error"]["code"], json!("unknown-widget"), "{id}");
    }
    // A secret entry takes no edit through this request (MUI-047).
    let answer = call(
        &mut engine,
        json!({"op": "edit", "widget": "pass", "edit": {"insert": "a"}}),
    );
    assert_eq!(answer["error"]["code"], json!("unknown-widget"));
    // An edit is one of `manyui-intent/1`.
    let answer = call(
        &mut engine,
        json!({"op": "edit", "widget": "host", "edit": "paste"}),
    );
    assert_eq!(answer["error"]["code"], json!("request"));
    let answer = call(
        &mut engine,
        json!({"op": "edit", "widget": "host", "edit": "backspace"}),
    );
    assert_eq!(
        answer["event"],
        json!({"type": "entry", "version": "manyui-intent/1", "screen_id": "node",
               "revision": 1, "widget": "host", "edit": "backspace"})
    );
}

/// A form at `revision`: the text entry `host` holding `value`, its caret at
/// the end, a disabled entry, a disabled choice and then OK; Enter answers
/// it (MUI-052).
fn form(revision: Option<u64>, value: &str) -> String {
    let mut document = json!({
        "version": "manyui-document/1", "screen_id": "form", "title": "Host", "ok": true,
        "root": {"type": "group", "id": "g", "label": "", "children": [
            {"type": "text_entry", "id": "host", "label": "Host name", "value": value,
             "caret": value.chars().count(), "max_length": 63, "enabled": true},
            {"type": "text_entry", "id": "locked", "label": "Domain", "value": "lan",
             "caret": 0, "max_length": 63, "enabled": false},
            {"type": "choice", "id": "cancel", "label": "Cancel", "enabled": false},
            {"type": "choice", "id": "ok", "label": "OK", "enabled": true}
        ]}
    });
    if let Some(revision) = revision {
        document["revision"] = json!(revision);
    }
    document.to_string()
}

/// The entry event the host gets for an edit of `widget` of the form.
fn edited(revision: Option<u64>, widget: &str, edit: Value) -> Value {
    let mut event = json!({"type": "entry", "version": "manyui-intent/1", "screen_id": "form",
                           "widget": widget, "edit": edit});
    if let Some(revision) = revision {
        event["revision"] = json!(revision);
    }
    event
}

fn ok() -> Value {
    json!({"type": "choice", "version": "manyui-intent/1", "screen_id": "form", "choice": "ok"})
}

fn edit(engine: &mut Engine, edit: Value) -> Value {
    call(
        engine,
        json!({"op": "edit", "widget": "host", "edit": edit}),
    )
}

/// The event given with the answer to `shown`: a released request's.
fn released(engine: &mut Engine) -> Value {
    call(engine, json!({"op": "shown"}))["event"].clone()
}

#[test]
fn edits_give_entry_intents_as_the_tui_does() {
    let mut engine = Engine::new();
    assert_eq!(engine.show(&form(Some(1), "ab"))["ok"], json!(true));
    for change in [
        json!({"insert": "c"}),
        // Right-to-left text and bidirectional marks are typed (MUI-057).
        json!({"insert": "\u{5D0}\u{200F}"}),
        json!("backspace"),
        json!("delete"),
        json!({"caret": "left"}),
        json!({"caret": "right"}),
        json!({"caret": "home"}),
        json!({"caret": "end"}),
        json!({"caret": {"to": 1}}),
    ] {
        let answer = edit(&mut engine, change.clone());
        assert_eq!(answer["ok"], json!(true), "{answer}");
        assert_eq!(answer["event"], edited(Some(1), "host", change));
    }
}

#[test]
fn refused_edits_give_no_event_and_are_not_in_flight() {
    let mut engine = Engine::new();
    engine.show(&form(Some(1), "ab"));
    for (change, code) in [
        // A control, a line break or nothing: the page removes them first.
        (json!({"insert": "a\u{7}b"}), "invalid-text"),
        (json!({"insert": "a\nb"}), "invalid-text"),
        (json!({"insert": ""}), "invalid-text"),
        (json!({"insert": "x".repeat(1025)}), "invalid-text"),
        (json!({"caret": {"to": 9}}), "invalid-caret"),
    ] {
        let answer = edit(&mut engine, change);
        assert_eq!(answer["error"]["code"], json!(code), "{answer}");
    }
    // A disabled entry, a choice and an unknown widget take no edit.
    for (widget, code) in [
        ("locked", "disabled"),
        ("ok", "unknown-widget"),
        ("nope", "unknown-widget"),
    ] {
        let answer = call(
            &mut engine,
            json!({"op": "edit", "widget": widget, "edit": {"insert": "a"}}),
        );
        assert_eq!(answer["error"]["code"], json!(code), "{widget}");
    }
    let answer = call(&mut engine, json!({"op": "enter", "widget": "locked"}));
    assert_eq!(answer["error"]["code"], json!("disabled"));
    // Nothing was sent, so nothing is waited for: Enter goes at once.
    let answer = call(&mut engine, json!({"op": "enter", "widget": "host"}));
    assert_eq!(answer["event"], ok());
}

#[test]
fn a_caret_to_a_position_is_bound_to_the_revision_drawn() {
    let mut engine = Engine::new();
    engine.show(&form(Some(1), "ab"));
    engine.show(&form(Some(2), "abc"));
    let to = |revision: u64| {
        let edit = json!({"caret": {"to": 1}});
        json!({"op": "edit", "widget": "host", "edit": edit, "revision": revision})
    };
    // Made on the frame of revision 1, once revision 2 is shown: refused.
    let answer = call(&mut engine, to(1));
    assert_eq!(answer["error"]["code"], json!("stale-revision"));
    let answer = call(&mut engine, to(2));
    assert_eq!(
        answer["event"],
        edited(Some(2), "host", json!({"caret": {"to": 1}}))
    );
    // A relative edit made on revision 1 composes on the host's echo: it
    // is accepted, on the revision it was made on.
    let answer = call(
        &mut engine,
        json!({"op": "edit", "widget": "host", "edit": "backspace", "revision": 1}),
    );
    assert_eq!(answer["event"], edited(Some(1), "host", json!("backspace")));
    // Without a revision, the document shown.
    let answer = edit(&mut engine, json!({"caret": {"to": 3}}));
    assert_eq!(
        answer["event"],
        edited(Some(2), "host", json!({"caret": {"to": 3}}))
    );
}

#[test]
fn a_press_in_the_text_drawn_moves_the_caret_in_the_value() {
    let mut engine = Engine::new();
    // Drawn "a<U+0007>b": positions 0, 1, 9 and 10 of the text drawn are
    // the boundaries 0, 1, 2 and 3 of the value (TA-57).
    let answer = engine.show(&form(Some(1), "a\u{7}b"));
    assert_eq!(
        answer["display"]["root"]["children"][0]["value"],
        json!("a<U+0007>b")
    );
    for (at, to) in [(0, 0), (1, 1), (5, 1), (6, 2), (9, 2), (10, 3), (99, 3)] {
        let answer = call(
            &mut engine,
            json!({"op": "press", "widget": "host", "at": at, "revision": 1}),
        );
        assert_eq!(
            answer["event"],
            edited(Some(1), "host", json!({"caret": {"to": to}})),
            "{at}"
        );
    }
    // Never inside a grapheme cluster: "e" and its combining accent are one.
    engine.show(&form(Some(2), "e\u{301}x"));
    for (at, to) in [(1, 0), (2, 2), (3, 3)] {
        let answer = call(
            &mut engine,
            json!({"op": "press", "widget": "host", "at": at}),
        );
        assert_eq!(
            answer["event"],
            edited(Some(2), "host", json!({"caret": {"to": to}})),
            "{at}"
        );
    }
    // Bound to the revision drawn, refused on a disabled entry.
    let answer = call(
        &mut engine,
        json!({"op": "press", "widget": "host", "at": 0, "revision": 1}),
    );
    assert_eq!(answer["error"]["code"], json!("stale-revision"));
    let answer = call(
        &mut engine,
        json!({"op": "press", "widget": "locked", "at": 0}),
    );
    assert_eq!(answer["error"]["code"], json!("disabled"));
    let answer = call(&mut engine, json!({"op": "press", "widget": "ok", "at": 0}));
    assert_eq!(answer["error"]["code"], json!("unknown-widget"));
}

#[test]
fn a_paste_is_one_insert_without_line_breaks_or_controls() {
    let mut engine = Engine::new();
    engine.show(&form(Some(1), ""));
    let paste = |text: &str| json!({"op": "paste", "widget": "host", "text": text});
    let answer = call(&mut engine, paste("a\r\nb\nc\td\u{2028}e\u{1B}"));
    assert_eq!(
        answer["event"],
        edited(Some(1), "host", json!({"insert": "a b cd e"}))
    );
    // Nothing left, or too long: refused whole, never cut.
    for text in ["\u{7}\u{1B}".to_owned(), "x".repeat(1025)] {
        let answer = call(&mut engine, paste(&text));
        assert_eq!(answer["error"]["code"], json!("invalid-text"));
    }
}

#[test]
fn intents_are_held_while_an_edit_is_in_flight() {
    let mut engine = Engine::new();
    let first = form(Some(1), "ab");
    engine.show(&first);
    // Nothing in flight: Enter is the screen's Enter at once, the first
    // enabled choice.
    let enter = json!({"op": "enter", "widget": "host"});
    assert_eq!(call(&mut engine, enter.clone())["event"], ok());
    let answer = edit(&mut engine, json!({"insert": "c"}));
    assert!(answer["event"].is_object(), "{answer}");
    // Held, and only the latest held request is kept.
    for request in [json!({"op": "choose", "choice": "ok"}), enter.clone()] {
        let answer = call(&mut engine, request);
        assert_eq!(answer["held"], json!(true), "{answer}");
        assert_eq!(answer["event"], Value::Null);
    }
    // Edits are never held, and one typed while a request is held drops it.
    let answer = edit(&mut engine, json!({"insert": "d"}));
    assert!(answer["event"].is_object(), "{answer}");
    assert_eq!(call(&mut engine, enter.clone())["held"], json!(true));
    // Still in flight: drawing releases nothing.
    assert_eq!(released(&mut engine), Value::Null);
    // Two edits in flight: the answer to the first releases nothing.
    engine.show(&form(Some(2), "abc"));
    assert_eq!(released(&mut engine), Value::Null);
    // The answer to the last: once it is drawn, Enter goes on it, once.
    engine.show(&form(Some(3), "abcd"));
    assert_eq!(released(&mut engine), ok());
    assert_eq!(released(&mut engine), Value::Null);
    assert_eq!(call(&mut engine, enter)["event"], ok());
}

#[test]
fn a_held_request_is_dropped_by_the_next_one_or_another_screen() {
    let mut engine = Engine::new();
    let enter = json!({"op": "enter", "widget": "host"});
    engine.show(&form(Some(1), "ab"));
    edit(&mut engine, json!({"insert": "c"}));
    assert_eq!(call(&mut engine, enter.clone())["held"], json!(true));
    // The answer arrives, but a request comes before it is drawn.
    engine.show(&form(Some(2), "abc"));
    let answer = edit(&mut engine, json!({"caret": "left"}));
    assert!(answer["event"].is_object(), "{answer}");
    engine.show(&form(Some(3), "abc"));
    assert_eq!(released(&mut engine), Value::Null);
    // Another screen: the held request is dropped, nothing is in flight.
    edit(&mut engine, json!({"insert": "d"}));
    assert_eq!(call(&mut engine, enter.clone())["held"], json!(true));
    engine.show(&console(1).to_string());
    assert_eq!(released(&mut engine), Value::Null);
    let answer = call(&mut engine, json!({"op": "follow", "widget": "back"}));
    assert_eq!(answer["event"]["action"], json!({"type": "follow"}));
    // A refused document drops it too.
    engine.show(&form(Some(1), "ab"));
    edit(&mut engine, json!({"insert": "c"}));
    assert_eq!(call(&mut engine, enter)["held"], json!(true));
    assert_eq!(engine.show("{}")["ok"], json!(false));
    engine.show(&form(Some(2), "abc"));
    assert_eq!(released(&mut engine), Value::Null);
}

#[test]
fn enter_answers_only_a_screen_marked_ok() {
    // A form whose first enabled choice is Power off, with no OK: Enter in
    // its field never acts (ClusterConsole's review).
    let mut engine = Engine::new();
    let mut document: Value = serde_json::from_str(&form(Some(1), "n1")).unwrap();
    document.as_object_mut().unwrap().remove("ok");
    document["root"]["children"][2] =
        json!({"type": "choice", "id": "off", "label": "Power off", "enabled": true});
    engine.show(&document.to_string());
    let answer = call(&mut engine, json!({"op": "enter", "widget": "host"}));
    assert_eq!(answer["error"]["code"], json!("no-ok"));
    assert!(answer.get("event").is_none());
    // The choice itself is still made by a click.
    let answer = call(&mut engine, json!({"op": "choose", "choice": "off"}));
    assert_eq!(answer["event"]["choice"], json!("off"));
}

/// The right-to-left example of the playground's gallery, as its template
/// fills it: a question in Arabic marked OK and Back (MUI-052), whose two
/// options are no actions (MUI-051).
fn language(extra: Value) -> String {
    let mut document = json!({
        "version": "manyui-document/1", "screen_id": "language", "title": "الإعدادات",
        "dir": "rtl", "lang": "ar", "ok": true, "back": true,
        "root": {"type": "group", "id": "main", "label": "", "children": [
            {"type": "text", "id": "intro", "text": "اختر لغة الواجهة."},
            {"type": "choice", "id": "arabic", "label": "العربية", "enabled": true},
            {"type": "choice", "id": "english", "label": "English", "enabled": true}
        ]}
    });
    for (key, value) in extra.as_object().unwrap() {
        if value.is_null() {
            document.as_object_mut().unwrap().remove(key);
        } else {
            document[key] = value.clone();
        }
    }
    document.to_string()
}

#[test]
fn ok_does_what_enter_does_and_back_what_escape_does() {
    let mut engine = Engine::new();
    assert_eq!(engine.show(&language(json!({})))["ok"], json!(true));
    // OK chooses the first enabled choice, where Enter in a text entry
    // and the TUI's focus start.
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(
        answer["event"],
        json!({"type": "choice", "version": "manyui-intent/1", "screen_id": "language", "choice": "arabic"})
    );
    assert!(answer.get("outcome").is_none(), "{answer}");
    // Back is no event: an outcome the host handles as its Escape.
    let answer = call(&mut engine, json!({"op": "back"}));
    assert_eq!(answer["ok"], json!(true), "{answer}");
    assert_eq!(answer["event"], Value::Null);
    assert_eq!(answer["outcome"], json!("cancel"));
    // A new screen whose first choice is disabled: its target is the
    // first enabled one, taken at once, and marked.
    let mut skipped: Value = serde_json::from_str(&language(json!({}))).unwrap();
    skipped["screen_id"] = json!("language-2");
    skipped["root"]["children"][1]["enabled"] = json!(false);
    let answer = engine.show(&skipped.to_string());
    assert_eq!(answer["answers"], json!("english"), "{answer}");
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["event"]["choice"], json!("english"), "{answer}");
    // Every choice disabled: OK acts on nothing, and nothing is marked.
    skipped["root"]["children"][2]["enabled"] = json!(false);
    let answer = engine.show(&skipped.to_string());
    assert!(answer.get("answers").is_none(), "{answer}");
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["error"]["code"], json!("no-choice"));
}

#[test]
fn a_target_a_revision_moved_is_confirmed_before_ok_acts() {
    // KG-08d: the choice OK would answer becomes unavailable; the revision
    // moves the target by itself, which is not marked, and the next OK
    // only confirms where it went; the one after acts.
    let mut engine = Engine::new();
    let answer = engine.show(&language(json!({"revision": 1})));
    assert_eq!(answer["answers"], json!("arabic"), "{answer}");
    let mut moved: Value = serde_json::from_str(&language(json!({"revision": 2}))).unwrap();
    moved["root"]["children"][1]["enabled"] = json!(false);
    let answer = engine.show(&moved.to_string());
    assert!(answer.get("answers").is_none(), "{answer}");
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["event"], Value::Null, "{answer}");
    assert_eq!(answer["answers"], json!("english"));
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["event"]["choice"], json!("english"), "{answer}");
    // A target kept by ID is the person's: it is not moved, even when a
    // choice before it becomes enabled again.
    let answer = engine.show(&language(json!({"revision": 3})));
    assert_eq!(answer["answers"], json!("english"), "{answer}");
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["event"]["choice"], json!("english"), "{answer}");
}

/// A form marked OK whose text entry is followed by `choices`, of which
/// `actions` are actions (MUI-051): the case of CA-03.
fn form_with(choices: Value, actions: Value) -> String {
    let entry = json!({"type": "text_entry", "id": "host", "label": "Host name",
                       "value": "n1", "caret": 2, "max_length": 63, "enabled": true});
    let mut children = vec![entry];
    children.extend(choices.as_array().unwrap().iter().cloned());
    let mut document = json!({
        "version": "manyui-document/1", "screen_id": "form", "title": "Host", "ok": true,
        "root": {"type": "group", "id": "g", "label": "", "children": children}
    });
    if actions
        .as_array()
        .is_some_and(|actions| !actions.is_empty())
    {
        document["actions"] = actions;
    }
    document.to_string()
}

/// A choice of `form_with`, labelled with its ID.
fn option(id: &str, enabled: bool) -> Value {
    json!({"type": "choice", "id": id, "label": id, "enabled": enabled})
}

#[test]
fn enter_from_a_text_entry_never_takes_an_action() {
    let enter = json!({"op": "enter", "widget": "host"});
    // An option first, then an action: Enter takes the option, marked.
    let mut engine = Engine::new();
    let document = form_with(
        json!([option("plain", true), option("save", true)]),
        json!(["save"]),
    );
    let answer = engine.show(&document);
    assert_eq!(answer["answers"], json!("plain"), "{answer}");
    let answer = call(&mut engine, enter.clone());
    assert_eq!(answer["event"]["choice"], json!("plain"), "{answer}");
    // No enabled option, only an action: Enter does nothing, and nothing
    // is marked (CA-03), as manyui-raster's cursor on an action.
    let mut engine = Engine::new();
    let document = form_with(
        json!([option("plain", false), option("save", true)]),
        json!(["save"]),
    );
    let answer = engine.show(&document);
    assert!(answer.get("answers").is_none(), "{answer}");
    let answer = call(&mut engine, enter.clone());
    assert_eq!(answer["error"]["code"], json!("action"), "{answer}");
    assert!(answer.get("event").is_none());
    // The action itself is still made by a click.
    let answer = call(&mut engine, json!({"op": "choose", "choice": "save"}));
    assert_eq!(answer["event"]["choice"], json!("save"));
    // An action before the options: the target is the first enabled
    // choice, as manyui-raster's cursor starts, and Enter takes nothing.
    let mut engine = Engine::new();
    let document = form_with(
        json!([option("cancel", true), option("plain", true)]),
        json!(["cancel"]),
    );
    engine.show(&document);
    let answer = call(&mut engine, enter);
    assert_eq!(answer["error"]["code"], json!("action"), "{answer}");
}

#[test]
fn enter_from_a_text_entry_confirms_a_moved_target_first() {
    // KG-08d from a text entry, through a held Enter: the host's answer to
    // the edit moves the target; the released Enter only confirms it.
    let enter = json!({"op": "enter", "widget": "host"});
    let mut engine = Engine::new();
    let shown = form_with(
        json!([option("first", true), option("second", true)]),
        json!([]),
    );
    let mut document: Value = serde_json::from_str(&shown).unwrap();
    document["revision"] = json!(1);
    engine.show(&document.to_string());
    let answer = edit(&mut engine, json!({"insert": "x"}));
    assert!(answer["event"].is_object(), "{answer}");
    assert_eq!(call(&mut engine, enter.clone())["held"], json!(true));
    document["revision"] = json!(2);
    document["root"]["children"][0]["value"] = json!("n1x");
    document["root"]["children"][0]["caret"] = json!(3);
    document["root"]["children"][1]["enabled"] = json!(false);
    engine.show(&document.to_string());
    let answer = call(&mut engine, json!({"op": "shown"}));
    assert_eq!(answer["event"], Value::Null, "{answer}");
    assert_eq!(answer["answers"], json!("second"));
    let answer = call(&mut engine, enter);
    assert_eq!(answer["event"]["choice"], json!("second"), "{answer}");
}

#[test]
fn ok_on_a_screen_without_choices_confirms() {
    let mut engine = Engine::new();
    let notice = json!({
        "version": "manyui-document/1", "screen_id": "notice", "title": "Notice", "ok": true,
        "root": {"type": "group", "id": "g", "label": "", "children": [
            {"type": "text", "id": "t", "text": "Done."}
        ]}
    });
    assert_eq!(engine.show(&notice.to_string())["ok"], json!(true));
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["event"], Value::Null);
    assert_eq!(answer["outcome"], json!("confirm"));
    // Not marked Back: Back acts on nothing.
    let answer = call(&mut engine, json!({"op": "back"}));
    assert_eq!(answer["error"]["code"], json!("no-back"));
}

#[test]
fn ok_is_only_on_a_screen_marked_ok_without_actions() {
    let mut engine = Engine::new();
    engine.show(&language(json!({"ok": null, "back": null})));
    let refusals = [
        (json!({"op": "ok"}), "no-ok"),
        (json!({"op": "back"}), "no-back"),
    ];
    for (request, code) in refusals {
        let answer = call(&mut engine, request);
        assert_eq!(answer["error"]["code"], json!(code), "{answer}");
        assert!(answer.get("event").is_none());
    }
    // A screen with an action of its own draws no OK (MUI-051, MUI-052).
    engine.show(&language(json!({"actions": ["english"]})));
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["error"]["code"], json!("no-ok"));
    let answer = call(&mut engine, json!({"op": "back"}));
    assert_eq!(answer["outcome"], json!("cancel"));
}

#[test]
fn ok_and_back_are_held_while_an_edit_is_in_flight() {
    let mut engine = Engine::new();
    let mut document: Value = serde_json::from_str(&form(Some(1), "ab")).unwrap();
    document["back"] = json!(true);
    engine.show(&document.to_string());
    edit(&mut engine, json!({"insert": "c"}));
    let answer = call(&mut engine, json!({"op": "ok"}));
    assert_eq!(answer["held"], json!(true), "{answer}");
    // The host's answer, drawn: OK goes on it, once.
    document["revision"] = json!(2);
    document["root"]["children"][0]["value"] = json!("abc");
    document["root"]["children"][0]["caret"] = json!(3);
    engine.show(&document.to_string());
    assert_eq!(released(&mut engine), ok());
    // Back is held too, and released with its outcome.
    edit(&mut engine, json!({"insert": "d"}));
    let answer = call(&mut engine, json!({"op": "back"}));
    assert_eq!(answer["held"], json!(true), "{answer}");
    document["revision"] = json!(3);
    document["root"]["children"][0]["value"] = json!("abcd");
    document["root"]["children"][0]["caret"] = json!(4);
    engine.show(&document.to_string());
    let answer = call(&mut engine, json!({"op": "shown"}));
    assert_eq!(answer["event"], Value::Null);
    assert_eq!(answer["outcome"], json!("cancel"), "{answer}");
}

/// A recomposition of the form's drawn value: `from`..`to` replaced by
/// `text`, on revision 1.
fn recompose(engine: &mut Engine, from: u32, to: u32, text: &str) -> Value {
    call(
        engine,
        json!({"op": "recompose", "widget": "host", "from": from, "to": to,
               "text": text, "revision": 1}),
    )
}

#[test]
fn a_recomposed_word_is_replaced_never_inserted_again() {
    let mut engine = Engine::new();
    // "node one", the caret at the end. A phone's keyboard recomposes
    // "node" into "nodes": the caret to 4, four backspaces, one insert.
    engine.show(&form(Some(1), "node one"));
    let answer = recompose(&mut engine, 0, 4, "nodes");
    let mut expected = vec![edited(Some(1), "host", json!({"caret": {"to": 4}}))];
    let backspace = edited(Some(1), "host", json!("backspace"));
    expected.extend(std::iter::repeat_n(backspace, 4));
    expected.push(edited(Some(1), "host", json!({"insert": "nodes"})));
    assert_eq!(answer["events"], json!(expected));
    assert_eq!(answer["event"], Value::Null);
    // Six edits in flight: Enter is held until their six answers.
    let answer = call(&mut engine, json!({"op": "enter", "widget": "host"}));
    assert_eq!(answer["held"], json!(true));
    // Another recomposition before they are answered is refused: its caret
    // would go to a place in a value the person has not seen.
    let answer = recompose(&mut engine, 0, 0, "x");
    assert_eq!(answer["error"]["code"], json!("stale-revision"));
}

#[test]
fn a_recomposition_maps_the_text_drawn_to_the_value() {
    let mut engine = Engine::new();
    // At the caret, with nothing replaced: one insert, no caret move.
    engine.show(&form(Some(1), "ab"));
    let answer = recompose(&mut engine, 2, 2, "c");
    assert_eq!(
        answer["events"],
        json!([edited(Some(1), "host", json!({"insert": "c"}))])
    );
    // Drawn "a<U+0007>b": the escape is one cluster of the value, and
    // composed text loses its line breaks and controls, as a paste does.
    let mut engine = Engine::new();
    engine.show(&form(Some(1), "a\u{7}b"));
    let answer = recompose(&mut engine, 1, 9, "x\ny");
    assert_eq!(
        answer["events"],
        json!([
            edited(Some(1), "host", json!({"caret": {"to": 2}})),
            edited(Some(1), "host", json!("backspace")),
            edited(Some(1), "host", json!({"insert": "x y"})),
        ])
    );
    // Nothing composed over nothing: no edit, nothing in flight.
    let mut engine = Engine::new();
    engine.show(&form(Some(1), "ab"));
    let answer = recompose(&mut engine, 1, 1, "");
    assert_eq!(answer["events"], json!([]));
    let answer = call(&mut engine, json!({"op": "enter", "widget": "host"}));
    assert_eq!(answer["event"], ok());
    // Made on another revision, or on a disabled entry: refused.
    engine.show(&form(Some(2), "ab"));
    let answer = recompose(&mut engine, 0, 1, "z");
    assert_eq!(answer["error"]["code"], json!("stale-revision"));
    let answer = call(
        &mut engine,
        json!({"op": "recompose", "widget": "locked", "from": 0, "to": 0, "text": "z"}),
    );
    assert_eq!(answer["error"]["code"], json!("disabled"));
}

#[test]
fn without_revisions_nothing_is_held() {
    let mut engine = Engine::new();
    engine.show(&form(None, "ab"));
    let answer = edit(&mut engine, json!({"insert": "c"}));
    assert_eq!(
        answer["event"],
        edited(None, "host", json!({"insert": "c"}))
    );
    let answer = call(&mut engine, json!({"op": "enter", "widget": "host"}));
    assert_eq!(answer["event"], ok());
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

#[test]
fn the_instrument_contract_version_is_core_s() {
    // MUI-056: the page checks a host's contract.json against it.
    assert_eq!(
        INSTRUMENT_CONTRACT_VERSION,
        manyui_core::INSTRUMENT_CONTRACT_VERSION
    );
    assert_eq!(INSTRUMENT_CONTRACT_VERSION, "0.1.0.dev0");
}

#[test]
fn the_pinned_bundle_has_core_s_contract_version() {
    // scripts/build-instruments.sh builds the bundle the component loads,
    // and refuses a contract.json of another version: a bump of
    // manyui-core's contract fails here until the bundle's pin follows.
    let script = include_str!("../scripts/build-instruments.sh");
    let pinned = format!("CONTRACT_VERSION={INSTRUMENT_CONTRACT_VERSION}");
    assert!(
        script.lines().any(|line| line == pinned),
        "scripts/build-instruments.sh does not pin {pinned}"
    );
}
