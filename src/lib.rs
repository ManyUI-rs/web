//! The engine of the `web` adapter: a public document validated by
//! `manyui-core`, and the document controller (focus, spatial navigation,
//! windowing, revisions) that turns keys and pointers into events for the
//! host (MUI-032 to MUI-034). It draws nothing and executes nothing: the
//! page draws, and every event goes to the host's callback as
//! `manyui-intent/1`.
//!
//! The page talks to it in JSON through [`Engine::show`] and
//! [`Engine::call`]; on `wasm32` the exports of `abi` carry those calls.
//!
//! Links, filters and pagers (MUI-046) give their item intents, checked
//! against the document shown. Text entries (MUI-048) are drawn read-only
//! in this stage: no request edits one and no entry event is given.
use manyui_core::{
    escape_untrusted, is_bidi_control, Document, FieldValue, IntentError, Interaction, ItemAction,
    ItemIntent, ListFocus, ListKey, PageStep, Select, TileFocus, TileKey, Widget,
};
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
    /// A link to a route followed (MUI-046).
    Follow { widget: String },
    /// An option of a filter chosen (MUI-046).
    Filter { widget: String, option: String },
    /// A pager moved (MUI-046).
    Page { widget: String, step: Step },
    /// The page drew the current document and scrolled focus into view:
    /// activation may now act on it (MUI-029).
    Shown,
    /// Forget the document: nothing is shown.
    Clear,
}

/// A pager's move, as the page names it.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Step {
    Previous,
    Next,
}

