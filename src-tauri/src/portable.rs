//! A portable copy: a `data` folder next to the app holds everything it writes (settings,
//! tabs, history, profiles, web data), so it can live on a USB stick or in a folder Scoop
//! keeps across updates. Without that folder, the app uses the usual places.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// A portable copy keeps to itself: an installed Shelduck that's open doesn't take its
/// launches, and it doesn't take theirs.
pub const IDENTIFIER: &str = "dev.awizz.shelduck.portable";

/// The `data` folder next to the executable, when there is one.
pub fn folder() -> Option<&'static Path> {
    static FOLDER: OnceLock<Option<PathBuf>> = OnceLock::new();
    FOLDER
        .get_or_init(|| {
            let exe = std::env::current_exe().ok()?;
            data_folder_of(&exe)
        })
        .as_deref()
}

fn data_folder_of(exe: &Path) -> Option<PathBuf> {
    let folder = exe.parent()?.join("data");
    folder.is_dir().then_some(folder)
}

/// The portable folder, or `usual` when this copy isn't portable.
pub fn or(usual: Option<PathBuf>) -> Option<PathBuf> {
    folder().map(Path::to_path_buf).or(usual)
}

/// Where every window of a portable copy keeps its web data (settings, tabs, history).
pub fn webview_dir() -> Option<PathBuf> {
    folder().map(|folder| folder.join("webview"))
}

/// Where the Shelduck shell keeps its history in a portable copy.
pub fn shell_dir() -> Option<PathBuf> {
    folder().map(|folder| folder.join("shell"))
}

/// A new portable copy starts with the settings the installed app has on this PC: its web
/// data (settings, tabs, history), its profiles and the Shelduck shell's history. Scoop
/// installs the portable zip, so this is also how an update keeps what Scoop users had.
/// A copy whose folder holds web data already is left as it is. Run before any window opens.
pub fn adopt_installed() {
    let Some(folder) = folder() else {
        return;
    };
    #[cfg(windows)]
    {
        let under = |variable: &str, path: &str| {
            std::env::var_os(variable)
                .filter(|value| !value.is_empty())
                .map(|root| PathBuf::from(root).join(path))
        };
        if let Some(webview) = under("LOCALAPPDATA", r"dev.awizz.shelduck\EBWebView") {
            if crate::former::adopt(&webview, &folder.join("webview")).is_err() {
                return;
            }
        }
        let files = [
            (
                under("APPDATA", r"dev.awizz.shelduck\custom-profiles.json"),
                folder.join("custom-profiles.json"),
            ),
            (
                under("APPDATA", r"Shelduck\history.txt"),
                folder.join(r"shell\history.txt"),
            ),
        ];
        for (from, to) in files {
            let Some(from) = from.filter(|from| from.is_file()) else {
                continue;
            };
            if to.exists() {
                continue;
            }
            if let Some(parent) = to.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::copy(from, to);
        }
    }
    #[cfg(not(windows))]
    let _ = folder;
}

/// The portable folder, for Settings to show.
#[tauri::command]
pub fn portable_folder() -> Option<String> {
    folder().map(|folder| folder.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::data_folder_of;

    #[test]
    fn is_portable_only_with_a_data_folder() {
        let root = std::env::temp_dir().join(format!("shelduck-portable-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let exe = root.join("Shelduck.exe");
        assert_eq!(data_folder_of(&exe), None);
        std::fs::create_dir(root.join("data")).unwrap();
        assert_eq!(data_folder_of(&exe), Some(root.join("data")));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
