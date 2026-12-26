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
//! against the document shown.
//!
//! Text entries (MUI-048) are edited by the host: the page sends each key,
//! typed or committed text, paste and press as a request (`edit`, `paste`,
//! `press`, `enter`), and the engine answers the entry intent that
//! `manyui-core` accepts, built and checked as the TUI's controller does.
//! The engine also counts the edits in flight, as that controller does: a
//! new revision of the screen counts one off, and while any is unanswered
//! every request that would give another intent is held, the latest only,
//! then released on the first `shown` after the last answer, or dropped by
//! the next request before that, or by another screen. Edits and presses
//! refer to the host's value, never to the escaped copy in `display`: a
//! press names a place in the text drawn, which the engine maps back to the
//! value's nearest grapheme-cluster boundary (TA-57).
//!
//! Public text holds any character (MUI-057). The page draws each text in
//! its own isolate, with `dir="auto"`, and the engine gives the page what to
//! draw for texts that must not be drawn as given: controls escaped with
//! `manyui-core`'s `escape_controls`, and literal text with
//! `escape_untrusted`, in `display`, a copy of the document holding them.
use std::borrow::Cow;

use manyui_core::{
    entry_boundaries, escape_controls, escape_untrusted, is_escaped_control, CaretMove, Document,
    EntryIntent, FieldValue, IntentError, Interaction, ItemAction, ItemIntent, ListFocus, ListKey,
    PageStep, Select, TextEdit, TileFocus, TileKey, Widget,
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
    /// Entry intents given whose answer has not been shown yet: the host
    /// answers each edit with exactly one new revision of the screen, and
    /// each new revision shown counts one off (MUI-048).
    edits_in_flight: u32,
    /// The one request held while an edit is in flight.
    held: Option<Request>,
    /// The choice Enter from a text entry and OK act on, as `manyui-raster`'s
    /// list cursor without its keys: the first enabled choice of a screen,
    /// kept by ID across its revisions while it is enabled (MUI-052).
    target: Option<String>,
    /// A revision moved `target` to another choice by itself (the one it
    /// was on became unavailable or was removed, or there was none), and no
    /// Enter or OK has confirmed it since: the next one only confirms it,
    /// and it is not marked until then (KG-08d).
    moved: bool,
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
    /// An edit of a text entry (MUI-048): a key, typed text or the text an
    /// input method committed, as `manyui-intent/1` writes it. `revision`
    /// is that of the document the page drew, when it has one; without it,
    /// the document shown.
    Edit {
        widget: String,
        edit: EditJson,
        #[serde(default)]
        revision: Option<u64>,
    },
    /// Text pasted into a text entry, as the clipboard gave it: one insert,
    /// each line break turned into a space and every other control removed.
    Paste { widget: String, text: String },
    /// A pointer press in a text entry's value, `at` scalar values into the
    /// text the page drew (the `display` copy's, when there is one): the
    /// caret to the value's grapheme-cluster boundary drawn nearest to it.
    Press {
        widget: String,
        at: u32,
        #[serde(default)]
        revision: Option<u64>,
    },
    /// What an input method composed over the text drawn (MUI-048): the
    /// range `from`..`to`, in scalar values of the text the page drew,
    /// replaced by `text`. A phone's keyboard recomposes a committed word
    /// when the caret enters it, or when Backspace reaches it. The range
    /// goes to the value's nearest grapheme-cluster boundaries, as a press
    /// does, and the answer gives the edits that replace it, in order: the
    /// caret to its end, one backspace a cluster, one insert. Made on the
    /// revision drawn with no edit in flight, since the caret's place is
    /// absolute; refused otherwise, so that no backspace deletes text the
    /// person has not seen.
    Recompose {
        widget: String,
        from: u32,
        to: u32,
        text: String,
        #[serde(default)]
        revision: Option<u64>,
    },
    /// Enter in a text entry: the screen's Enter (MUI-052), only on a
    /// document that says Enter answers it (`"ok": true`). It selects the
    /// target, the first enabled choice, where the TUI's choice focus
    /// starts, kept by ID across revisions; never an action, which acts
    /// only by itself (CA-03); and only confirms a target a revision moved
    /// (KG-08d).
    Enter { widget: String },
    /// The OK button, which the page draws on a screen marked `"ok": true`
    /// that has no action of its own (MUI-051, MUI-052): it does what Enter
    /// does, on the target, or, on a screen without choices, the `confirm`
    /// outcome, which the host handles as its Enter.
    #[serde(rename = "ok")]
    OkButton,
    /// The Back button, which the page draws on a screen marked
    /// `"back": true` (MUI-052): it does exactly what Escape does, the
    /// `cancel` outcome, which the host handles. Neither outcome is a
    /// `manyui-intent/1` event.
    #[serde(rename = "back")]
    BackButton,
    /// The page drew the current document and scrolled focus into view:
    /// activation may now act on it (MUI-029), and a request held while
    /// edits were in flight is released (MUI-048).
    Shown,
    /// Forget the document: nothing is shown.
    Clear,
}

