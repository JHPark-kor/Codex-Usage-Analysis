#![cfg_attr(
    all(feature = "desktop", not(debug_assertions)),
    windows_subsystem = "windows"
)]
mod data;
mod login;
use axum::{
    body::Body,
    extract::Path,
    http::{header, HeaderMap, HeaderValue, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use rust_embed::RustEmbed;
use serde_json::{json, Value};
const HOST: &str = "127.0.0.1:4178";

#[derive(RustEmbed)]
#[folder = "../dist/"]
struct Web;

fn allowed(headers: &HeaderMap) -> bool {
    headers.get("host").and_then(|s| s.to_str().ok()) == Some(HOST)
        && headers
            .get("origin")
            .is_none_or(|v| v == "http://127.0.0.1:4178")
        && headers
            .get("sec-fetch-site")
            .is_none_or(|v| v == "same-origin" || v == "none")
}

async fn api(headers: HeaderMap, Path(action): Path<String>) -> Response {
    if !allowed(&headers) || headers.get("x-codex-dashboard").is_none_or(|v| v != "1") {
        return StatusCode::FORBIDDEN.into_response();
    }
    match data::request(&action).await {
        Ok(v) => ([(header::CACHE_CONTROL, "no-store")], Json(v)).into_response(),
        Err(code) => (StatusCode::BAD_REQUEST, Json(json!({"error":code}))).into_response(),
    }
}
async fn file(headers: HeaderMap, uri: Uri) -> Response {
    if !allowed(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let key = match uri.path() {
        "/" => "index.html",
        p => p.trim_start_matches('/'),
    };
    let Some(asset) = Web::get(key) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut resp = Response::new(Body::from(asset.data.into_owned()));
    let h = resp.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime_guess::from_path(key).first_or_octet_stream().as_ref()).unwrap(),
    );
    h.insert(header::CONTENT_SECURITY_POLICY,HeaderValue::from_static(
      "default-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none';connect-src 'self'"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    resp
}
async fn serve() -> std::io::Result<()> {
    let app = Router::new()
        .route("/api/{action}", post(api))
        .fallback(file);
    let listener = tokio::net::TcpListener::bind(HOST).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
}

#[cfg(feature = "desktop")]
fn verifying() -> bool {
    std::env::args().any(|a| a == "--verify-window")
}

#[cfg(feature = "desktop")]
#[tauri::command]
fn verified(app: tauri::AppHandle, ok: bool) {
    if verifying() {
        app.exit(if ok { 0 } else { 4 })
    }
}

#[cfg(feature = "desktop")]
#[tauri::command]
async fn dashboard(action: String) -> Result<Value, String> {
    data::request(&action).await.map_err(str::to_owned)
}
fn main() {
    let web = std::env::args().any(|a| a == "--web");
    if web || !cfg!(feature = "desktop") {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .worker_threads(2)
            .build()
            .unwrap();
        if rt.block_on(serve()).is_err() {
            std::process::exit(1)
        }
        return;
    }
    #[cfg(feature = "desktop")]
    tauri::Builder::default()
        .setup(|app| {
            use std::time::Duration;
            use tauri::Manager;
            let window = app.get_webview_window("main").ok_or("main window")?;
            if !verifying() {
                window.show()?;
            } else {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(55));
                    handle.exit(5);
                });
            }
            Ok(())
        })
        .on_page_load(|window, _| {
            if verifying() {
                // Exercise WebView2, the packaged JS bundle and real IPC, without opening a visible window.
                let _ = window.eval(
                    r#"if(!window.martSmoke){window.martSmoke=setInterval(async ()=>{
           if(document.querySelector('main h2') && document.querySelector('main table tbody tr')){
             clearInterval(window.martSmoke);
             const ok=!!document.querySelector('main [role="img"] svg')
                 && !document.querySelector('[role="alert"]')
                  && document.querySelectorAll('nav button').length===4
                  && !!document.querySelector('[data-testid="trace-status"]');
             await window.__TAURI_INTERNALS__.invoke('verified',{ok});
           }
          },850)}"#,
                );
            }
        })
        .invoke_handler(tauri::generate_handler![dashboard, verified])
        .run(tauri::generate_context!())
        .expect("Unable to start the desktop dashboard");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_only() {
        let mut h = HeaderMap::new();
        assert!(!allowed(&h));
        h.insert("host", HOST.parse().unwrap());
        assert!(allowed(&h));
        h.insert("origin", "https://example.invalid".parse().unwrap());
        assert!(!allowed(&h));
    }
}
