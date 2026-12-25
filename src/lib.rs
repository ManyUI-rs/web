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
//!
//! Public text holds any character (MUI-057). The page draws each text in
//! its own isolate, with `dir="auto"`, and the engine gives the page what to
//! draw for texts that must not be drawn as given: controls escaped with
//! `manyui-core`'s `escape_controls`, and literal text with
//! `escape_untrusted`, in `display`, a copy of the document holding them.
use std::borrow::Cow;

use manyui_core::{
    escape_controls, escape_untrusted, Document, FieldValue, IntentError, Interaction, ItemAction,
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

/// Where a public text is in its widget's `manyui-document/1` object.
#[derive(Clone, Copy)]
enum Place {
    /// A member holding a string, such as `label` or `text`.
    Member(&'static str),
    /// A field's known value.
    Known,
    /// A column's header.
    Header(usize),
    /// An ancestor of a tree's rows.
    Ancestor(usize),
    /// A cell, by row and column.
    Cell(usize, usize),
    /// A tile's label.
    TileLabel(usize),
    /// A tile's detail.
    TileDetail(usize),
    /// A filter option's label.
    FilterOption(usize),
    /// A text entry's value, whose caret follows the escapes.
    EntryValue(u32),
}

impl Place {
    /// The JSON pointer of this text from its widget.
    fn pointer(self) -> String {
        match self {
            Place::Member(name) => format!("/{name}"),
            Place::Known => "/value/known".to_owned(),
            Place::Header(column) => format!("/columns/{column}/header"),
            Place::Ancestor(index) => format!("/ancestors/{index}"),
            Place::Cell(row, column) => format!("/rows/{row}/cells/{column}"),
            Place::TileLabel(index) => format!("/tiles/{index}/label"),
            Place::TileDetail(index) => format!("/tiles/{index}/detail"),
            Place::FilterOption(index) => format!("/options/{index}/label"),
            Place::EntryValue(_) => "/value".to_owned(),
        }
    }
}

/// Public text as the page draws it (MUI-057): literal text (UT-13) with
/// `escape_untrusted`, which shows its bidirectional formatting characters
/// and controls; any other with `escape_controls`, which shows its controls
/// only and leaves the rest to the isolate the page draws it in (UT-02,
/// UT-10).
fn shown(text: &str, literal: bool) -> Cow<'_, str> {
    if literal {
        Cow::Owned(escape_untrusted(text))
    } else {
        escape_controls(text)
    }
}

/// Call `visit` with each public text of `widget` and of the widgets it
/// holds: the JSON pointer of the widget, the text's place in it, the text
/// and whether it is literal. Untrusted lines and columns are left out:
/// `untrusted` carries them escaped. The match has no wildcard arm: a new
/// widget in a later `manyui-core` stops the build at the pin bump.
fn visit_texts(
    document: &Document,
    widget: &Widget,
    path: &str,
    visit: &mut dyn FnMut(&str, Place, &str, bool),
) {
    let id = widget.id();
    let literal = document.is_literal(id);
    let mut text = |place: Place, text: &str| visit(path, place, text, literal);
    match widget {
        Widget::Group {
            label, children, ..
        } => {
            text(Place::Member("label"), label);
            for (index, child) in children.iter().enumerate() {
                visit_texts(document, child, &format!("{path}/children/{index}"), visit);
            }
        }
        Widget::Field { label, value, .. } => {
            text(Place::Member("label"), label);
            if let FieldValue::Known(value) = value {
                text(Place::Known, value);
            }
        }
        Widget::Check { label, .. }
        | Widget::Step { label, .. }
        | Widget::Elapsed { label, .. }
        | Widget::Link { label, .. }
        | Widget::Pager { label, .. }
        | Widget::Untrusted { label, .. }
        | Widget::SecretEntry { label, .. } => text(Place::Member("label"), label),
        Widget::Text { text: body, .. }
        | Widget::Muted { text: body, .. }
        | Widget::Warning { text: body, .. } => text(Place::Member("text"), body),
        Widget::Choice(choice) => text(Place::Member("label"), &choice.label),
        Widget::Slot { .. } => {}
        Widget::Progress { label, unit, .. } => {
            text(Place::Member("label"), label);
            if let Some(unit) = unit {
                text(Place::Member("unit"), unit);
            }
        }
        Widget::Tree {
            columns,
            rows,
            ancestors,
            ..
        } => {
            for (index, column) in columns.iter().enumerate() {
                text(Place::Header(index), &column.header);
            }
            for (index, ancestor) in ancestors.iter().enumerate() {
                text(Place::Ancestor(index), ancestor);
            }
            for (row, cells) in rows.iter().map(|row| &row.cells).enumerate() {
                visit_cells(document, id, path, row, cells, visit);
            }
        }
        Widget::Table { columns, rows, .. } => {
            for (index, column) in columns.iter().enumerate() {
                text(Place::Header(index), &column.header);
            }
            for (row, cells) in rows.iter().map(|row| &row.cells).enumerate() {
                visit_cells(document, id, path, row, cells, visit);
            }
        }
        Widget::Tiles {
            tiles, fallback, ..
        } => {
            text(Place::Member("fallback"), fallback);
            for (index, tile) in tiles.iter().enumerate() {
                if let Some(label) = &tile.label {
                    text(Place::TileLabel(index), label);
                }
                if let Some(detail) = &tile.detail {
                    text(Place::TileDetail(index), detail);
                }
            }
        }
        Widget::Status { label, value, .. } => {
            text(Place::Member("label"), label);
            text(Place::Member("value"), value);
        }
        Widget::Filter { label, options, .. } => {
            text(Place::Member("label"), label);
            for (index, option) in options.iter().enumerate() {
                text(Place::FilterOption(index), &option.label);
            }
        }
        Widget::Drawing {
            name, text: body, ..
        } => {
            text(Place::Member("name"), name);
            text(Place::Member("text"), body);
        }
        Widget::Instrument {
            name,
            text: body,
            display,
            ..
        } => {
            text(Place::Member("name"), name);
            text(Place::Member("text"), body);
            if let Some(display) = display {
                text(Place::Member("display"), display);
            }
        }
        Widget::TextEntry {
            label,
            value,
            caret,
            error,
            ..
        } => {
            text(Place::Member("label"), label);
            text(Place::EntryValue(*caret), value);
            if let Some(error) = error {
                text(Place::Member("error"), error);
            }
        }
    }
}

/// The cells of one row of the tree or table `widget`, but those of its
/// untrusted columns.
fn visit_cells(
    document: &Document,
    widget: &str,
    path: &str,
    row: usize,
    cells: &[String],
    visit: &mut dyn FnMut(&str, Place, &str, bool),
) {
    for (column, cell) in cells.iter().enumerate() {
        if !document.is_untrusted_column(widget, column) {
            let literal = document.is_literal_column(widget, column);
            visit(path, Place::Cell(row, column), cell, literal);
        }
    }
}

/// Every public text of the document, the title first (never literal).
fn visit_document(document: &Document, visit: &mut dyn FnMut(&str, Place, &str, bool)) {
    visit("", Place::Member("title"), document.title(), false);
    visit_texts(document, document.root(), "/root", visit);
    for (index, widget) in document.footer().iter().enumerate() {
        visit_texts(document, widget, &format!("/footer/{index}"), visit);
    }
}

/// The document as the page draws it, when it differs from the one given:
/// `json`, the document shown, with every public text replaced by what
/// [`shown`] gives, and a text entry's caret moved to the same place in its
/// escaped value. IDs, routes and URLs are left as they are: events name
/// them. `None` when no text changes, so that the answer for any other
/// document is unchanged.
fn display_json(document: &Document, json: &str) -> Option<Value> {
    let mut changed = false;
    visit_document(document, &mut |_, _, text, literal| {
        changed |= shown(text, literal) != text;
    });
    if !changed {
        return None;
    }
    let mut display: Value = serde_json::from_str(json).ok()?;
    visit_document(document, &mut |path, place, text, literal| {
        let drawn = shown(text, literal);
        if drawn == text {
            return;
        }
        if let Place::EntryValue(caret) = place {
            let before: String = text.chars().take(caret as usize).collect();
            let caret = shown(&before, literal).chars().count();
            if let Some(slot) = display.pointer_mut(&format!("{path}/caret")) {
                *slot = json!(caret);
            }
        }
        if let Some(slot) = display.pointer_mut(&format!("{path}{}", place.pointer())) {
            *slot = json!(drawn);
        }
    });
    Some(display)
}

/// Untrusted text escaped with `manyui-core`'s `escape_untrusted`, the same
/// function every renderer uses (MUI-043, MUI-046), so that the page draws
/// exactly these strings: by widget ID, the lines of an untrusted widget
/// (`{"lines": [...]}`), and the cells of a tree's or table's untrusted
/// columns, by column index then held row (`{"columns": {"1": [...]}}`).
/// `None` when the document holds no untrusted text, so that the answer for
/// any other document is unchanged.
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
        let display = display_json(&document, json);
        self.document = Some(document);
        let mut answer = json!({ "ok": true, "focus": self.focus_json() });
        if let Some(untrusted) = untrusted {
            answer["untrusted"] = untrusted;
        }
        if let Some(display) = display {
            answer["display"] = display;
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
