// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): a casca minima em Tauri 2. Faz o mesmo que a do Electron
// (spikes/desktop-shell/electron/main.cjs): abre a URL do daemon (pelo proxy do driver), registra o
// atalho global Ctrl+Alt+K, aceleradores de menu, bandeja, e fica na bandeja ao fechar a janela. Conta
// ao driver (OT_SPIKE_CTRL) o que acontece e recebe dele os comandos hide, show, close, rect e quit.
// Sem crates de HTTP: o canal com o driver e um TcpStream cru, para o binario medido ser so o Tauri.
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn esc(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' | '\r' | '\t' => out.push(' '),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

/// One HTTP/1.1 call over a bare socket (`Connection: close`), the answer body or an empty string.
fn http(method: &str, base: &str, path: &str, body: &str, timeout: u64) -> String {
    let hostport = base.trim_start_matches("http://").trim_end_matches('/');
    let Ok(mut stream) = TcpStream::connect(hostport) else {
        return String::new();
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(timeout)));
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {hostport}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return String::new();
    }
    let mut raw = String::new();
    let _ = stream.read_to_string(&mut raw);
    raw.split_once("\r\n\r\n").map(|(_, rest)| rest.trim().to_string()).unwrap_or_default()
}

/// `fields` is the inside of a JSON object, already escaped: `"ev":"menu","id":"ctrl+n"`.
fn report(fields: &str) {
    let base = env("OT_SPIKE_CTRL", "");
    if base.is_empty() {
        return;
    }
    let body = format!("{{\"source\":\"shell\",\"shell\":\"tauri\",\"t\":{},{}}}", now_ms(), fields);
    http("POST", &base, "/event", &body, 5);
}

fn report_rect(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (Ok(position), Ok(size), Ok(scale)) =
        (window.inner_position(), window.inner_size(), window.scale_factor())
    else {
        report("\"ev\":\"rect\",\"error\":\"no geometry\"");
        return;
    };
    report(&format!(
        "\"ev\":\"rect\",\"x\":{},\"y\":{},\"w\":{},\"h\":{},\"scale\":{}",
        position.x, position.y, size.width, size.height, scale
    ));
}

fn execute(app: &AppHandle, command: &str) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    match command {
        "hide" => {
            let _ = window.hide();
            report(&format!("\"ev\":\"hidden\",\"visible\":{}", window.is_visible().unwrap_or(true)));
        }
        "show" => {
            let _ = window.show();
            let _ = window.set_focus();
            report(&format!("\"ev\":\"shown\",\"visible\":{}", window.is_visible().unwrap_or(false)));
        }
        "close" => {
            let _ = window.close();
        }
        "rect" => report_rect(app),
        "quit" => {
            report("\"ev\":\"quit\"");
            app.exit(0);
        }
        _ => {}
    }
}

fn poll_commands(app: AppHandle) {
    let base = env("OT_SPIKE_CTRL", "");
    if base.is_empty() {
        return;
    }
    let mut last: u64 = 0;
    loop {
        let text = http("GET", &base, &format!("/cmd?after={last}"), "", 40);
        if text.is_empty() {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        }
        let mut parts = text.split_whitespace();
        let n = parts.next().and_then(|n| n.parse::<u64>().ok());
        let command = parts.next().unwrap_or("");
        if let Some(n) = n {
            last = n;
            execute(&app, command);
        }
    }
}

