//! The commands the shells kept in their own history files, so the palette's history has
//! something to show from the first day. Only these known files are read.

use crate::profiles::home_directory;
use serde::Serialize;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The newest commands of each shell.
const PER_SHELL: usize = 500;
/// A history file is read from its end, this much at most.
const MAX_READ: u64 = 2 * 1024 * 1024;
const MAX_COMMAND: usize = 2_000;

#[derive(Serialize, Debug, PartialEq)]
pub struct ShellCommand {
    command: String,
    shell: &'static str,
}

#[derive(Clone, Copy)]
enum Format {
    /// One command per line (bash, the Shelduck shell). `#` lines are bash's timestamps.
    Lines,
    /// `: <time>:<duration>;command`, or plain lines; a `\` at the end continues the command.
    Zsh,
    /// `- cmd: command` entries, with `\n` and `\\` escaped.
    Fish,
    /// PSReadLine: a backtick at the end continues the command on the next line.
    PowerShell,
}

/// The end of a file, as text. Its first line may be cut and is dropped when it is.
fn tail(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let length = file.metadata().ok()?.len();
    let start = length.saturating_sub(MAX_READ);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Some(if start > 0 {
        text.split_once('\n')
            .map_or(String::new(), |(_, rest)| rest.to_owned())
    } else {
        text
    })
}

/// The commands in a history file's text, oldest first.
fn parse(text: &str, format: Format) -> Vec<String> {
    let mut commands = Vec::new();
    let mut pending: Option<String> = None;
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        match format {
            Format::Lines => {
                if !line.starts_with('#') {
                    commands.push(line.to_owned());
                }
            }
            Format::Zsh | Format::PowerShell => {
                let line = match (format, &pending) {
                    // Extended history: ": 1733312345:0;git status".
                    (Format::Zsh, None) if line.starts_with(": ") => {
                        line.split_once(';').map_or(line, |(_, command)| command)
                    }
                    _ => line,
                };
                let continues = if matches!(format, Format::Zsh) {
                    '\\'
                } else {
                    '`'
                };
                let joined = match pending.take() {
                    Some(start) => format!("{start}\n{line}"),
                    None => line.to_owned(),
                };
                match joined.strip_suffix(continues) {
                    Some(start) => pending = Some(start.to_owned()),
                    None => commands.push(joined),
                }
            }
            Format::Fish => {
                if let Some(command) = line.strip_prefix("- cmd: ") {
                    commands.push(unescape_fish(command));
                }
            }
        }
    }
    commands.extend(pending);
    commands
}

fn unescape_fish(command: &str) -> String {
    let mut out = String::with_capacity(command.len());
    let mut chars = command.chars();
    while let Some(c) = chars.next() {
        match (c, chars.clone().next()) {
            ('\\', Some('n')) => {
                out.push('\n');
                chars.next();
            }
            ('\\', Some('\\')) => {
                out.push('\\');
                chars.next();
            }
            _ => out.push(c),
        }
    }
    out
}

/// The newest `PER_SHELL` commands, newest first, each once.
fn newest(commands: Vec<String>, shell: &'static str) -> Vec<ShellCommand> {
    let mut seen = std::collections::HashSet::new();
    commands
        .into_iter()
        .rev()
        .map(|command| command.trim_end().to_owned())
        .filter(|command| {
            !command.trim().is_empty()
                && !command.starts_with(' ')
                && command.len() <= MAX_COMMAND
                && seen.insert(command.clone())
        })
        .take(PER_SHELL)
        .map(|command| ShellCommand { command, shell })
        .collect()
}

fn sources(home: &Path) -> Vec<(&'static str, PathBuf, Format)> {
    let data = if cfg!(windows) {
        std::env::var_os("APPDATA").map_or_else(|| home.join("AppData/Roaming"), PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME").map_or_else(|| home.join(".local/share"), PathBuf::from)
    };
    let powershell = if cfg!(windows) {
        data.join(r"Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt")
    } else {
        data.join("powershell/PSReadLine/ConsoleHost_history.txt")
    };
    let zsh = std::env::var_os("ZDOTDIR").map_or_else(|| home.to_path_buf(), PathBuf::from);
    vec![
        (
            "Shelduck",
            crate::portable::shell_dir()
                .unwrap_or_else(|| {
                    data.join(if cfg!(windows) {
                        "Shelduck"
                    } else {
                        "shelduck"
                    })
                })
                .join("history.txt"),
            Format::Lines,
        ),
        ("PowerShell", powershell, Format::PowerShell),
        // On Windows, Git Bash's.
        ("bash", home.join(".bash_history"), Format::Lines),
        ("zsh", zsh.join(".zsh_history"), Format::Zsh),
        ("fish", data.join("fish/fish_history"), Format::Fish),
    ]
}

/// What the shells on this machine remember, newest first for each.
#[tauri::command]
pub async fn shell_history() -> Vec<ShellCommand> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(home) = home_directory() else {
            return Vec::new();
        };
        sources(&home)
            .into_iter()
            .filter_map(|(shell, path, format)| {
                tail(&path).map(|text| newest(parse(&text, format), shell))
            })
            .flatten()
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_bash_and_the_shelduck_shell() {
        let text = "ls\n#1733312345\ngit status\nls\n echo secret\n";
        assert_eq!(
            parse(text, Format::Lines),
            ["ls", "git status", "ls", " echo secret"]
        );
        let newest = newest(parse(text, Format::Lines), "bash");
        let commands: Vec<_> = newest.iter().map(|entry| entry.command.as_str()).collect();
        assert_eq!(commands, ["ls", "git status"]);
    }

    #[test]
    fn reads_zsh_extended_history() {
        let text = ": 1733312345:0;git status\n: 1733312350:2;for f in *; do\\\necho $f\\\ndone\n";
        assert_eq!(
            parse(text, Format::Zsh),
            ["git status", "for f in *; do\necho $f\ndone"]
        );
        assert_eq!(parse("ls\npwd\n", Format::Zsh), ["ls", "pwd"]);
    }

    #[test]
    fn reads_fish_history() {
        let text = "- cmd: cargo build\n  when: 1733312345\n- cmd: echo a\\nb \\\\ c\n  when: 1733312346\n";
        assert_eq!(parse(text, Format::Fish), ["cargo build", "echo a\nb \\ c"]);
    }

    #[test]
    fn reads_psreadline_history() {
        let text = "Get-Process\r\nif ($true) {`\r\n  'yes'`\r\n}\r\ngit status\r\n";
        assert_eq!(
            parse(text, Format::PowerShell),
            ["Get-Process", "if ($true) {\n  'yes'\n}", "git status"]
        );
    }

    #[test]
    fn keeps_the_newest_of_each_command() {
        let commands = (0..700).map(|n| format!("echo {}", n % 600)).collect();
        let newest = newest(commands, "bash");
        assert_eq!(newest.len(), PER_SHELL);
        assert_eq!(newest[0].command, "echo 99");
    }
}