impl Request {
    /// Whether this request is held while an edit is in flight: any that
    /// would give an intent other than an edit, a choice, an activation, a
    /// focus move or a link followed, so that none acts on a value the
    /// person has not seen (MUI-048). Edits compose on the host's echo of
    /// earlier ones and are never held.
    fn held_while_editing(&self) -> bool {
        !matches!(
            self,
            Request::Edit { .. }
                | Request::Paste { .. }
                | Request::Press { .. }
                | Request::Recompose { .. }
                | Request::Shown
                | Request::Clear
        )
    }
}

/// A pager's move, as the page names it.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Step {
    Previous,
    Next,
}

/// An edit as `manyui-intent/1` writes it: `"backspace"`, `"delete"`,
/// `{"insert": "a"}`, `{"caret": "left"}` or `{"caret": {"to": 3}}`.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum EditJson {
    Insert(String),
    Backspace,
    Delete,
    Caret(CaretJson),
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum CaretJson {
    Left,
    Right,
    Home,
    End,
    To(u32),
}

impl From<EditJson> for TextEdit {
    fn from(edit: EditJson) -> Self {
        match edit {
            EditJson::Insert(text) => TextEdit::Insert(text),
            EditJson::Backspace => TextEdit::Backspace,
            EditJson::Delete => TextEdit::Delete,
            EditJson::Caret(caret) => TextEdit::Caret(match caret {
                CaretJson::Left => CaretMove::Left,
                CaretJson::Right => CaretMove::Right,
                CaretJson::Home => CaretMove::Home,
                CaretJson::End => CaretMove::End,
                CaretJson::To(position) => CaretMove::To(position),
            }),
        }
    }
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

/// A choice of the document shown, checked as any frontend does: an enabled
/// choice of this screen (MUI-003).
fn chosen(document: &Document, choice: String) -> Result<Event, Value> {
    let select = Select {
        screen_id: document.screen_id().to_owned(),
        choice_id: choice,
    };
    let Ok(mut interaction) = Interaction::new(document.choice_screen()) else {
        return Err(refused("no-choice"));
    };
    match interaction.select(&select) {
        Ok(_) => Ok(Event::Choice(select)),
        Err(_) => Err(refused("no-choice")),
    }
}

/// The first enabled choice of `document`, where a screen's target starts.
fn first_enabled(document: &Document) -> Option<String> {
    document
        .choice_screen()
        .choices
        .into_iter()
        .find(|choice| choice.enabled)
        .map(|choice| choice.id)
}

/// Whether `id` is an enabled choice of `document`.
fn enabled_choice(document: &Document, id: &str) -> bool {
    document
        .choice_screen()
        .choices
        .iter()
        .any(|choice| choice.enabled && choice.id == id)
}

/// What Enter from a text entry, or OK, does with `target`: choose it,
/// `Ok(Some(event))`; or, when a revision moved it there by itself
/// (`moved`), only confirm it, which clears `moved`, `Ok(None)` (KG-08d).
/// An action is never taken: it acts only from its own button (CA-03).
fn pick(document: &Document, target: String, moved: &mut bool) -> Result<Option<Event>, Value> {
    if document.is_action(&target) {
        return Err(refused("action"));
    }
    if std::mem::take(moved) {
        return Ok(None);
    }
    chosen(document, target).map(Some)
}

/// The choice the page marks as the one OK and Enter answer (CA-01): the
/// target, when Enter from a text entry or OK would take it now, by the
/// same rule as [`pick`]: on a screen marked `"ok": true`, where OK is
/// drawn (no action of its own) or an enabled text entry gives Enter, a
/// target that is no action and that no revision moved unconfirmed.
fn answers(document: &Document, target: Option<&str>, moved: bool) -> Option<String> {
    let target = target?;
    let reached = document.actions().is_empty() || has_enabled_entry(document);
    (document.has_ok() && reached && !moved && !document.is_action(target))
        .then(|| target.to_owned())
}

/// Whether `document` holds an enabled text entry, in the body or the footer.
fn has_enabled_entry(document: &Document) -> bool {
    document
        .entries()
        .into_iter()
        .chain(document.footer_entries())
        .any(|entry| matches!(entry.widget, Widget::TextEntry { enabled: true, .. }))
}

/// The text entry `id` of the document shown, in the body or the footer.
fn text_entry<'a>(document: &'a Document, id: &str) -> Option<&'a Widget> {
    document
        .entries()
        .into_iter()
        .chain(document.footer_entries())
        .map(|entry| entry.widget)
        .find(|widget| matches!(widget, Widget::TextEntry { .. }) && widget.id() == id)
}

