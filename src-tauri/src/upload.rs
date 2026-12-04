//! Files dropped on an SSH pane, copied to the server with scp, over the same connection
//! settings the pane's ssh uses: its host, user, port, key and options.

use crate::{custom, profiles};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::State;

/// ssh options that take a value, and what scp calls them. None: scp has no use for it.
fn option_with_value(flag: &str) -> Option<Option<&'static str>> {
    Some(match flag {
        "-p" => Some("-P"),
        "-i" => Some("-i"),
        "-o" => Some("-o"),
        "-F" => Some("-F"),
        "-J" => Some("-J"),
        "-c" => Some("-c"),
        "-l" | "-L" | "-R" | "-D" | "-W" | "-b" | "-e" | "-m" | "-O" | "-Q" | "-S" | "-w"
        | "-B" | "-E" | "-I" => None,
        _ => return None,
    })
}

/// scp's options and the server (`[user@]host`) from an ssh command line, or None when it
/// names no server.
pub fn scp_options(ssh_args: &[String]) -> Option<(Vec<String>, String)> {
    let mut options = Vec::new();
    let mut user = None;
    let mut args = ssh_args.iter();
    while let Some(arg) = args.next() {
        if arg == "--" {
            return args.next().map(|host| (options, with_user(host, user)));
        }
        if !arg.starts_with('-') || arg.len() < 2 {
            return Some((options, with_user(arg, user)));
        }
        let flag = &arg[..2];
        match option_with_value(flag) {
            Some(renamed) => {
                // The value is glued to the flag (-p2222) or comes next.
                let value = if arg.len() > 2 {
                    Some(arg[2..].to_owned())
                } else {
                    args.next().cloned()
                };
                let value = value?;
                if flag == "-l" {
                    user = Some(value);
                } else if let Some(renamed) = renamed {
                    options.push(renamed.to_owned());
                    options.push(value);
                }
            }
            // Flags alone (-4, -6, -A, -C, -q, -t, -v…): scp shares the few that matter.
            None => {
                if matches!(flag, "-4" | "-6" | "-C" | "-q" | "-v") {
                    options.push(flag.to_owned());
                }
            }
        }
    }
    None
}

fn with_user(host: &str, user: Option<String>) -> String {
    match user {
        Some(user) if !host.contains('@') => format!("{user}@{host}"),
        _ => host.to_owned(),
    }
}

/// scp next to the ssh the pane runs, or the one on PATH.
fn scp_next_to(ssh: &Path) -> PathBuf {
    let name = if cfg!(windows) { "scp.exe" } else { "scp" };
    ssh.parent()
        .map(|folder| folder.join(name))
        .filter(|path| path.is_file())
        .unwrap_or_else(|| PathBuf::from(name))
}

/// Copies `files` into `folder` on the server of profile `profile_id` (the home folder when
/// it's empty). Without a key or an agent, scp would ask for a password nobody can type:
/// it fails at once instead, and says so.
#[tauri::command]
pub async fn upload_files(
    profile_id: String,
    files: Vec<String>,
    folder: Option<String>,
    custom: State<'_, custom::CustomProfiles>,
) -> Result<(), String> {
    if files.is_empty() {
        return Ok(());
    }
    let resolved = profiles::resolve_profile(&profile_id, false, &custom)?;
    let (options, server) =
        scp_options(&resolved.args).ok_or("This pane isn't connected to a server.")?;
    let folder =
        folder.filter(|folder| !folder.trim().is_empty() && !folder.contains(['\n', '\r']));
    let target = match folder {
        Some(folder) => format!("{server}:{}/", folder.trim_end_matches('/')),
        None => format!("{server}:"),
    };
    let mut command = Command::new(scp_next_to(&resolved.executable));
    command
        .args(["-o", "BatchMode=yes", "-r"])
        .args(&options)
        .arg("--")
        .args(&files)
        .arg(&target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = tauri::async_runtime::spawn_blocking(move || command.output())
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("Could not start scp: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&output.stderr);
    let said = said
        .lines()
        .rfind(|line| !line.trim().is_empty())
        .unwrap_or("")
        .trim();
    if said.contains("Permission denied") || said.contains("password") {
        return Err(
            "The server wants a password. Uploads need a key, or an ssh agent that has one."
                .to_owned(),
        );
    }
    Err(if said.is_empty() {
        "scp failed.".to_owned()
    } else {
        format!("scp failed: {said}")
    })
}

#[cfg(test)]
mod tests {
    use super::scp_options;

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_owned).collect()
    }

    #[test]
    fn turns_ssh_options_into_scp_ones() {
        assert_eq!(
            scp_options(&args("build-server")),
            Some((vec![], "build-server".into()))
        );
        assert_eq!(
            scp_options(&args("-p 2222 -i ~/.ssh/work -L 8080:localhost:80 -o ServerAliveInterval=30 deploy@10.0.0.4")),
            Some((args("-P 2222 -i ~/.ssh/work -o ServerAliveInterval=30"), "deploy@10.0.0.4".into()))
        );
        assert_eq!(
            scp_options(&args("-p2200 -l pi raspberry")),
            Some((args("-P 2200"), "pi@raspberry".into()))
        );
        assert_eq!(
            scp_options(&args("-t -A -J jump host uptime")),
            Some((args("-J jump"), "host".into()))
        );
        assert_eq!(scp_options(&args("-p")), None);
        assert_eq!(scp_options(&args("-v")), None);
    }
}
