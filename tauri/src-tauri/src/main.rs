// XTravel Light — Tauri spike: same web UI, Rust engine instead of Electron.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

const API_BASE: &str = "https://xtravel.rf.gd/app-api/v1/index.php";
const UA: &str = "XTravelLight/1.0 (Windows)";

struct Jar {
    cookie: Mutex<Option<(String, Instant)>>,
}

#[derive(Deserialize)]
struct ApiReq {
    #[serde(default)]
    params: String,
    #[serde(default = "default_method")]
    method: String,
    #[serde(default)]
    body: Option<Value>,
    #[serde(default)]
    token: Option<String>,
}

fn default_method() -> String { "GET".to_string() }

#[derive(Serialize)]
struct ApiRes {
    status: u16,
    data: Value,
}

fn solve(html: &str) -> Option<String> {
    let start = html.find("a=toNumbers(\"")?;
    let rest = &html[start..];
    let grab = |key: &str| -> Option<String> {
        let k = format!("{}=toNumbers(\"", key);
        let i = rest.find(&k)? + k.len();
        let j = rest[i..].find('"')?;
        Some(rest[i..i + j].to_string())
    };
    let a = grab("a")?;
    let b = grab("b")?;
    let c = grab("c")?;
    use aes::cipher::{BlockDecryptMut, KeyIvInit};
    type Dec = cbc::Decryptor<aes::Aes128>;
    let key = hex::decode(a).ok()?;
    let iv = hex::decode(b).ok()?;
    let data = hex::decode(c).ok()?;
    let mut buf = data.clone();
    let dec = Dec::new_from_slices(&key, &iv).ok()?;
    let out = dec.decrypt_padded_mut::<aes::cipher::block_padding::NoPadding>(&mut buf).ok()?;
    Some(hex::encode(out))
}

fn request(url: &str, method: &str, body: Option<&Value>, token: Option<&str>, cookie: Option<&str>) -> Result<(u16, String), String> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(UA)
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = match method {
        "POST" => client.post(url),
        _ => client.get(url),
    };
    req = req.header("Accept", "application/json");
    if let Some(t) = token { req = req.header("Authorization", format!("Bearer {}", t)); }
    if let Some(c) = cookie { req = req.header("Cookie", format!("__test={}", c)); }
    if let Some(b) = body { req = req.json(b); }
    let res = req.send().map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let text = res.text().map_err(|e| e.to_string())?;
    Ok((status, text))
}

fn call_api(req: ApiReq, jar: &Jar) -> Result<ApiRes, String> {
    let mut cookie = {
        let g = jar.cookie.lock().unwrap();
        match &*g {
            Some((c, at)) if at.elapsed() < Duration::from_secs(6 * 3600) => Some(c.clone()),
            _ => None,
        }
    };
    let url = |c: &Option<String>| -> String {
        let mut u = format!("{}{}{}", API_BASE, if req.params.is_empty() { "?" } else { "?" }, req.params);
        if c.is_some() { u.push_str(if req.params.is_empty() { "i=1" } else { "&i=1" }); }
        u
    };
    let mut res = request(&url(&cookie), &req.method, req.body.as_ref(), req.token.as_deref(), cookie.as_deref())?;
    if res.1.contains("toNumbers") && res.1.contains("__test=") {
        if let Some(c) = solve(&res.1) {
            jar.cookie.lock().unwrap().replace((c.clone(), Instant::now()));
            cookie = Some(c);
            res = request(&url(&cookie), &req.method, req.body.as_ref(), req.token.as_deref(), cookie.as_deref())?;
        }
    }
    let data: Value = serde_json::from_str(&res.1).unwrap_or_else(|_| serde_json::json!({"error":"bad_response","message":"رد غير متوقع من الخادم.","raw":res.1.chars().take(200).collect::<String>()}));
    Ok(ApiRes { status: res.0, data })
}

#[tauri::command]
fn api_call(req: ApiReq, jar: State<Jar>) -> Result<ApiRes, String> {
    call_api(req, &jar)
}

#[derive(Deserialize)]
struct MediaReq { url: String, token: Option<String> }

#[tauri::command]
fn media_get(req: MediaReq, jar: State<Jar>) -> Result<Value, String> {
    if !req.url.starts_with("/media.php") { return Ok(serde_json::json!({"ok": false, "error": "bad_url"})); }
    let full = format!("https://xtravel.rf.gd{}", req.url);
    let mut res = request(&full, "GET", None, req.token.as_deref(), None)?;
    if res.1.contains("toNumbers") {
        if let Some(c) = solve(&res.1) {
            jar.cookie.lock().unwrap().replace((c.clone(), Instant::now()));
            res = request(&full, "GET", None, req.token.as_deref(), Some(&c))?;
        }
    }
    if res.0 != 200 { return Ok(serde_json::json!({"ok": false, "error": format!("status_{}", res.0)})); }
    let bytes = res.1.into_bytes();
    let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes);
    Ok(serde_json::json!({"ok": true, "dataUrl": format!("data:image/jpeg;base64,{}", b64)}))
}

#[tauri::command]
fn app_info() -> Value {
    serde_json::json!({"version": env!("CARGO_PKG_VERSION"), "api": API_BASE, "platform": std::env::consts::OS, "engine": "tauri"})
}

#[tauri::command]
fn open_external(url: String) {
    #[cfg(target_os = "windows")]
    { let _ = std::process::Command::new("cmd").args(["/C", "start", "", &url]).spawn(); }
    #[cfg(not(target_os = "windows"))]
    { let _ = std::process::Command::new("xdg-open").arg(&url).spawn(); }
}

fn session_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    use tauri::Manager;
    let mut p = app.path().app_data_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let _ = std::fs::create_dir_all(&p);
    p.push("session.json");
    p
}

#[tauri::command]
fn session_get(app: tauri::AppHandle) -> Option<Value> {
    let p = session_path(&app);
    let txt = std::fs::read_to_string(p).ok()?;
    serde_json::from_str(&txt).ok()
}

#[tauri::command]
fn session_set(app: tauri::AppHandle, data: Value) -> bool {
    let p = session_path(&app);
    std::fs::write(p, data.to_string()).is_ok()
}

#[tauri::command]
fn session_clear(app: tauri::AppHandle) -> bool {
    let _ = std::fs::remove_file(session_path(&app));
    true
}

fn main() {
    tauri::Builder::default()
        .manage(Jar { cookie: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![api_call, media_get, app_info, open_external, session_get, session_set, session_clear])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