/// An edit of the text entry `widget` of the document shown, checked as the
/// host will check it (MUI-048), on `revision`, that of the document the
/// page drew, or else the one shown; a refusal by code otherwise. A
/// relative edit composes on an earlier revision of the same screen; a
/// caret moved to a position is bound to the revision shown.
fn entry_event(
    document: &Document,
    widget: String,
    revision: Option<u64>,
    edit: TextEdit,
) -> Result<Event, Value> {
    let intent = EntryIntent {
        screen_id: document.screen_id().to_owned(),
        revision: revision.or(document.revision()),
        widget,
        edit,
    };
    match document.check_entry_intent(&intent) {
        Ok(()) => Ok(Event::Entry(intent)),
        Err(error) => Err(refused(match error {
            IntentError::UnknownWidget => "unknown-widget",
            IntentError::Disabled => "disabled",
            IntentError::InvalidText => "invalid-text",
            IntentError::InvalidCaret => "invalid-caret",
            IntentError::StaleRevision => "stale-revision",
            _ => "no-action",
        })),
    }
}

/// Whether `c` breaks a line: LF, VT, FF, CR, NEL, U+2028 or U+2029, which a
/// text entry's value never holds (MUI-048).
fn is_line_break(c: char) -> bool {
    matches!(
        c,
        '\n' | '\u{B}' | '\u{C}' | '\r' | '\u{85}' | '\u{2028}' | '\u{2029}'
    )
}

/// Pasted text as one insert (MUI-048): each line break becomes a space, CR
/// LF counting as one, and every other control is removed.
fn pasted(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' && chars.peek() == Some(&'\n') {
            continue;
        }
        if is_line_break(c) {
            out.push(' ');
        } else if !is_escaped_control(c) {
            out.push(c);
        }
    }
    out
}

