//! The engine of the `web` adapter: a public document validated by
//! `manyui-core`, and the document controller (focus, spatial navigation,
//! windowing, revisions) that turns keys and pointers into events for the
//! host (MUI-032 to MUI-034). It draws nothing and executes nothing: the
//! page draws, and every event goes to the host's callback as
//! `manyui-intent/1`.
//!
//! The page talks to it in JSON through [`Engine::show`] and
//! [`Engine::call`]; on `wasm32` the exports of `abi` carry those calls.
use manyui_core::{Document, Interaction, ListFocus, ListKey, Select, TileFocus, TileKey, Widget};
use manyui_json::{encode_event, Event, JsonError};
use serde::Deserialize;
use serde_json::{json, Value};

#[cfg(target_arch = "wasm32")]
mod abi;

/// Focus in one tree, table or tiles widget.
enum Focus {
    List(ListFocus),
    Tiles(TileFocus),
}

impl Focus {
    fn widget(&self) -> &str {
        match self {
            Focus::List(focus) => focus.widget(),
            Focus::Tiles(focus) => focus.widget(),
        }
    }

    fn item(&self) -> Option<&str> {
        match self {
            Focus::List(focus) => focus.focused_item(),
            Focus::Tiles(focus) => focus.selected(),
        }
    }
}

/// One component's document and controller.
#[derive(Default)]
pub struct Engine {
    document: Option<Document>,
    focus: Vec<Focus>,
}

/// A request from the page, other than a document.
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    /// An abstract key on a widget (MUI-022); `page` is the rows a page
    /// key moves in a tree or table.
    Key {
        widget: String,
        key: String,
        #[serde(default)]
        page: u64,
    },
    /// A pointer on an item, found in what the page drew (MUI-029).
    Point { widget: String, item: String },
    /// A choice made, by Enter, click or tap.
    Choose { choice: String },
    /// The page drew the current document and scrolled focus into view:
    /// activation may now act on it (MUI-029).
    Shown,
    /// Forget the document: nothing is shown.
    Clear,
}

fn error_json(error: &JsonError) -> Value {
    let mut value = json!({ "code": error.code() });
    if let Some(widget) = error.widget_id() {
        value["widget"] = json!(widget);
    }
    if let Some(item) = error.item_id() {
        value["item"] = json!(item);
    }
    if let Some((line, column)) = error.position() {
        value["line"] = json!(line);
        value["column"] = json!(column);
    }
    value
}

fn refused(code: &str) -> Value {
    json!({ "ok": false, "error": { "code": code } })
}

impl Engine {
    pub fn new() -> Self {
        Self::default()
    }

    /// Show a `manyui-document/1` document. On success the answer holds the
    /// focus to draw; on failure the previous document is dropped too, so
    /// nothing stays drawn (MUI-033), and the answer holds the error: a
    /// stable code and the IDs concerned, never document text.
    pub fn show(&mut self, json: &str) -> Value {
        let document = match manyui_json::decode(json) {
            Ok(document) => document,
            Err(error) => {
                self.clear();
                return json!({ "ok": false, "error": error_json(&error) });
            }
        };
        match &self.document {
            // A new revision of the same screen: focus follows (MUI-027).
            Some(previous) if previous.screen_id() == document.screen_id() => {
                if previous.check_next_revision(&document).is_err() {
                    self.clear();
                    return refused("revision-backwards");
                }
                let mut focus: Vec<Focus> = Vec::new();
                for widget in collections(&document) {
                    let kept = self
                        .focus
                        .iter()
                        .position(|focus| focus.widget() == widget.id());
                    focus.push(match kept.map(|index| self.focus.swap_remove(index)) {
                        Some(Focus::List(mut list)) if !matches!(widget, Widget::Tiles { .. }) => {
                            list.rebase(&document);
                            Focus::List(list)
                        }
                        Some(Focus::Tiles(mut tiles)) if matches!(widget, Widget::Tiles { .. }) => {
                            tiles.rebase(&document);
                            Focus::Tiles(tiles)
                        }
                        _ => fresh(&document, widget),
                    });
                }
                self.focus = focus;
            }
            _ => {
                self.focus = collections(&document)
                    .into_iter()
                    .map(|widget| fresh(&document, widget))
                    .collect();
            }
        }
        self.document = Some(document);
        json!({ "ok": true, "focus": self.focus_json() })
    }

