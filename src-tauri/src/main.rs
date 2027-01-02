#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

const SERVER_PORT: u16 = 3000;
const SERVER_URL: &str = "http://localhost:3000";
const APP_TITLE: &str = "游戏王AI制卡器";

struct BackendState {
    child: Mutex<Option<CommandChild>>,
    quitting: AtomicBool,
}

impl Default for BackendState {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            quitting: AtomicBool::new(false),
        }
    }
}

impl BackendState {
    fn kill_backend(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(child) = guard.take() {
                let _ = child.kill();
            }
        }
    }
}

impl Drop for BackendState {
    fn drop(&mut self) {
        self.kill_backend();
    }
}

fn tauri_log(msg: &str) {
    let line = format!("[tauri] {}
", msg);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(std::env::temp_dir().join("yugioh-tauri.log")) {
        let _ = f.write_all(line.as_bytes());
    }
    eprintln!("{}", line.trim_end());
}

fn wait_for_server(timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if TcpStream::connect(("127.0.0.1", SERVER_PORT)).is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    false
}

fn spawn_backend(app: &tauri::App) -> Result<CommandChild, String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let app_dir = resource_dir.join("app");
    let server_js = app_dir.join("dist").join("web").join("server.js");
    if !server_js.exists() {
        return Err(format!("找不到后端服务脚本: {}", server_js.display()));
    }

    let (mut rx, child) = app
        .shell()
        .sidecar("node")
        .map_err(|e| e.to_string())?
        .arg("dist/web/server.js")
        .current_dir(app_dir)
        .env("PORT", SERVER_PORT.to_string())
        .spawn()
        .map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => {
                    let text = String::from_utf8_lossy(&line);
                    tauri_log(text.trim_end());
                }
                CommandEvent::Terminated(payload) => {
                    tauri_log(&format!("node sidecar exited: {:?}", payload.code));
                }
                _ => {}
            }
        }
    });

    Ok(child)
}

fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::External(SERVER_URL.parse().expect("valid server url")),
    )
    .title(APP_TITLE)
    .inner_size(1280.0, 800.0)
    .min_inner_size(1024.0, 600.0)
    .visible(false)
    .on_navigation(move |url| {
        let host = url.host_str().unwrap_or("");
        if host == "localhost" || host == "127.0.0.1" || host == "tauri.localhost" {
            return true;
        }
        match url.scheme() {
            "http" | "https" => {
                let _ = open::that(url.as_str());
                false
            }
            "about" | "blob" | "data" | "tauri" => true,
            _ => false,
        }
    })
    .build()?;

    let close_handle = app.handle().clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            let quitting = close_handle
                .state::<BackendState>()
                .quitting
                .load(Ordering::SeqCst);
            if quitting {
                return;
            }
            api.prevent_close();
            if let Some(win) = close_handle.get_webview_window("main") {
                let _ = win.eval(
                    "if (typeof window.__tauriRequestExit === 'function') { window.__tauriRequestExit(); }",
                );
            }
        }
    });

    window.show()?;
    Ok(())
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    if let Some(state) = app.try_state::<BackendState>() {
        state.quitting.store(true, Ordering::SeqCst);
        state.kill_backend();
    }
    app.exit(0);
}

#[tauri::command]
fn minimize_window(window: tauri::WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn open_external(url: String) {
    let _ = open::that(url);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(BackendState::default())
        .invoke_handler(tauri::generate_handler![
            exit_app,
            minimize_window,
            open_external
        ])
        .setup(|app| {
            match spawn_backend(app) {
                Ok(child) => {
                    tauri_log("后端 sidecar 已启动");
                    if let Some(state) = app.try_state::<BackendState>() {
                        *state.child.lock().unwrap() = Some(child);
                    }
                }
                Err(err) => tauri_log(&format!("后端启动失败: {}", err)),
            }

            if wait_for_server(Duration::from_secs(20)) {
                tauri_log("后端服务已就绪");
            } else {
                tauri_log("等待后端服务超时，仍尝试加载页面");
            }

            create_main_window(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<BackendState>() {
                    state.quitting.store(true, Ordering::SeqCst);
                    state.kill_backend();
                }
            }
        });
}
