//! Image files a program in a local pane asks to show (the kitty graphics protocol's `t=f`
//! and `t=t`, which `kitten icat` uses). Only PNG, JPEG and GIF files are read; a temporary
//! one is deleted afterwards, and only where kitty's protocol allows it.

use base64::{engine::general_purpose::STANDARD, Engine};
use std::io::Read;
use std::path::Path;

const MAX_BYTES: u64 = 32 * 1024 * 1024;

fn is_image(head: &[u8]) -> bool {
    head.starts_with(b"\x89PNG\r\n\x1a\n")
        || head.starts_with(&[0xff, 0xd8, 0xff])
        || head.starts_with(b"GIF8")
}

/// A temporary file may be deleted only if it's in a temporary folder and says it's one of
/// kitty's, as the protocol requires.
fn deletable(path: &Path) -> bool {
    let named = path
        .file_name()
        .is_some_and(|name| name.to_string_lossy().contains("tty-graphics-protocol"));
    let temporary = [std::env::temp_dir(), "/tmp".into(), "/dev/shm".into()]
        .iter()
        .filter_map(|folder| folder.canonicalize().ok())
        .any(|folder| path.starts_with(folder));
    named && temporary
}

pub fn read(path: &str, temporary: bool) -> Result<Vec<u8>, String> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err("not an absolute path".into());
    }
    let path = path.canonicalize().map_err(|_| "no such file".to_owned())?;
    let metadata = std::fs::metadata(&path).map_err(|_| "no such file".to_owned())?;
    if !metadata.is_file() {
        return Err("not a file".into());
    }
    if metadata.len() > MAX_BYTES {
        return Err("file too large".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .and_then(|mut file| file.read_to_end(&mut bytes))
        .map_err(|_| "unreadable file".to_owned())?;
    if !is_image(&bytes) {
        return Err("not a PNG, JPEG or GIF image".into());
    }
    if temporary && deletable(&path) {
        let _ = std::fs::remove_file(&path);
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_image_file(path: String, temporary: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read(&path, temporary).map(|bytes| STANDARD.encode(bytes))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::read;

    #[test]
    fn reads_images_only_and_deletes_kittys_temporary_files() {
        let folder = std::env::temp_dir().join(format!("shelduck-images-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let png = folder.join("tty-graphics-protocol-1.png");
        std::fs::write(&png, b"\x89PNG\r\n\x1a\nrest").unwrap();
        let text = folder.join("secret.txt");
        std::fs::write(&text, b"password").unwrap();
        let kept = folder.join("photo.png");
        std::fs::write(&kept, b"\x89PNG\r\n\x1a\nrest").unwrap();

        assert!(read(text.to_str().unwrap(), false)
            .unwrap_err()
            .contains("not a PNG"));
        assert!(read("relative.png", false).is_err());
        assert_eq!(read(png.to_str().unwrap(), false).unwrap().len(), 12);
        assert!(png.exists());
        read(png.to_str().unwrap(), true).unwrap();
        assert!(!png.exists());
        // Only kitty's own temporary files are deleted.
        read(kept.to_str().unwrap(), true).unwrap();
        assert!(kept.exists());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
