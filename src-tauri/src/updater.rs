//! Checks GitHub for a newer release and installs it.
//!
//! The webview only asks "is there an update?" and "install it". Which file to
//! download is decided here, from the release itself, and the download must match
//! the release's SHA256SUMS.txt before it runs.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};
use tauri::AppHandle;

const REPOSITORY: &str = "awizzz/shelduck";
/// Installers are around 10 MB; anything far bigger is not ours.
const MAX_DOWNLOAD: u64 = 300 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallKind {
    /// The per-user setup.exe: updated in place, then relaunched.
    Installer,
    /// The MSI: updated through msiexec.
    Msi,
    /// The Linux AppImage: the new one replaces it, then starts.
    AppImage,
    /// The macOS app bundle: the one in the new disk image replaces it, then starts.
    MacApp,
    /// The .deb package: apt installs the new one, after the system asks for a password.
    Deb,
    /// The .rpm package: the same through dnf, or rpm where there's no dnf.
    Rpm,
    /// The portable zip, or a build from source: the user downloads it.
    Manual,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: String,
    pub url: String,
    pub install: InstallKind,
}

#[derive(Debug, Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Debug, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(120)))
        .timeout_connect(Some(Duration::from_secs(10)))
        .user_agent(format!("Shelduck/{}", env!("CARGO_PKG_VERSION")))
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
}

fn latest_release(agent: &ureq::Agent) -> Result<Release, String> {
    let url = format!("https://api.github.com/repos/{REPOSITORY}/releases/latest");
    agent
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .call()
        .map_err(|error| format!("Could not reach GitHub: {error}"))?
        .body_mut()
        .with_config()
        .limit(2 * 1024 * 1024)
        .read_json::<Release>()
        .map_err(|error| format!("Unexpected answer from GitHub: {error}"))
}

/// The release's version when it is newer than `current`.
fn newer_version(tag: &str, current: &str) -> Option<semver::Version> {
    let version = semver::Version::parse(tag.trim().trim_start_matches('v')).ok()?;
    let current = semver::Version::parse(current).ok()?;
    (version > current && version.pre.is_empty()).then_some(version)
}

/// How this copy was installed. The NSIS installer leaves `uninstall.exe` next to
/// the app; the MSI, .deb and .rpm bundles mark the executable they ship; an AppImage says
/// where it is in $APPIMAGE.
pub fn install_kind() -> InstallKind {
    if cfg!(target_os = "macos") {
        return if mac_bundle().is_some() {
            InstallKind::MacApp
        } else {
            InstallKind::Manual
        };
    }
    if cfg!(target_os = "linux") {
        if appimage().is_some() {
            return InstallKind::AppImage;
        }
        return package_kind().unwrap_or(InstallKind::Manual);
    }
    let Some(directory) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
    else {
        return InstallKind::Manual;
    };
    if directory.join("uninstall.exe").is_file() {
        return InstallKind::Installer;
    }
    if cfg!(windows)
        && tauri::utils::platform::bundle_type() == Some(tauri::utils::config::BundleType::Msi)
    {
        return InstallKind::Msi;
    }
    InstallKind::Manual
}

/// The machine this copy was built for, as the installers' names spell it.
const ARCH: &str = if cfg!(target_arch = "aarch64") {
    "arm64"
} else {
    "x64"
};
/// The same in the AppImage's name, which follows Debian's names.
const LINUX_ARCH: &str = if cfg!(target_arch = "aarch64") {
    "aarch64"
} else {
    "amd64"
};

/// The disk image's name for this Mac's processor.
const MAC_ARCH: &str = if cfg!(target_arch = "aarch64") {
    "aarch64"
} else {
    "x64"
};

/// The `.app` bundle this copy runs from, when it's one that can be replaced: not inside a
/// disk image still mounted (`/Volumes`), nor a translocated copy macOS made of a quarantined
/// download (opened once from Downloads before being moved).
fn mac_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bundle = exe.parent()?.parent()?.parent()?.to_path_buf();
    let path = bundle.to_string_lossy();
    let replaceable = path.ends_with(".app")
        && !path.starts_with("/Volumes/")
        && !path.contains("/AppTranslocation/");
    replaceable.then_some(bundle)
}

