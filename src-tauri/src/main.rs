#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cmdline;
mod custom;
mod defterm;
mod elevation;
mod extension;
mod files;
mod former;
mod history;
mod images;
mod integration;
mod launcher;
mod platform;
mod portable;
mod profiles;
mod pty;
mod quick;
mod save;
mod ssh;
mod sync;
mod tray;
mod updater;
mod upload;
mod windows;
mod wsl;

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[tauri::command]
fn set_window_effect(window: WebviewWindow, mode: String, dark: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{apply_mica, clear_mica};
        let _ = clear_mica(&window);
        if mode == "mica" {
            apply_mica(&window, Some(dark)).map_err(|error| error.to_string())?;
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = (window, mode, dark);

    Ok(())
}

/// The Windows build number. xterm.js matches ConPTY's line wrapping with it.
#[tauri::command]
fn windows_build() -> Option<u32> {
    #[cfg(target_os = "windows")]
    {
        use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
        let key = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
            .ok()?;
        let build: String = key.get_value("CurrentBuildNumber").ok()?;
        build.trim().parse().ok()
    }

    #[cfg(not(target_os = "windows"))]
    None
}

/// A second launch (Explorer's "Open in Shelduck", or the app started again)
/// opens a tab in this window instead of a second copy of the app.
/// The executable a package update put in place of the one this copy started from. Linux
/// keeps the old file running and names it "… (deleted)" once apt or dnf replaced it.
fn replaced_executable(running: &Path) -> Option<PathBuf> {
    let path = PathBuf::from(running.to_str()?.strip_suffix(" (deleted)")?);
    path.is_file().then_some(path)
}

/// Starts `executable` with this launch's arguments, once this copy has quit (or it would
/// hand the launch back here).
fn relaunch(executable: &Path, args: &[String], cwd: &str) -> std::io::Result<()> {
    std::process::Command::new("sh")
        .args([
            "-c",
            "sleep 1; cd \"$1\" 2>/dev/null; shift; exec \"$@\"",
            "sh",
            cwd,
        ])
        .arg(executable)
        .args(args.iter().skip(1))
        .spawn()
        .map(|_| ())
}

fn open_from_second_launch(app: &AppHandle, args: Vec<String>, cwd: String) {
    // Only the notification area icon left: the launch gets a window of its own. If the
    // package was updated meanwhile, the new version starts instead, or this old copy would
    // go on answering every launch until the next restart of the session.
    if windows::launch_target(app).is_none() {
        let updated = std::env::current_exe()
            .ok()
            .and_then(|running| replaced_executable(&running));
        if let Some(executable) = updated {
            if relaunch(&executable, &args, &cwd).is_ok() {
                app.exit(0);
                return;
            }
        }
    }
    let Some(window) = windows::launch_target(app) else {
        let folder = launcher::folder_argument(&args, Path::new(&cwd));
        let transfer = serde_json::json!({ "kind": "launch", "folder": folder.map(|path| path.display().to_string()) });
        let _ = windows::open_window_with(app, transfer);
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let label = window.label().to_owned();
    // With UAC off, "Run as administrator" starts an ordinary copy, which lands here;
    // this window is elevated already, so the tab opens in it.
    if let Some(request) = elevation::take_request(app, &args) {
        let _ = app.emit_to(
            label.as_str(),
            "open-request",
            serde_json::json!({ "profileId": request.profile_id, "folder": request.folder }),
        );
        return;
    }
    let folder = launcher::folder_argument(&args, Path::new(&cwd));
    let _ = app.emit_to(
        label.as_str(),
        "open-tab",
        folder.map(|path| path.display().to_string()),
    );
}

fn main() {
    // Before any thread starts, while the environment can still change safely.
    #[cfg(target_os = "linux")]
    platform::prepare_webview();
    if std::env::args().nth(1).as_deref() == Some("--uninstall") {
        launcher::uninstall();
        defterm::uninstall();
        return;
    }
    // Before the web view opens its storage.
    if portable::folder().is_some() {
        portable::adopt_installed();
    } else {
        former::adopt_settings();
    }
    // Before the single-instance check, which would hand this launch to an open window.
    if std::env::args().nth(1).as_deref() == Some(elevation::EXPLORER_FLAG) {
        let args: Vec<String> = std::env::args().collect();
        let cwd = std::env::current_dir().unwrap_or_default();
        elevation::open_from_explorer(launcher::folder_argument(&args, &cwd));
        return;
    }
    let administrator = elevation::is_admin_copy();
    let builder = tauri::Builder::default();
    // The quick terminal's shortcut on macOS (quick.rs).
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());
    // An admin copy keeps to itself: it never hands its launch to an ordinary window,
    // and ordinary launches never reach it.
    let builder = if administrator {
        builder
    } else {
        builder.plugin(tauri_plugin_single_instance::init(open_from_second_launch))
    };
    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::PtyState::default())
        .manage(windows::Transfers::default())
        .manage(save::Logs::default())
        .setup(move |app| {
            let path = portable::or(app.path().app_config_dir().ok())
                .map(|directory| directory.join("custom-profiles.json"));
            app.manage(profiles::EarlyDetection::start(path.clone()));
            app.manage(custom::CustomProfiles::new(path));
            let scripts = portable::or(app.path().app_local_data_dir().ok())
                .map(|directory| directory.join("shell-integration"));
            app.manage(integration::Scripts::new(scripts));
            app.manage(quick::QuickTerminal::new(app.handle().clone()));
            elevation::create_window(app, administrator)?;
            // Consoles Windows hands over open in an ordinary window.
            if !administrator {
                defterm::listen(app.handle().clone());
            }
            Ok(())
        })
        // The app ends with its last terminal window, quick terminal included: there would
        // be no window left to find it in.
        .on_window_event(|window, event| {
            if !matches!(event, tauri::WindowEvent::Destroyed)
                || !windows::is_terminal_window(window.label())
            {
                return;
            }
            let app = window.app_handle();
            let others = app
                .webview_windows()
                .keys()
                .any(|label| label != window.label() && windows::is_terminal_window(label));
            // With the quick terminal kept in the notification area, the app stays for its shortcut.
            if !others && !app.state::<quick::QuickTerminal>().keeps_running() {
                app.exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            profiles::detect_profiles,
            custom::list_custom_profiles,
            custom::save_custom_profile,
            custom::delete_custom_profile,
            custom::split_arguments,
            pty::start_session,
            pty::write_session,
            pty::resize_session,
            pty::close_session,
            set_window_effect,
            windows_build,
            updater::check_for_update,
            updater::install_update,
            launcher::launch_folder,
            launcher::sync_launchers,
            defterm::default_terminal,
            defterm::launched_for_handoff,
            pty::take_handoffs,
            pty::attach_handoff,
            elevation::open_as_administrator,
            files::find_paths,
            files::open_path,
            quick::set_quick_terminal,
            quick::hide_quick_terminal,
            pty::park_session,
            pty::suspend_foreground,
            save::save_text_file,
            save::start_log,
            save::append_log,
            save::stop_log,
            history::shell_history,
            portable::portable_folder,
            sync::choose_sync_file,
            sync::read_sync_file,
            sync::write_sync_file,
            sync::sync_file_modified,
            sync::settings_file_path,
            upload::upload_files,
            profiles::home_folder,
            extension::read_extension_folder,
            images::read_image_file,
            pty::attach_session,
            windows::move_tab,
            windows::window_under_cursor,
            windows::take_transfer,
            windows::restore_windows,
            windows::terminal_window_count,
        ])
        .run(context())
        .expect("error while running Shelduck");
}

fn context() -> tauri::Context {
    let mut context = tauri::generate_context!();
    if portable::folder().is_some() {
        context.config_mut().identifier = portable::IDENTIFIER.to_owned();
    }
    context
}

#[cfg(test)]
mod tests {
    use super::replaced_executable;

    #[test]
    fn finds_the_executable_an_update_put_in_place() {
        let installed =
            std::env::temp_dir().join(format!("shelduck-replaced-{}", std::process::id()));
        std::fs::write(&installed, b"new").unwrap();
        let running = format!("{} (deleted)", installed.display());
        assert_eq!(
            replaced_executable(running.as_ref()),
            Some(installed.clone())
        );
        // Still the file it started from: nothing replaced it.
        assert_eq!(replaced_executable(&installed), None);
        std::fs::remove_file(&installed).unwrap();
        // Replaced, then removed: nothing to start.
        assert_eq!(replaced_executable(running.as_ref()), None);
    }
}
