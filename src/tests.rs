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