/// The grapheme-cluster boundary of `value` that the page draws nearest to
/// `at`, a position in scalar values in the text drawn: the value as
/// [`shown`] escapes it, cluster by cluster, as [`display_json`] moves the
/// caret. The earlier one on a tie, so that a press in the middle of an
/// escape goes before it. Edits and carets refer to the value itself, never
/// to its escaped copy (TA-57).
fn nearest_boundary(value: &str, literal: bool, at: u32) -> u32 {
    let chars: Vec<char> = value.chars().collect();
    let target = at as usize;
    let (mut drawn, mut previous) = (0usize, 0usize);
    let (mut best, mut distance) = (0u32, usize::MAX);
    for boundary in entry_boundaries(value) {
        let end = (boundary as usize).min(chars.len());
        let cluster: String = chars[previous..end].iter().collect();
        drawn += shown(&cluster, literal).chars().count();
        previous = end;
        if drawn.abs_diff(target) < distance {
            distance = drawn.abs_diff(target);
            best = boundary;
        }
    }
    best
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

/// The version of the anywidget-instruments trait contract that
/// `manyui-core` pins (MUI-056): the documents it accepts were validated
/// against it. The page checks a host's `contract.json` against this same
/// constant before it loads the host's AFM module (`manyui_instrument_contract`
/// in `abi`).
pub const INSTRUMENT_CONTRACT_VERSION: &str = manyui_core::INSTRUMENT_CONTRACT_VERSION;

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
                // A new revision is the host's answer to one edit in flight
                // (MUI-048).
                if previous.revision() != document.revision() {
                    self.edits_in_flight = self.edits_in_flight.saturating_sub(1);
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
                // The target is kept by ID while it is enabled, else the
                // first enabled choice: the revision, not the person, put it
                // on another choice, which the next Enter or OK only
                // confirms (KG-08d), as manyui-raster's cursor.
                let before = self.target.take();
                let kept = before
                    .as_deref()
                    .filter(|id| enabled_choice(&document, id))
                    .map(str::to_owned);
                self.target = kept.or_else(|| first_enabled(&document));
                if self.target != before {
                    self.moved = self.target.is_some();
                }
            }
            // Another screen: nothing is in flight on it, and a held request
            // is dropped, since its screen is gone (MUI-048).
            _ => {
                self.edits_in_flight = 0;
                self.held = None;
                self.focus = collections(&document)
                    .into_iter()
                    .map(|widget| fresh(&document, widget))
                    .collect();
                self.target = first_enabled(&document);
                self.moved = false;
            }
        }
        let untrusted = untrusted_json(&document);
        let display = display_json(&document, json);
        let answers = answers(&document, self.target.as_deref(), self.moved);
        self.document = Some(document);
        let mut answer = json!({ "ok": true, "focus": self.focus_json() });
        if let Some(untrusted) = untrusted {
            answer["untrusted"] = untrusted;
        }
        if let Some(display) = display {
            answer["display"] = display;
        }
        if let Some(answers) = answers {
            answer["answers"] = json!(answers);
        }
        answer
    }

    /// Handle a request in JSON; see [`Request`]. The answer holds the event
    /// for the host, if any, as `manyui-intent/1`, and the focus to draw; a
    /// request held while an edit is in flight answers `"held": true` and no
    /// event, and its event comes with the answer to the `shown` that
    /// releases it.
    pub fn call(&mut self, json: &str) -> Value {
        let request: Request = match serde_json::from_str(json) {
            Ok(request) => request,
            Err(_) => return refused("request"),
        };
        self.request(request)
    }

    fn request(&mut self, request: Request) -> Value {
        match request {
            Request::Clear => {
                self.clear();
                return json!({ "ok": true, "focus": {} });
            }
            _ if self.document.is_none() => return refused("no-document"),
            Request::Shown => return self.shown(),
            _ => {}
        }
        // Holding (MUI-048), as the TUI's controller holds: while an edit is
        // in flight, the latest request that would give another intent is
        // kept. A request once every answer has come, but before the
        // `shown` that releases a held one, drops it: the person has gone
        // on.
        if self.edits_in_flight == 0 {
            self.held = None;
        } else if request.held_while_editing() {
            self.held = Some(request);
            let focus = self.focus_json();
            return json!({ "ok": true, "event": null, "held": true, "focus": focus });
        }
        let request = match request {
            Request::Recompose {
                widget,
                from,
                to,
                text,
                revision,
            } => return self.recompose(widget, from..to, &text, revision),
            request => request,
        };
        let Some(document) = &self.document else {
            return refused("no-document");
        };
        // What OK or Back gives the host instead of an event (MUI-052).
        let mut outcome: Option<&str> = None;
        // Enter or OK only confirmed a target a revision moved (KG-08d).
        let mut confirmed = false;
        let event = match request {
            Request::Clear | Request::Shown | Request::Recompose { .. } => {
                unreachable!("handled above")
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
            Request::Choose { choice } => match chosen(document, choice) {
                Ok(event) => Some(event),
                Err(answer) => return answer,
            },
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
            Request::Edit {
                widget,
                edit,
                revision,
            } => match entry_event(document, widget, revision, edit.into()) {
                Ok(event) => Some(event),
                Err(answer) => return answer,
            },
            Request::Paste { widget, text } => {
                match entry_event(document, widget, None, TextEdit::Insert(pasted(&text))) {
                    Ok(event) => Some(event),
                    Err(answer) => return answer,
                }
            }
            Request::Press {
                widget,
                at,
                revision,
            } => {
                let Some(Widget::TextEntry { value, .. }) = text_entry(document, &widget) else {
                    return refused("unknown-widget");
                };
                let position = nearest_boundary(value, document.is_literal(&widget), at);
                let edit = TextEdit::Caret(CaretMove::To(position));
                match entry_event(document, widget, revision, edit) {
                    Ok(event) => Some(event),
                    Err(answer) => return answer,
                }
            }
            Request::Enter { widget } => {
                match text_entry(document, &widget) {
                    Some(Widget::TextEntry { enabled: true, .. }) => {}
                    Some(_) => return refused("disabled"),
                    None => return refused("unknown-widget"),
                }
                // Enter answers only a screen that says so (MUI-052): on a
                // form whose first choice is not its answer, such as Delete
                // or Power off, Enter in a field never acts.
                if !document.has_ok() {
                    return refused("no-ok");
                }
                let Some(target) = self.target.clone() else {
                    return refused("no-choice");
                };
                match pick(document, target, &mut self.moved) {
                    Ok(Some(event)) => Some(event),
                    Ok(None) => {
                        confirmed = true;
                        None
                    }
                    Err(answer) => return answer,
                }
            }
            Request::OkButton => {
                // Drawn only where Enter answers the screen and it has no
                // action of its own, which OK never acts on (MUI-051).
                if !document.has_ok() || !document.actions().is_empty() {
                    return refused("no-ok");
                }
                if document.choice_screen().choices.is_empty() {
                    outcome = Some("confirm");
                    None
                } else {
                    let Some(target) = self.target.clone() else {
                        return refused("no-choice");
                    };
                    match pick(document, target, &mut self.moved) {
                        Ok(Some(event)) => Some(event),
                        Ok(None) => {
                            confirmed = true;
                            None
                        }
                        Err(answer) => return answer,
                    }
                }
            }
            Request::BackButton => {
                if !document.has_back() {
                    return refused("no-back");
                }
                outcome = Some("cancel");
                None
            }
        };
        // An edit of a document with revisions is in flight until the host
        // answers it; without revisions there is no answer to wait for.
        if matches!(event, Some(Event::Entry(_))) && document.revision().is_some() {
            self.edits_in_flight = self.edits_in_flight.saturating_add(1);
            self.held = None;
        }
        let event = match event.as_ref().map(encode_event).transpose() {
            Ok(event) => event,
            Err(error) => return json!({ "ok": false, "error": error_json(&error) }),
        };
        let mut answer = json!({
            "ok": true,
            "event": event.map(|event| serde_json::from_str::<Value>(&event).expect("valid JSON")),
            "focus": self.focus_json(),
        });
        if let Some(outcome) = outcome {
            answer["outcome"] = json!(outcome);
        }
        // Confirmed: the page marks the target now (CA-01).
        let marked = confirmed
            .then(|| answers(document, self.target.as_deref(), self.moved))
            .flatten();
        if let Some(answers) = marked {
            answer["answers"] = json!(answers);
        }
        answer
    }

    /// The edits that replace the drawn `range` of the text entry `widget`
    /// with `text` (see [`Request::Recompose`]), each checked as the host
    /// will check it; none if one is refused.
    fn recompose(
        &mut self,
        widget: String,
        range: std::ops::Range<u32>,
        text: &str,
        revision: Option<u64>,
    ) -> Value {
        let Some(document) = &self.document else {
            return refused("no-document");
        };
        let (value, caret) = match text_entry(document, &widget) {
            Some(Widget::TextEntry {
                value,
                caret,
                enabled: true,
                ..
            }) => (value, *caret),
            Some(_) => return refused("disabled"),
            None => return refused("unknown-widget"),
        };
        if self.edits_in_flight > 0 || revision.is_some_and(|r| Some(r) != document.revision()) {
            return refused("stale-revision");
        }
        let literal = document.is_literal(&widget);
        let start = nearest_boundary(value, literal, range.start.min(range.end));
        let end = nearest_boundary(value, literal, range.start.max(range.end));
        let clusters = entry_boundaries(value)
            .into_iter()
            .filter(|boundary| *boundary > start && *boundary <= end)
            .count();
        let text = pasted(text);
        let mut edits = Vec::new();
        if end != caret {
            edits.push(TextEdit::Caret(CaretMove::To(end)));
        }
        edits.extend(std::iter::repeat_with(|| TextEdit::Backspace).take(clusters));
        if !text.is_empty() {
            edits.push(TextEdit::Insert(text));
        }
        // Nothing composed over nothing: no edit, and the caret stays.
        if clusters == 0 && edits.len() == 1 && matches!(edits[0], TextEdit::Caret(_)) {
            edits.clear();
        }
        let mut events = Vec::with_capacity(edits.len());
        for edit in edits {
            let event = match entry_event(document, widget.clone(), revision, edit) {
                Ok(event) => event,
                Err(answer) => return answer,
            };
            match encode_event(&event) {
                Ok(json) => events.push(serde_json::from_str::<Value>(&json).expect("valid JSON")),
                Err(error) => return json!({ "ok": false, "error": error_json(&error) }),
            }
        }
        if document.revision().is_some() && !events.is_empty() {
            let count = u32::try_from(events.len()).unwrap_or(u32::MAX);
            self.edits_in_flight = self.edits_in_flight.saturating_add(count);
            self.held = None;
        }
        json!({ "ok": true, "event": null, "events": events, "focus": self.focus_json() })
    }

    /// The page drew the current document: activation may act on it, and a
    /// request held while edits were in flight is released once every
    /// answer has come, on the document it is shown with (MUI-048). The
    /// answer is that of the released request, or none.
    fn shown(&mut self) -> Value {
        for focus in &mut self.focus {
            match focus {
                Focus::List(list) => list.shown(),
                Focus::Tiles(tiles) => tiles.shown(),
            }
        }
        if self.edits_in_flight == 0 {
            if let Some(held) = self.held.take() {
                let answer = self.request(held);
                if answer["ok"] == json!(true) {
                    return answer;
                }
            }
        }
        json!({ "ok": true, "event": null, "focus": self.focus_json() })
    }

    fn clear(&mut self) {
        self.document = None;
        self.focus.clear();
        self.edits_in_flight = 0;
        self.held = None;
        self.target = None;
        self.moved = false;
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
