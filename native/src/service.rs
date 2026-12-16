use crate::{LOST, LabResult, REPLY, backup, library, local_port, model, search, store::*};
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::State,
    http::{HeaderMap, Method, Request, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::{Value as V, json};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        mpsc::{self, Receiver, Sender},
    },
    time::Duration,
};
#[cfg(windows)]
use windows::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    UI::WindowsAndMessaging::PostMessageW,
};

pub struct App {
    pub root: PathBuf,
    dist: PathBuf,
    ticket: Mutex<Option<String>>,
    cookie: String,
    pub backups: Mutex<backup::Backups>,
    pub library: Mutex<()>,
    pub profiles: Mutex<()>,
}
pub struct Service {
    #[cfg(windows)]
    dictation: Option<crate::dictation::Session>,
    #[cfg(windows)]
    speech_profile: PathBuf,
    runtime: Option<tokio::runtime::Runtime>,
    tx: Sender<String>,
    pub replies: Receiver<String>,
    hwnd: usize,
    ticket: String,
    stop: Option<tokio::sync::oneshot::Sender<()>>,
}
#[cfg(unix)]
use crate::unix::{Window as HWND, wake};
#[cfg(windows)]
fn wake(window: usize, msg: u32) {
    unsafe {
        let _ = PostMessageW(Some(HWND(window as _)), msg, WPARAM(0), LPARAM(0));
    }
}
impl Service {
    pub fn start(hwnd: HWND, app: &Path, profile: &Path) -> LabResult<Self> {
        let addr = std::net::TcpListener::bind(("127.0.0.1", local_port()))
            .map_err(|_| "实验版的本地端口已占用。")?;
        addr.set_nonblocking(true)?;
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()?;
        let guard = runtime.enter();
        let listener = tokio::net::TcpListener::from_std(addr)?;
        drop(guard);
        let (tx, replies) = mpsc::channel();
        let window = hwnd.0 as usize;
        let ticket = random();
        let root = profile.join("Library");
        std::fs::create_dir_all(&root)?;
        #[cfg(windows)]
        let speech_profile = root.clone();
        let svc = Arc::new(App {
            backups: Mutex::new(backup::Backups::new(root.join("Backups"))?),
            root,
            dist: app.join("app/dist"),
            ticket: Mutex::new(Some(ticket.clone())),
            cookie: format!("ai4u_native={}", random()),
            library: Mutex::new(()),
            profiles: Mutex::new(()),
        });
        let (stop, done) = tokio::sync::oneshot::channel();
        runtime.spawn(async move {
            let app = Router::new().fallback(serve).with_state(svc);
            if axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = done.await;
                })
                .await
                .is_err()
            {
                wake(window, LOST);
            }
        });
        Ok(Self {
            #[cfg(windows)]
            dictation: None,
            #[cfg(windows)]
            speech_profile,
            runtime: Some(runtime),
            tx,
            replies,
            hwnd: window,
            ticket,
            stop: Some(stop),
        })
    }
    pub fn ticket(&mut self) -> LabResult<String> {
        Ok(std::mem::take(&mut self.ticket))
    }
    #[cfg(windows)]
    pub fn start_dictation(&mut self, id: u64, online: bool, choice: V) -> bool {
        if self.dictation.as_ref().is_some_and(|s| !s.finished()) { return false; }
        let (tx, window) = (self.tx.clone(), self.hwnd);
        let provider = if online {
            let Some(runtime) = self.runtime.as_ref() else { return false; };
            Some((self.speech_profile.clone(), runtime.handle().clone(), choice))
        } else { None };
        self.dictation = crate::dictation::Session::start(id, provider, move |state, text| {
            let reply = json!({"id":id,"voiceTyping":{"state":state,"text":text}});
            if tx.send(reply.to_string()).is_ok() { wake(window, REPLY); }
        });
        self.dictation.is_some()
    }
    #[cfg(windows)]
    pub fn stop_dictation(&self, id: Option<u64>, cancel: bool) {
        if let Some(s) = &self.dictation {
            if id.is_none_or(|id| id == s.id) { s.stop(cancel); }
        }
    }
    pub fn bind(&self, request: &V) -> bool {
        let Some(rt) = self.runtime.as_ref() else {
            return false;
        };
        let request = request.clone();
        let tx = self.tx.clone();
        let w = self.hwnd;
        rt.spawn_blocking(move || {
            let reply = json!({"id":request["id"],"token":bind(&request).ok()});
            if tx.send(reply.to_string()).is_ok() {
                wake(w, REPLY)
            }
        });
        true
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        #[cfg(windows)]
        self.stop_dictation(None, true);
        if let Some(tx) = self.stop.take() {
            let _ = tx.send(());
        }
        if let Some(rt) = self.runtime.take() {
            rt.shutdown_timeout(Duration::from_secs(3))
        }
    }
}
pub fn response(data: impl Into<Body>, mime: &str) -> Response {
    Response::builder()
        .header("content-type", mime)
        .body(data.into())
        .unwrap()
}
pub fn json_response(v: V) -> Response {
    response(v.to_string(), "application/json; charset=utf-8")
}
pub fn error(code: StatusCode, reason: &str) -> Response {
    let mut r = json_response(json!({"error":reason}));
    *r.status_mut() = code;
    r
}
fn header<'a>(h: &'a HeaderMap, key: &str) -> &'a str {
    h.get(key).and_then(|s| s.to_str().ok()).unwrap_or("")
}
fn denied() -> Response {
    error(StatusCode::FORBIDDEN, "请从 Rust Native 阅读器启动。")
}
async fn serve(State(state): State<Arc<App>>, request: Request<Body>) -> Response {
    let mut resp = match dispatch(state, request).await {
        Ok(r) => r,
        Err(s) => error(StatusCode::BAD_REQUEST, &s),
    };
    let h = resp.headers_mut();
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert("x-frame-options", "DENY".parse().unwrap());
    h.entry("cache-control")
        .or_insert("no-store".parse().unwrap());
    h.insert("content-security-policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob: https:; font-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'self'; frame-ancestors 'none'; form-action 'self'".parse().unwrap());
    resp
}
async fn dispatch(app: Arc<App>, request: Request<Body>) -> Res<Response> {
    let (parts, body) = request.into_parts();
    let h = &parts.headers;
    let post = parts.method == Method::POST;
    let path = parts.uri.path();
    let host = format!("127.0.0.1:{}", local_port());
    if header(h, "host") != host
        || (post || h.contains_key("origin")) && header(h, "origin") != format!("http://{host}")
        || header(h, "sec-fetch-site") == "cross-site"
        || (!post && parts.method != Method::GET)
    {
        return Ok(denied());
    }
    if !post && path == "/open" {
        return Ok(response(
            r#"<!doctype html><meta charset=utf-8><title>AI4Understanding</title><body><script src="/__local/connect.js"></script></body>"#,
            "text/html",
        ));
    }
    if !post && path == "/__local/connect.js" {
        return Ok(response(
            r#"(async()=>{const t=location.hash.slice(1);history.replaceState(null,'','/open');try{const r=await fetch('/__local/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(t)});if(!r.ok)throw Error();location.replace('/')}catch{document.body.textContent='无法建立本机阅读会话，请重新打开实验版。'}})()"#,
            "text/javascript; charset=utf-8",
        ));
    }
    let auth = header(h, "cookie")
        .split(';')
        .any(|s| s.trim() == app.cookie);
    if !auth && !(post && path == "/__local/session") {
        return Ok(denied());
    }
    if !post {
        return match path {
            "/__local/bridge.js" => Ok(response(bridge_source(), "text/javascript; charset=utf-8")),
            "/api/health" => Ok(json_response(
                json!({"app":"margin-chat","version":env!("CARGO_PKG_VERSION"),"instanceId":null}),
            )),
            "/api/settings" | "/api/inquiry/web-settings" => {
                Ok(json_response(model::profile(&app, path, V::Null)?))
            }
            _ => asset(&app.dist, path).await,
        };
    }
    if path == "/__local/annotations/export" {
        if header(h, "content-type") != "application/octet-stream" {
            return Ok(denied());
        }
        let bytes = to_bytes(body, MAX_FILE as usize + 32 * 1024 * 1024)
            .await.map_err(|_| "请求过大或已中断。")?;
        return tokio::task::spawn_blocking(move || {
            crate::annotation_export::save(&app.root, &bytes).map(json_response)
        }).await.map_err(|_| "保存任务失败。")?;
    }
    if !header(h, "content-type").starts_with("application/json") {
        return Ok(denied());
    }
    let limit = match path {
        "/__local/session" => 256,
        "/__local/store/backups.append" => 360_000,
        "/__local/store/backups.begin"
        | "/__local/store/backups.write"
        | "/__local/store/backups.baseline"
        | "/__local/store/wiki.importHistory" => 380_000_000,
        "/api/chat" | "/api/experiment/reply" | "/api/inquiry/compose" => 24_000_000,
        "/__local/linked" => 550_000,
        _ => 12_000_000,
    };
    let data = to_bytes(body, limit)
        .await
        .map_err(|_| "请求过大或已中断。")?;
    let value = parse(&data)?;
    drop(data);
    if path == "/__local/session" {
        let mut ticket = app.ticket.lock().unwrap();
        if ticket.as_deref() != value.as_str() || ticket.is_none() {
            return Ok(denied());
        }
        ticket.take();
        let mut r = json_response(json!({"ok":true}));
        r.headers_mut().insert(
            "set-cookie",
            format!("{}; Path=/; HttpOnly; SameSite=Strict", app.cookie)
                .parse()
                .unwrap(),
        );
        return Ok(r);
    }
    if path == "/__local/linked" {
        let (bytes, issue) = tokio::task::spawn_blocking(move || linked(&app.root, &value))
            .await
            .map_err(|_| "文件读取失败。")??;
        let mut r = response(bytes, "application/octet-stream");
        if !issue.is_empty() {
            r.headers_mut()
                .insert("x-file-issue", issue.parse().unwrap());
        }
        return Ok(r);
    }
    if let Some(method) = path.strip_prefix("/__local/store/") {
        let op = method.to_owned();
        return tokio::task::spawn_blocking(move || {
            let result = if let Some(action) = op.strip_prefix("backups.") {
                app.backups.lock().unwrap().apply(action, value)?
            } else {
                let _serial = app.library.lock().unwrap();
                library::apply(&app.root, &op, value)?
            };
            if op == "backups.read" {
                match result {
                    V::String(s) => Ok(response(s, "text/plain; charset=utf-8")),
                    _ => Err("备份无法读取。".into()),
                }
            } else {
                Ok(json_response(result))
            }
        })
        .await
        .map_err(|_| "保存任务失败。")?;
    }
    match path {
        "/api/chat" | "/api/translate" | "/api/inquiry/compose" | "/api/experiment/reply" => {
            model::chat(&app, path, value)
        }
        "/api/inquiry/search" | "/api/inquiry/pdf" | "/api/inquiry/web-check" => {
            search::route(&app, path, value).await
        }
        "/api/models" => model::discover(&app, value).await.map(json_response),
        "/api/settings"
        | "/api/profiles"
        | "/api/profiles/select"
        | "/api/profiles/delete"
        | "/api/inquiry/web-settings" => model::profile(&app, path, value).map(json_response),
        _ => Ok(StatusCode::NOT_FOUND.into_response()),
    }
}
async fn asset(root: &Path, path: &str) -> Res<Response> {
    let name = if path == "/" {
        "index.html"
    } else {
        &path[1..]
    };
    if !name.split('/').all(|w| {
        !w.is_empty()
            && !w.starts_with('.')
            && w.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    }) {
        return Ok(denied());
    }
    let f = root.join(name);
    let mime = match f.extension().and_then(|s| s.to_str()).unwrap_or("") {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css",
        "html" => "text/html; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    };
    let Ok(data) = tokio::fs::read(f).await else {
        return Ok(StatusCode::NOT_FOUND.into_response());
    };
    if name == "index.html" {
        let html = String::from_utf8(data).map_err(|_| "页面资源无效。")?;
        Ok(response(
            html.replacen(
                "<head>",
                r#"<head><script src="/__local/bridge.js"></script>"#,
                1,
            ),
            mime,
        ))
    } else {
        let mut r = response(data, mime);
        r.headers_mut()
            .insert("cache-control", "private, max-age=3600".parse().unwrap());
        Ok(r)
    }
}

fn bridge_source() -> String {
    let source = include_str!("../bridge.js");
    #[cfg(unix)]
    return source.replace("__AI4U_PROOF__", crate::unix::proof());
    #[cfg(windows)]
    source.to_owned()
}
