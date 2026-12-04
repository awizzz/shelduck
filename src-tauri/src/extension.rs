//! An extension's folder, read to publish it: `extension.json`, and the plugin's code from
//! the file its `plugin.main` names, next to it.

use serde_json::Value;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const MAX_MANIFEST: u64 = 1024 * 1024;
const MAX_CODE: u64 = 512 * 1024;

fn read(path: &Path, max: u64, what: &str) -> Result<String, String> {
    let size = std::fs::metadata(path)
        .map_err(|_| format!("There's no {what} in this folder."))?
        .len();
    if size > max {
        return Err(format!("The {what} is too large."));
    }
    std::fs::read_to_string(path).map_err(|error| format!("Could not read the {what}: {error}"))
}

/// The package in `folder`: its manifest, with the plugin's code in place of its file name.
pub fn package_in(folder: &Path) -> Result<Value, String> {
    let text = read(
        &folder.join("extension.json"),
        MAX_MANIFEST,
        "extension.json",
    )?;
    let mut manifest: Value = serde_json::from_str(&text)
        .map_err(|error| format!("extension.json isn't valid JSON: {error}"))?;
    if !manifest.is_object() {
        return Err("extension.json must hold one object.".to_owned());
    }
    if let Some(plugin) = manifest.get_mut("plugin").and_then(Value::as_object_mut) {
        if let Some(main) = plugin.get("main").and_then(Value::as_str) {
            let relative = PathBuf::from(main);
            let inside = relative
                .components()
                .all(|component| matches!(component, Component::Normal(_)));
            if !inside {
                return Err("plugin.main must name a file in the extension's folder.".to_owned());
            }
            let code = read(&folder.join(relative), MAX_CODE, "plugin's code")?;
            plugin.remove("main");
            plugin.insert("code".to_owned(), Value::String(code));
        }
    }
    Ok(manifest)
}

/// Asks for an extension's folder and reads it. None when the user cancels.
#[tauri::command]
pub async fn read_extension_folder(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Value>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_parent(&window)
            .set_title("Choose the extension's folder")
            .blocking_pick_folder()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(folder) = picked.and_then(|path| path.into_path().ok()) else {
        return Ok(None);
    };
    package_in(&folder).map(Some)
}

#[cfg(test)]
mod tests {
    use super::package_in;

    #[test]
    fn reads_the_manifest_and_the_plugin_next_to_it() {
        let folder =
            std::env::temp_dir().join(format!("shelduck-extension-{}", std::process::id()));
        std::fs::create_dir_all(folder.join("src")).unwrap();
        std::fs::write(
            folder.join("extension.json"),
            r#"{ "id": "hello", "plugin": { "main": "src/plugin.js", "permissions": [] } }"#,
        )
        .unwrap();
        std::fs::write(folder.join("src/plugin.js"), "shelduck.log('hi');").unwrap();
        let package = package_in(&folder).unwrap();
        assert_eq!(package["plugin"]["code"], "shelduck.log('hi');");
        assert!(package["plugin"].get("main").is_none());

        std::fs::write(
            folder.join("extension.json"),
            r#"{ "id": "hello", "plugin": { "main": "../../etc/passwd" } }"#,
        )
        .unwrap();
        assert!(package_in(&folder)
            .unwrap_err()
            .contains("in the extension's folder"));
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