fn error_json(error: &JsonError) -> Value {
    let mut value = json!({ "code": error.code() });
    if let Some(widget) = error.widget_id() {
        value["widget"] = json!(widget);
    }
    if let Some(item) = error.item_id() {
        value["item"] = json!(item);
    }
    if let Some(name) = error.trait_name() {
        value["trait"] = json!(name);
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

/// An intent on a link, filter or pager of the document shown, checked as
/// the host will check it (MUI-027); a refusal otherwise.
fn checked(document: &Document, widget: String, action: ItemAction) -> Result<Event, Value> {
    let intent = ItemIntent {
        screen_id: document.screen_id().to_owned(),
        revision: document.revision(),
        widget,
        action,
    };
    match document.check_item_intent(&intent) {
        Ok(()) => Ok(Event::Item(intent)),
        Err(IntentError::UnknownWidget) => Err(refused("unknown-widget")),
        Err(_) => Err(refused("no-action")),
    }
}

/// Untrusted text escaped with `manyui-core`'s `escape_untrusted`, the same
/// function every renderer uses (MUI-043, MUI-046), so that the page draws
/// exactly these strings: by widget ID, the lines of an untrusted widget
/// (`{"lines": [...]}`), and the cells of a tree's or table's untrusted
/// columns, by column index then held row (`{"columns": {"1": [...]}}`).
/// `None` when the document holds no untrusted text, so that the answer for
/// any other document is unchanged.
/// Whether public text holds a character it is never drawn with: a control
/// or a bidirectional formatting character (MUI-043). `manyui-cli` and
/// `manyui-tui` refuse such text; a browser would draw it reordered or
/// invisible, so the engine refuses it too.
fn unsafe_char(text: &str) -> bool {
    text.chars().any(|c| c.is_control() || is_bidi_control(c))
}

fn some_unsafe(text: &Option<String>) -> bool {
    text.as_deref().is_some_and(unsafe_char)
}

/// The cells of `widget`'s rows, but its untrusted columns, which are
/// escaped before they are drawn (MUI-046).
fn cells_unsafe(document: &Document, widget: &str, cells: &[String]) -> bool {
    cells
        .iter()
        .enumerate()
        .any(|(column, cell)| !document.is_untrusted_column(widget, column) && unsafe_char(cell))
}

/// The ID of a widget whose public text holds an unsafe character, or the
/// screen ID when it is the title. Untrusted lines and columns are escaped,
/// so they may hold any character. The match has no wildcard arm: a new
/// widget in a later `manyui-core` stops the build at the pin bump.
fn unsafe_text(document: &Document) -> Option<String> {
    if unsafe_char(document.title()) {
        return Some(document.screen_id().to_owned());
    }
    let body = document.entries().into_iter().map(|entry| entry.widget);
    for widget in body.chain(document.footer()) {
        let found = match widget {
            Widget::Group { label, .. }
            | Widget::Field {
                label,
                value: FieldValue::Unknown | FieldValue::NotProvided,
                ..
            }
            | Widget::Check { label, .. }
            | Widget::Step { label, .. }
            | Widget::Elapsed { label, .. }
            | Widget::Link { label, .. }
            | Widget::Pager { label, .. }
            | Widget::Untrusted { label, .. }
            | Widget::SecretEntry { label, .. } => unsafe_char(label),
            Widget::Text { text, .. }
            | Widget::Muted { text, .. }
            | Widget::Warning { text, .. } => unsafe_char(text),
            Widget::Field {
                label,
                value: FieldValue::Known(value),
                ..
            } => unsafe_char(label) || unsafe_char(value),
            Widget::Choice(choice) => unsafe_char(&choice.label),
            Widget::Slot { .. } => false,
            Widget::Progress { label, unit, .. } => unsafe_char(label) || some_unsafe(unit),
            Widget::Tree {
                id,
                columns,
                rows,
                ancestors,
                ..
            } => {
                columns.iter().any(|column| unsafe_char(&column.header))
                    || ancestors.iter().any(|label| unsafe_char(label))
                    || rows
                        .iter()
                        .any(|row| cells_unsafe(document, id, &row.cells))
            }
            Widget::Table {
                id, columns, rows, ..
            } => {
                columns.iter().any(|column| unsafe_char(&column.header))
                    || rows
                        .iter()
                        .any(|row| cells_unsafe(document, id, &row.cells))
            }
            Widget::Tiles {
                tiles, fallback, ..
            } => {
                unsafe_char(fallback)
                    || tiles
                        .iter()
                        .any(|tile| some_unsafe(&tile.label) || some_unsafe(&tile.detail))
            }
            Widget::Status { label, value, .. } => unsafe_char(label) || unsafe_char(value),
            Widget::Filter { label, options, .. } => {
                unsafe_char(label) || options.iter().any(|option| unsafe_char(&option.label))
            }
            Widget::Drawing { name, text, .. } => unsafe_char(name) || unsafe_char(text),
            Widget::Instrument {
                name,
                text,
                display,
                ..
            } => unsafe_char(name) || unsafe_char(text) || some_unsafe(display),
            Widget::TextEntry {
                label,
                value,
                error,
                ..
            } => unsafe_char(label) || unsafe_char(value) || some_unsafe(error),
        };
        if found {
            return Some(widget.id().to_owned());
        }
    }
    None
}

fn untrusted_json(document: &Document) -> Option<Value> {
    let mut widgets = serde_json::Map::new();
    for entry in document.entries() {
        if let Widget::Untrusted { id, lines, .. } = entry.widget {
            let lines: Vec<String> = lines
                .iter()
                .map(String::as_str)
                .map(escape_untrusted)
                .collect();
            widgets.insert(id.clone(), json!({ "lines": lines }));
        }
    }
    for (widget, column) in document.untrusted_columns() {
        // Validation checked that the column exists in every row.
        let rows: Vec<&Vec<String>> = document
            .entries()
            .into_iter()
            .find_map(|entry| match entry.widget {
                Widget::Tree { id, rows, .. } if id == widget => {
                    Some(rows.iter().map(|row| &row.cells).collect())
                }
                Widget::Table { id, rows, .. } if id == widget => {
                    Some(rows.iter().map(|row| &row.cells).collect())
                }
                _ => None,
            })
            .unwrap_or_default();
        let cells: Vec<String> = rows
            .into_iter()
            .map(|cells| {
                cells
                    .get(*column)
                    .map(String::as_str)
                    .map(escape_untrusted)
                    .unwrap_or_default()
            })
            .collect();
        let marks = widgets
            .entry(widget.clone())
            .or_insert_with(|| json!({ "columns": {} }));
        marks["columns"][column.to_string()] = json!(cells);
    }
    (!widgets.is_empty()).then_some(Value::Object(widgets))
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
        // Public text a browser would draw reordered or invisible: refused,
        // and nothing stays drawn (MUI-043).
        if let Some(widget) = unsafe_text(&document) {
            self.clear();
            return json!({ "ok": false, "error": { "code": "text.control", "widget": widget } });
        }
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
        let untrusted = untrusted_json(&document);
        self.document = Some(document);
        let mut answer = json!({ "ok": true, "focus": self.focus_json() });
        if let Some(untrusted) = untrusted {
            answer["untrusted"] = untrusted;
        }
        answer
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
            // As a choice is: made on what is drawn, checked, never held
            // (MUI-046).
            Request::Follow { widget } => match checked(document, widget, ItemAction::Follow) {
                Ok(event) => Some(event),
                Err(answer) => return answer,
            },
            Request::Filter { widget, option } => {
                match checked(document, widget, ItemAction::Filter(option)) {
                    Ok(event) => Some(event),
                    Err(answer) => return answer,
                }
            }
            Request::Page { widget, step } => {
                let step = match step {
                    Step::Previous => PageStep::Previous,
                    Step::Next => PageStep::Next,
                };
                match checked(document, widget, ItemAction::Page(step)) {
                    Ok(event) => Some(event),
                    Err(answer) => return answer,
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
