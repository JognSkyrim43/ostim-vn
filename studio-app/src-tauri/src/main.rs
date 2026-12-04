// OStim VN Studio: the window (Tauri) over the local server (osv_studio::server).
//   OStimVNStudio.exe                     the app (portable; run it from MO2 for the best results)
//   OStimVNStudio.exe --serve [--port N]  the server only, no window (tests, a browser)
//   --repo <dir>                          dev mode on that checkout (found by itself when the exe is inside one)
//   --state <dir>                         the app's own folder instead of %LOCALAPPDATA%\OStimVN Studio
//   OStimVNStudio.exe --mcp               MCP over stdio for AI apps that only start a command: passed on to the running
//                                         app's /mcp endpoint (mcp.rs); without the app, the tools say to open it first
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use osv_studio::layout::{find_repo, Layout};
use osv_studio::server::{self, App, Hooks};
use osv_studio::settings::DevConfig;
use osv_studio::{assets, platform};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

const WEBVIEW2_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

struct Args {
    serve: bool,
    mcp: bool,
    port: u16,
    repo: Option<PathBuf>,
    state: Option<PathBuf>,
}

fn args() -> Args {
    let mut a = Args { serve: false, mcp: false, port: 8777, repo: None, state: None };
    let mut it = std::env::args().skip(1);
    while let Some(x) = it.next() {
        match x.as_str() {
            "--serve" => a.serve = true,
            "--mcp" => a.mcp = true,
            "--port" => a.port = it.next().and_then(|p| p.parse().ok()).unwrap_or(8777),
            "--repo" => a.repo = it.next().map(PathBuf::from),
            "--state" => a.state = it.next().map(PathBuf::from),
            _ => {}
        }
    }
    a
}

#[cfg(windows)]
fn attach_console() {
    // a windows-subsystem exe has no console: borrow the one it was started from, for --serve's output
    unsafe {
        windows_sys::Win32::System::Console::AttachConsole(windows_sys::Win32::System::Console::ATTACH_PARENT_PROCESS);
    }
}
#[cfg(not(windows))]
fn attach_console() {}

fn fail(msg: &str) -> ! {
    platform::show_message("OStim VN Studio", msg, false);
    eprintln!("{msg}");
    std::process::exit(1);
}

fn layout(a: &Args) -> (Layout, Option<DevConfig>) {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    if let Some(repo) = a.repo.clone().or_else(|| exe_dir.as_deref().and_then(find_repo)) {
        let mut l = Layout::dev(&repo);
        if let Some(s) = &a.state {
            l.state = s.clone();
        }
        let cfg = DevConfig::read(&repo);
        return (l, Some(cfg));
    }
    // never next to the exe: run from MO2 that is inside Data, where writes go to MO2's overwrite folder
    let state = a.state.clone().or_else(|| dirs::data_local_dir().map(|d| d.join("OStimVN Studio"))).unwrap_or_else(|| fail("No folder for the app's files (%LOCALAPPDATA%)."));
    let bundle = assets::unpack(&state).unwrap_or_else(|e| fail(&format!("Could not unpack the Studio's files into {}: {e}", state.display())));
    let docs = dirs::document_dir().or_else(dirs::home_dir).unwrap_or_else(|| state.clone());
    (Layout::portable(&bundle, &state, &docs), None)
}

struct WindowHooks(Arc<OnceLock<tauri::AppHandle>>);

impl Hooks for WindowHooks {
    fn pick_folder(&self) -> Option<PathBuf> {
        use tauri_plugin_dialog::DialogExt;
        let h = self.0.get()?;
        h.dialog().file().set_title("Pick a folder").blocking_pick_folder()?.into_path().ok()
    }
    fn open_path(&self, path: &Path) -> bool {
        use tauri_plugin_opener::OpenerExt;
        let Some(h) = self.0.get() else { return false };
        h.opener().open_path(path.to_string_lossy(), None::<&str>).is_ok()
    }
}