    /// Handle a request in JSON; see [`Request`]. The answer holds the event
    /// for the host, if any, as `manyui-intent/1`, and the focus to draw.
    pub fn call(&mut self, json: &str) -> Value {
        let request: Request = match serde_json::from_str(json) {
            Ok(request) => request,
            Err(_) => return refused("request"),
        };
        if let Request::Clear = request {
            self.clear();
            return json!({ "ok": true, "focus": {} });
        }
        let Some(document) = &self.document else {
            return refused("no-document");
        };
        let event = match request {
            Request::Clear => unreachable!("handled above"),
            Request::Shown => {
                for focus in &mut self.focus {
                    match focus {
                        Focus::List(list) => list.shown(),
                        Focus::Tiles(tiles) => tiles.shown(),
                    }
                }
                None
            }
            Request::Key { widget, key, page } => {
                let Some(focus) = self.focus.iter_mut().find(|f| f.widget() == widget) else {
                    return refused("unknown-widget");
                };
                match focus {
                    Focus::List(list) => {
                        let Some(key) = list_key(&key) else {
                            return refused("unknown-key");
                        };
                        list.handle(document, key, page.max(1)).map(Event::Item)
                    }
                    Focus::Tiles(tiles) => {
                        let Some(key) = tile_key(&key) else {
                            return refused("unknown-key");
                        };
                        tiles.handle(document, key).map(Event::Item)
                    }
                }
            }
            Request::Point { widget, item } => {
                let Some(focus) = self.focus.iter_mut().find(|f| f.widget() == widget) else {
                    return refused("unknown-widget");
                };
                match focus {
                    Focus::List(list) => list.focus(document, &item),
                    Focus::Tiles(tiles) => tiles.select(document, &item),
                }
                .map(Event::Item)
            }
            Request::Choose { choice } => {
                // Checked as any frontend does: an enabled choice of this
                // screen (MUI-003).
                let select = Select {
                    screen_id: document.screen_id().to_owned(),
                    choice_id: choice,
                };
                let Ok(mut interaction) = Interaction::new(document.choice_screen()) else {
                    return refused("no-choice");
                };
                match interaction.select(&select) {
                    Ok(_) => Some(Event::Choice(select)),
                    Err(_) => return refused("no-choice"),
                }
            }
        };
        let event = match event.as_ref().map(encode_event).transpose() {
            Ok(event) => event,
            Err(error) => return json!({ "ok": false, "error": error_json(&error) }),
        };
        json!({
            "ok": true,
            "event": event.map(|event| serde_json::from_str::<Value>(&event).expect("valid JSON")),
            "focus": self.focus_json(),
        })
    }

    fn clear(&mut self) {
        self.document = None;
        self.focus.clear();
    }

    /// The focused row or selected tile of each collection, by widget ID.
    fn focus_json(&self) -> Value {
        Value::Object(
            self.focus
                .iter()
                .map(|focus| (focus.widget().to_owned(), json!(focus.item())))
                .collect(),
        )
    }
}

fn collections(document: &Document) -> Vec<&Widget> {
    document
        .entries()
        .into_iter()
        .map(|entry| entry.widget)
        .filter(|widget| {
            matches!(
                widget,
                Widget::Tree { .. } | Widget::Table { .. } | Widget::Tiles { .. }
            )
        })
        .collect()
}

fn fresh(document: &Document, widget: &Widget) -> Focus {
    let id = widget.id();
    match widget {
        Widget::Tiles { .. } => Focus::Tiles(TileFocus::new(document, id).expect("a tiles widget")),
        _ => Focus::List(ListFocus::new(document, id).expect("a tree or table")),
    }
}

/// Key names the page sends, decoded from `KeyboardEvent` (MUI-022).
fn list_key(key: &str) -> Option<ListKey> {
    Some(match key {
        "up" => ListKey::Up,
        "down" => ListKey::Down,
        "page_up" => ListKey::PageUp,
        "page_down" => ListKey::PageDown,
        "home" => ListKey::Home,
        "end" => ListKey::End,
        "left" => ListKey::Left,
        "right" => ListKey::Right,
        "activate" => ListKey::Activate,
        "sort_next" => ListKey::SortNext,
        "sort_reverse" => ListKey::SortReverse,
        _ => return None,
    })
}

fn tile_key(key: &str) -> Option<TileKey> {
    Some(match key {
        "up" => TileKey::Up,
        "down" => TileKey::Down,
        "left" => TileKey::Left,
        "right" => TileKey::Right,
        "activate" => TileKey::Activate,
        "back" => TileKey::Back,
        _ => return None,
    })
}

#[cfg(test)]
mod tests;
