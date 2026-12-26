//! A console engine for the browser tests of `ts/app.ts`. Routes:
//! - `nodes`: `GET /api/nodes`, a table of nodes, kept current by
//!   `/api/watch` (resumed with `since`);
//! - `nodes/<name>`: one node, from the table's activation;
//! - `events`: `GET /api/events`, which the fake API answers 401;
//! - `drain/<name>`: a `POST`, which must carry the CSRF header;
//! - `busy`: polls `/api/busy` every second, which the fake API answers
//!   429 with `Retry-After` 3, then 0, then 401;
//! - `show/plain`, `show/huge`, `show/latin1`: answers the host refuses
//!   (not JSON, too large, not UTF-8), which reach the engine as status 0.
use manyui_app::{
    export_engine, ApiPath, AppIntent, Effect, Engine, Method, NavEntry, Request, RequestId,
    Response, Route, StreamEvent, Subscription, SubscriptionId, View,
};
use manyui_core::{Align, Column, Document, ItemAction, TableRow, Widget};

#[derive(Default)]
pub struct Demo {
    route: Option<Route>,
    nodes: Vec<(String, String)>,
    view: Option<View>,
    next: u64,
}

fn route(text: &str) -> Route {
    Route::new(text).expect("a demo route")
}

fn path(text: &str) -> ApiPath {
    ApiPath::new(text).expect("a demo path")
}

const WATCH: SubscriptionId = SubscriptionId(1);
const BUSY: SubscriptionId = SubscriptionId(2);

impl Demo {
    fn request(&mut self, method: Method, at: &str, body: Option<String>) -> Effect {
        self.next += 1;
        Effect::Request(Request {
            id: RequestId(self.next),
            method,
            path: path(at),
            query: Vec::new(),
            body,
        })
    }

    fn upsert(&mut self, node: (String, String)) {
        match self.nodes.iter_mut().find(|(name, _)| *name == node.0) {
            Some(known) => known.1 = node.1,
            None => self.nodes.push(node),
        }
    }

    fn navigation(&self, current: &str) -> Vec<NavEntry> {
        [("nodes", "Nodes"), ("events", "Events")]
            .iter()
            .map(|(at, label)| NavEntry {
                route: route(at),
                label: (*label).into(),
                current: current.starts_with(at),
            })
            .collect()
    }

    fn show(&mut self, title: &str, body: Widget) {
        let Some(shown) = self.route.clone() else {
            return;
        };
        let document =
            Document::new(shown.as_str().into(), title.into(), body).expect("a demo document");
        self.view = View::new(shown.clone(), document, self.navigation(shown.as_str()))
            .ok()
            .map(|view| view.with_stale_after(60_000));
    }

    fn show_nodes(&mut self) {
        let rows = self
            .nodes
            .iter()
            .map(|(name, phase)| TableRow {
                id: name.clone(),
                cells: vec![name.clone(), phase.clone()],
            })
            .collect();
        self.show(
            "Nodes",
            Widget::Group {
                id: "page".into(),
                label: "Nodes".into(),
                children: vec![Widget::Table {
                    id: "nodes".into(),
                    columns: vec![
                        Column {
                            header: "Name".into(),
                            align: Align::Start,
                        },
                        Column {
                            header: "Phase".into(),
                            align: Align::Start,
                        },
                    ],
                    sort: None,
                    rows,
                    window: None,
                    focused: None,
                }],
            },
        );
    }

    fn text(&mut self, title: &str, text: &str) {
        self.show(
            title,
            Widget::Group {
                id: "page".into(),
                label: title.into(),
                children: vec![Widget::Text {
                    id: "text".into(),
                    text: text.into(),
                }],
            },
        );
    }
}

impl Engine for Demo {
    fn open(&mut self, to: &Route) -> Vec<Effect> {
        self.route = Some(to.clone());
        let mut effects = vec![Effect::Unsubscribe(WATCH), Effect::Unsubscribe(BUSY)];
        let at = to.as_str();
        if at == "nodes" {
            effects.push(self.request(Method::Get, "/api/nodes", None));
            effects.push(Effect::Subscribe(Subscription::Stream {
                id: WATCH,
                path: path("/api/watch"),
                query: Vec::new(),
                events: vec!["watch".into()],
                resume: Some("0".into()),
                resume_query: Some("since".into()),
            }));
        } else if at == "busy" {
            let request = match self.request(Method::Get, "/api/busy", None) {
                Effect::Request(request) => request,
                _ => unreachable!(),
            };
            effects.push(Effect::Subscribe(Subscription::Poll {
                id: BUSY,
                request,
                period_ms: 1000,
            }));
            self.text("Busy", "Polling.");
            effects.push(Effect::Redraw);
        } else if at == "events" {
            effects.push(self.request(Method::Get, "/api/events", None));
        } else if let Some(name) = at.strip_prefix("drain/") {
            let body = serde_json::json!({ "node": name }).to_string();
            effects.push(self.request(Method::Post, "/api/drain", Some(body)));
        } else if let Some(name @ ("plain" | "huge" | "latin1")) = at.strip_prefix("show/") {
            effects.push(self.request(Method::Get, &format!("/api/{name}"), None));
        } else if let Some(name) = at.strip_prefix("nodes/") {
            let name = name.to_owned();
            self.text(&name, &format!("Node {name}"));
            effects.push(Effect::Redraw);
        } else {
            self.text("Not found", "No such page.");
            effects.push(Effect::Redraw);
        }
        effects
    }

    fn on_response(&mut self, response: Response) -> Vec<Effect> {
        if response.status == 401 {
            return vec![Effect::SignIn];
        }
        let at = self
            .route
            .as_ref()
            .map(|r| r.as_str().to_owned())
            .unwrap_or_default();
        if at == "nodes" {
            // The stream may have answered first: merge, never drop a node
            // it brought.
            let listed: Vec<(String, String)> =
                serde_json::from_str(&response.body).unwrap_or_default();
            for node in listed {
                self.upsert(node);
            }
            self.show_nodes();
        } else {
            let text = format!("{} {}", response.status, response.body);
            self.text("Answer", &text);
        }
        vec![Effect::Redraw]
    }

    /// Events as clusterd's watch sends them: `event: watch`, no `id:`,
    /// `{"revision": 7, "node": ["n3", "Ready"]}` in the data.
    fn on_event(&mut self, event: StreamEvent) -> Vec<Effect> {
        let Ok(data) = serde_json::from_str::<serde_json::Value>(&event.data) else {
            return Vec::new();
        };
        let mut effects = Vec::new();
        if let Some(revision) = data.get("revision").and_then(serde_json::Value::as_u64) {
            effects.push(Effect::ResumeAt {
                subscription: event.subscription,
                resume: revision.to_string(),
            });
        }
        if let Ok(node) = serde_json::from_value::<(String, String)>(data["node"].clone()) {
            self.upsert(node);
            self.show_nodes();
            effects.push(Effect::Redraw);
        }
        effects
    }

    fn on_intent(&mut self, intent: AppIntent) -> Vec<Effect> {
        match intent {
            AppIntent::Navigate(to) => vec![Effect::Navigate(to)],
            AppIntent::Item(item) => match item.action {
                ItemAction::Activate(name) => Route::new(&format!("nodes/{name}"))
                    .map(|to| vec![Effect::Navigate(to)])
                    .unwrap_or_default(),
                _ => Vec::new(),
            },
            AppIntent::Choice(_) => Vec::new(),
        }
    }

    fn view(&self) -> Option<&View> {
        self.view.as_ref()
    }
}

export_engine!(Demo::default());