/// `--mcp`: the state folder the running app uses (its port is in `<state>/server.json`) and the tools' manifest.
fn mcp_proxy(a: &Args) -> ! {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    let repo = a.repo.clone().or_else(|| exe_dir.as_deref().and_then(find_repo));
    let state = a.state.clone().or_else(|| repo.as_ref().map(|r| Layout::dev(r).state)).or_else(|| dirs::data_local_dir().map(|d| d.join("OStimVN Studio")));
    let Some(state) = state else { std::process::exit(1) };
    const MANIFEST: &str = "view/dev/studio/js/mcp/manifest.json";
    let manifest = match &repo {
        Some(r) => std::fs::read(r.join(MANIFEST)).ok(),
        None => assets::file(MANIFEST).map(<[u8]>::to_vec),
    }
    .and_then(|b| serde_json::from_slice(&b).ok())
    .unwrap_or(serde_json::Value::Null);
    osv_studio::mcp::stdio_proxy(&state, manifest);
    std::process::exit(0)
}

fn main() {
    let a = args();
    if a.mcp {
        mcp_proxy(&a);
    }
    if a.serve {
        attach_console();
    } else if platform::webview2_version().is_none() {
        let msg = "OStim VN Studio needs the Microsoft Edge WebView2 Runtime, which Windows 10 and 11 normally have.\n\nIt is not installed on this PC. Open the download page now? (Get the \"Evergreen Bootstrapper\", run it, then start the Studio again.)";
        if platform::show_message("OStim VN Studio: WebView2 is missing", msg, true) {
            platform::open_url(WEBVIEW2_URL);
        }
        std::process::exit(1);
    }
    let (layout, dev) = layout(&a);
    let _ = std::fs::create_dir_all(&layout.state);
    let handle: Arc<OnceLock<tauri::AppHandle>> = Arc::new(OnceLock::new());
    let env = platform::detect();
    let app = App::new(layout, env, dev, Box::new(WindowHooks(handle.clone())));
    let listener = server::bind(a.port).unwrap_or_else(|e| fail(&format!("Could not open a local port: {e}")));
    let port = listener.local_addr().map(|x| x.port()).unwrap_or(a.port);
    app.port.store(port, std::sync::atomic::Ordering::Relaxed);
    // where `OStimVNStudio --mcp` finds this app (the port is another one when 8777 is taken)
    let _ = std::fs::write(app.layout.state.join("server.json"), serde_json::json!({ "port": port, "pid": std::process::id() }).to_string());
    let base = format!("http://127.0.0.1:{port}");
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("tokio");
    let srv = app.clone();
    let server_thread = std::thread::spawn(move || {
        rt.block_on(async move {
            let l = tokio::net::TcpListener::from_std(listener).expect("listener");
            if let Err(e) = server::serve(srv, l).await {
                eprintln!("server: {e}");
            }
        })
    });
    let first = if app.info()["setupDone"].as_bool() == Some(true) { "/dev/studio/" } else { "/app/setup.html" };
    if a.serve {
        println!("OStim VN Studio server: {base}{first}  (state: {})", app.layout.state.display());
        let _ = server_thread.join();
        return;
    }
    if app.env.under_mo2 {
        // the window's WebView2 processes crash inside MO2's VFS: the server (this process) keeps the VFS, they don't
        platform::vfs_skip("msedgewebview2.exe");
    }
    let state = app.layout.state.clone();
    let url: tauri::Url = format!("{base}{first}").parse().unwrap();
    let local = format!("{base}/");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |tapp| {
            let _ = handle.set(tapp.handle().clone());
            tauri::WebviewWindowBuilder::new(tapp, "main", tauri::WebviewUrl::External(url))
                .title("OStim VN Studio")
                .inner_size(1440.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .data_directory(state.join("webview"))
                .on_navigation(move |u| {
                    // links out of the app open in the browser, not in the Studio's window
                    if u.as_str().starts_with(&local) {
                        return true;
                    }
                    if u.scheme() == "https" || u.scheme() == "http" {
                        let _ = tauri_plugin_opener::open_url(u.as_str(), None::<&str>);
                        return false;
                    }
                    true
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| fail(&format!("The window could not start: {e}")));
}