/// Where the .deb and .rpm packages put the app.
const PACKAGED_APP: &str = "/usr/bin/shelduck";
/// The package's name for this machine, as Debian and RPM spell it.
const DEB_ARCH: &str = if cfg!(target_arch = "aarch64") {
    "arm64"
} else {
    "amd64"
};
const RPM_ARCH: &str = if cfg!(target_arch = "aarch64") {
    "aarch64"
} else {
    "x86_64"
};

/// A program on $PATH.
fn on_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|folder| folder.join(name))
        .find(|path| path.is_file())
}

/// A copy installed from the .deb or .rpm package, on a system that can install the next one:
/// pkexec to ask for the password, and apt, dnf or rpm.
fn package_kind() -> Option<InstallKind> {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    if std::env::current_exe().ok()? != Path::new(PACKAGED_APP) {
        return None;
    }
    on_path("pkexec")?;
    match bundle_type()? {
        BundleType::Deb => on_path("apt-get").map(|_| InstallKind::Deb),
        BundleType::Rpm => on_path("dnf")
            .or_else(|| on_path("rpm"))
            .map(|_| InstallKind::Rpm),
        _ => None,
    }
}

/// The AppImage this copy runs from.
fn appimage() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|path| path.is_file())
}

fn installer_asset(release: &Release, kind: InstallKind) -> Option<&Asset> {
    release.assets.iter().find(|asset| {
        let name = asset.name.to_ascii_lowercase();
        match kind {
            InstallKind::Installer => name.ends_with(&format!("_{ARCH}-setup.exe")),
            InstallKind::Msi => name.ends_with(".msi") && name.contains(&format!("_{ARCH}")),
            InstallKind::AppImage => name.ends_with(&format!("_{LINUX_ARCH}.appimage")),
            InstallKind::MacApp => name.ends_with(&format!("_{MAC_ARCH}.dmg")),
            InstallKind::Deb => name.ends_with(&format!("_{DEB_ARCH}.deb")),
            InstallKind::Rpm => name.ends_with(&format!(".{RPM_ARCH}.rpm")),
            InstallKind::Manual => false,
        }
    })
}