fn main() {
    let url = env("OT_SPIKE_URL", "");
    let phase = env("OT_SPIKE_PHASE", "keys");
    let width: f64 = env("OT_SPIKE_W", "1024").parse().unwrap_or(1024.0);
    let height: f64 = env("OT_SPIKE_H", "700").parse().unwrap_or(700.0);
    if url.is_empty() {
        eprintln!("OT_SPIKE_URL is required");
        std::process::exit(2);
    }
    let keys = phase == "keys";
    let ctrl_alt_k = || Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyK);

    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &ctrl_alt_k() && event.state() == ShortcutState::Pressed {
                        let visible = app
                            .get_webview_window("main")
                            .and_then(|w| w.is_visible().ok())
                            .unwrap_or(false);
                        report(&format!("\"ev\":\"global\",\"id\":\"ctrl+alt+k\",\"visible\":{visible}"));
                    }
                })
                .build(),
        )
        .on_menu_event(|app, event| {
            let id = event.id().0.as_str();
            match id {
                "tray-show" => {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
                "tray-quit" | "quit" => {
                    report("\"ev\":\"quit\"");
                    app.exit(0);
                }
                other => report(&format!("\"ev\":\"menu\",\"id\":\"{}\"", esc(other))),
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let parsed: tauri::Url = url.parse().expect("OT_SPIKE_URL is not a URL");
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed))
                .title("OTheater spike")
                .inner_size(width, height)
                .theme(Some(Theme::Light))
                .on_page_load(|webview, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        report("\"ev\":\"ready\"");
                        report_rect(webview.app_handle());
                    }
                });
            if keys {
                let item = |id: &str, label: &str, accel: &str| {
                    MenuItem::with_id(app, id, label, true, Some(accel))
                };
                let n = item("ctrl+n", "New", "Ctrl+N")?;
                let w = item("ctrl+w", "Close tab", "Ctrl+W")?;
                let t = item("ctrl+t", "Tab", "Ctrl+T")?;
                let tab = item("ctrl+tab", "Next tab", "Ctrl+Tab")?;
                let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
                let submenu = Submenu::with_items(app, "Spike", true, &[&n, &w, &t, &tab, &quit])?;
                builder = builder.menu(Menu::with_items(app, &[&submenu])?);
            } else {
                builder = builder.decorations(false).position(0.0, 0.0).always_on_top(true);
            }
            let window = builder.build()?;

            let hider = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = hider.hide();
                    report(&format!(
                        "\"ev\":\"closed-to-tray\",\"visible\":{}",
                        hider.is_visible().unwrap_or(false)
                    ));
                }
            });

            let tray_result = (|| -> tauri::Result<()> {
                let show = MenuItem::with_id(app, "tray-show", "Show", true, None::<&str>)?;
                let quit = MenuItem::with_id(app, "tray-quit", "Quit", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&show, &quit])?;
                let icon = app.default_window_icon().cloned().expect("the icons come from `tauri icon`");
                TrayIconBuilder::with_id("spike")
                    .icon(icon)
                    .tooltip("OTheater spike")
                    .menu(&menu)
                    .build(app)?;
                Ok(())
            })();
            match tray_result {
                Ok(()) => report("\"ev\":\"tray\",\"status\":\"created\""),
                Err(error) => report(&format!(
                    "\"ev\":\"tray\",\"status\":\"error\",\"error\":\"{}\"",
                    esc(&error.to_string())
                )),
            }

            if keys {
                match app.global_shortcut().register(ctrl_alt_k()) {
                    Ok(()) => report("\"ev\":\"registered\",\"id\":\"ctrl+alt+k\",\"ok\":true"),
                    Err(error) => report(&format!(
                        "\"ev\":\"registered\",\"id\":\"ctrl+alt+k\",\"ok\":false,\"error\":\"{}\"",
                        esc(&error.to_string())
                    )),
                }
            }

            report(&format!(
                "\"ev\":\"started\",\"pid\":{},\"version\":\"{}\",\"webview\":\"{}\",\"platform\":\"{}\",\"sessionType\":\"{}\"",
                std::process::id(),
                esc(tauri::VERSION),
                esc(&tauri::webview_version().unwrap_or_default()),
                std::env::consts::OS,
                esc(&env("XDG_SESSION_TYPE", ""))
            ));
            std::thread::spawn(move || poll_commands(handle));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the spike shell");

    app.run(|_app, event| {
        // Stays alive in the tray when the last window closes; `app.exit(0)` carries a code.
        if let RunEvent::ExitRequested { api, code, .. } = event {
            if code.is_none() {
                api.prevent_exit();
            }
        }
    });
}