/// Finds `name` in a `sha256sum`-style list.
fn expected_hash(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (hash, file) = line.trim().split_once(char::is_whitespace)?;
        let file = file.trim().trim_start_matches('*');
        (file == name && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

/// Downloads `url` to `path` and returns the SHA-256 of what was written.
fn download(agent: &ureq::Agent, url: &str, path: &Path, limit: u64) -> Result<String, String> {
    let mut response = agent
        .get(url)
        .call()
        .map_err(|error| format!("Download failed: {error}"))?;
    let mut reader = response.body_mut().with_config().limit(limit).reader();
    let mut file =
        File::create(path).map_err(|error| format!("Cannot save the update: {error}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let count = reader
            .read(&mut buffer)
            .map_err(|error| format!("Download failed: {error}"))?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
        file.write_all(&buffer[..count])
            .map_err(|error| format!("Cannot save the update: {error}"))?;
    }
    file.sync_all()
        .map_err(|error| format!("Cannot save the update: {error}"))?;
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn check() -> Result<Option<UpdateInfo>, String> {
    let agent = agent();
    let release = latest_release(&agent)?;
    let current = env!("CARGO_PKG_VERSION");
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let Some(version) = newer_version(&release.tag_name, current) else {
        return Ok(None);
    };
    let kind = install_kind();
    let install = if installer_asset(&release, kind).is_some() {
        kind
    } else {
        InstallKind::Manual
    };
    let notes: String = release
        .body
        .unwrap_or_default()
        .chars()
        .take(4000)
        .collect();
    Ok(Some(UpdateInfo {
        version: version.to_string(),
        current: current.to_owned(),
        notes,
        url: release.html_url,
        install,
    }))
}

/// Downloads and verifies the installer, then returns its path and kind.
fn prepare() -> Result<(PathBuf, InstallKind), String> {
    let agent = agent();
    let release = latest_release(&agent)?;
    if newer_version(&release.tag_name, env!("CARGO_PKG_VERSION")).is_none() {
        return Err("Shelduck is already up to date.".into());
    }
    let kind = install_kind();
    let asset = installer_asset(&release, kind)
        .ok_or("This copy can't update itself. Download the new version from GitHub.")?;
    if asset.size > MAX_DOWNLOAD {
        return Err("The update is larger than expected; it was not downloaded.".into());
    }
    let sums_asset = release
        .assets
        .iter()
        .find(|candidate| candidate.name == "SHA256SUMS.txt")
        .ok_or("The release has no SHA256SUMS.txt, so the update can't be verified.")?;

    let directory = std::env::temp_dir().join("Shelduck-update");
    let _ = fs::remove_dir_all(&directory);
    fs::create_dir_all(&directory).map_err(|error| format!("Cannot save the update: {error}"))?;
    let sums_path = directory.join("SHA256SUMS.txt");
    download(
        &agent,
        &sums_asset.browser_download_url,
        &sums_path,
        64 * 1024,
    )?;
    let sums = fs::read_to_string(&sums_path).map_err(|error| error.to_string())?;
    let expected = expected_hash(&sums, &asset.name)
        .ok_or("SHA256SUMS.txt does not list the installer, so the update can't be verified.")?;

    // Only the file name from the release is used, never a path.
    let file_name = Path::new(&asset.name)
        .file_name()
        .ok_or("Unexpected installer name.")?;
    let installer = directory.join(file_name);
    let actual = download(
        &agent,
        &asset.browser_download_url,
        &installer,
        MAX_DOWNLOAD,
    )?;
    if actual != expected {
        let _ = fs::remove_file(&installer);
        return Err("The downloaded update does not match its checksum and was deleted.".into());
    }
    Ok((installer, kind))
}

fn launch(installer: &Path, kind: InstallKind) -> Result<(), String> {
    let mut command = match kind {
        // Passive install with a progress bar, keep shortcuts, start the app afterwards.
        InstallKind::Installer => {
            let mut command = Command::new(installer);
            command.args(["/P", "/R", "/UPDATE"]);
            command
        }
        InstallKind::Msi => {
            let mut command = Command::new("msiexec.exe");
            command
                .arg("/i")
                .arg(installer)
                .args(["/passive", "AUTOLAUNCHAPP=True"]);
            command
        }
        InstallKind::AppImage => return replace_appimage(installer),
        InstallKind::MacApp => return replace_mac_app(installer),
        InstallKind::Deb | InstallKind::Rpm => return install_package(installer, kind),
        InstallKind::Manual => return Err("This copy can't update itself.".into()),
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not start the installer: {error}"))
}

/// Puts the new AppImage where the running one is, in one step, then starts it once
/// this copy has quit (or the new one would hand itself over to it and stop).
fn replace_appimage(downloaded: &Path) -> Result<(), String> {
    let target = appimage().ok_or("This copy isn't an AppImage.")?;
    let name = target.file_name().ok_or("Unexpected AppImage path.")?;
    let staged = target.with_file_name(format!(".{}.new", name.to_string_lossy()));
    let failed = |error: std::io::Error| format!("Could not replace {}: {error}", target.display());
    fs::copy(downloaded, &staged).map_err(failed)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged, fs::Permissions::from_mode(0o755)).map_err(failed)?;
    }
    fs::rename(&staged, &target).map_err(failed)?;
    Command::new("sh")
        .args(["-c", "sleep 1; exec \"$0\""])
        .arg(&target)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not start the new version: {error}"))
}

/// Installs the downloaded package as root, through pkexec (the system's password dialog),
/// then starts the new version once this copy has quit.
fn install_package(package: &Path, kind: InstallKind) -> Result<(), String> {
    let pkexec =
        on_path("pkexec").ok_or("pkexec is missing, so the update can't ask for your password.")?;
    let mut command = Command::new(pkexec);
    if kind == InstallKind::Deb {
        let apt = on_path("apt-get").ok_or("apt-get is missing.")?;
        command.arg(apt).args(["install", "--yes"]);
    } else if let Some(dnf) = on_path("dnf") {
        command.arg(dnf).args(["install", "--assumeyes"]);
    } else {
        let rpm = on_path("rpm").ok_or("rpm is missing.")?;
        command.arg(rpm).arg("--upgrade");
    }
    let output = command
        .arg(package)
        .output()
        .map_err(|error| format!("Could not start pkexec: {error}"))?;
    match output.status.code() {
        Some(0) => {}
        // pkexec: the dialog was dismissed, or the password refused.
        Some(126 | 127) => {
            return Err("The update wasn't installed: the system didn't get the password.".into())
        }
        _ => {
            let said = String::from_utf8_lossy(&output.stderr);
            let last = said
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .unwrap_or("")
                .trim();
            return Err(format!("The package manager stopped: {last}"));
        }
    }
    Command::new("sh")
        .args(["-c", "sleep 1; exec \"$0\""])
        .arg(PACKAGED_APP)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not start the new version: {error}"))
}

/// Mounts the disk image, copies its app next to the running one, swaps the two, and starts
/// the new one once this copy has quit. The old one goes to a temporary folder rather than
/// being deleted while it still runs.
fn replace_mac_app(image: &Path) -> Result<(), String> {
    let bundle = mac_bundle().ok_or("This copy isn't an app in a folder it can be replaced in.")?;
    let mount = std::env::temp_dir().join(format!("shelduck-update-{}", std::process::id()));
    fs::create_dir_all(&mount).map_err(|error| error.to_string())?;
    let attached = Command::new("hdiutil")
        .args([
            "attach",
            "-nobrowse",
            "-readonly",
            "-noautoopen",
            "-mountpoint",
        ])
        .arg(&mount)
        .arg(image)
        .status()
        .map_err(|error| format!("Could not open the disk image: {error}"))?;
    if !attached.success() {
        return Err("Could not open the disk image.".into());
    }
    let result = (|| {
        let source = fs::read_dir(&mount)
            .map_err(|error| error.to_string())?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .find(|path| path.extension().is_some_and(|extension| extension == "app"))
            .ok_or("The disk image holds no app.")?;
        let staged = bundle.with_extension("app.new");
        let _ = fs::remove_dir_all(&staged);
        // ditto keeps the bundle's links, permissions and extended attributes.
        let copied = Command::new("ditto")
            .arg(&source)
            .arg(&staged)
            .status()
            .map_err(|error| format!("Could not copy the new version: {error}"))?;
        if !copied.success() {
            return Err("Could not copy the new version.".to_owned());
        }
        let retired = std::env::temp_dir().join(format!("Shelduck-old-{}.app", std::process::id()));
        fs::rename(&bundle, &retired)
            .map_err(|error| format!("Could not move {}: {error}", bundle.display()))?;
        if let Err(error) = fs::rename(&staged, &bundle) {
            let _ = fs::rename(&retired, &bundle);
            return Err(format!("Could not put the new version in place: {error}"));
        }
        Ok(())
    })();
    let _ = Command::new("hdiutil")
        .args(["detach", "-quiet"])
        .arg(&mount)
        .status();
    let _ = fs::remove_dir(&mount);
    result?;
    Command::new("sh")
        .args(["-c", "sleep 1; exec open -n \"$0\""])
        .arg(&bundle)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not start the new version: {error}"))
}

#[tauri::command]
pub async fn check_for_update() -> Result<Option<UpdateInfo>, String> {
    tauri::async_runtime::spawn_blocking(check)
        .await
        .map_err(|error| error.to_string())?
}

/// Downloads, verifies and starts the installer, then quits so it can replace the app.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let (installer, kind) = tauri::async_runtime::spawn_blocking(prepare)
        .await
        .map_err(|error| error.to_string())??;
    // A package waits for the password dialog: off the async runtime.
    tauri::async_runtime::spawn_blocking(move || launch(&installer, kind))
        .await
        .map_err(|error| error.to_string())??;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions() {
        assert_eq!(
            newer_version("v1.1.0", "1.0.0").map(|v| v.to_string()),
            Some("1.1.0".into())
        );
        assert!(newer_version("v1.0.0", "1.0.0").is_none());
        assert!(newer_version("v0.9.9", "1.0.0").is_none());
        assert!(newer_version("v2.0.0-beta.1", "1.0.0").is_none());
        assert!(newer_version("nightly", "1.0.0").is_none());
    }

    #[test]
    fn reads_checksum_lists() {
        let sums = format!(
            "{}  Shelduck_3.0.0_x64-setup.exe\n{} *Shelduck_3.0.0_x64_en-US.msi\n",
            "a".repeat(64),
            "B".repeat(64)
        );
        assert_eq!(
            expected_hash(&sums, "Shelduck_3.0.0_x64-setup.exe"),
            Some("a".repeat(64))
        );
        assert_eq!(
            expected_hash(&sums, "Shelduck_3.0.0_x64_en-US.msi"),
            Some("b".repeat(64))
        );
        assert_eq!(expected_hash(&sums, "other.zip"), None);
        assert_eq!(expected_hash("short  file.exe", "file.exe"), None);
    }

    #[test]
    fn picks_the_installer_for_this_copy() {
        let asset = |name: &str| Asset {
            name: name.into(),
            browser_download_url: String::new(),
            size: 1,
        };
        // Both architectures' files, as a release has them.
        let setup = format!("Shelduck_3.0.0_{ARCH}-setup.exe");
        let msi = format!("Shelduck_3.0.0_{ARCH}_en-US.msi");
        let appimage = format!("Shelduck_3.0.0_{LINUX_ARCH}.AppImage");
        let dmg = format!("Shelduck_3.0.0_{MAC_ARCH}.dmg");
        let deb = format!("Shelduck_3.0.0_{DEB_ARCH}.deb");
        let rpm = format!("Shelduck-3.0.0-1.{RPM_ARCH}.rpm");
        let release = Release {
            tag_name: "v3.0.0".into(),
            html_url: String::new(),
            body: None,
            draft: false,
            prerelease: false,
            assets: vec![
                asset("Shelduck-3.0.0-windows-x64-portable.zip"),
                asset("Shelduck_3.0.0_x64-setup.exe"),
                asset("Shelduck_3.0.0_arm64-setup.exe"),
                asset("Shelduck_3.0.0_x64_en-US.msi"),
                asset("Shelduck_3.0.0_amd64.deb"),
                asset("Shelduck_3.0.0_arm64.deb"),
                asset("Shelduck-3.0.0-1.x86_64.rpm"),
                asset("Shelduck-3.0.0-1.aarch64.rpm"),
                asset("Shelduck_3.0.0_amd64.AppImage"),
                asset("Shelduck_3.0.0_aarch64.AppImage"),
                asset("Shelduck_3.0.0_aarch64.dmg"),
                asset("Shelduck_3.0.0_x64.dmg"),
                asset("SHA256SUMS.txt"),
            ],
        };
        let picked = |kind| installer_asset(&release, kind).map(|a| a.name.clone());
        assert_eq!(picked(InstallKind::Installer), Some(setup));
        if ARCH == "x64" {
            assert_eq!(picked(InstallKind::Msi), Some(msi));
        }
        assert_eq!(picked(InstallKind::AppImage), Some(appimage));
        assert_eq!(picked(InstallKind::MacApp), Some(dmg));
        assert_eq!(picked(InstallKind::Deb), Some(deb));
        assert_eq!(picked(InstallKind::Rpm), Some(rpm));
        assert!(picked(InstallKind::Manual).is_none());
    }
}
