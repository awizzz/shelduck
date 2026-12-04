# Roadmap

Shelduck covers daily use: shells, scripts, tabs, mixed splits, several windows, pinned tabs, tabs dropped onto panes, profiles with their own look, SSH connections that reconnect or start from the palette, environment variables per profile, closed tabs that come back, workspaces that start commands, a quick terminal, images, background images, pane zoom, one command history for every shell, pane recordings, a portable copy, tab groups, icons for profiles, saved commands with blanks and shortcuts, command blocks, find in every tab, a tab switcher, pane logs, restored output, watched tabs, highlights, mark mode, tabs on the side, command durations, search in Settings, backups, panes from the keyboard, pane titles, read-only panes, clickable file paths, shell integration, settings sync, accessibility, Windows on Arm, Linux with its own repositories and quick terminal, a profile in Windows Terminal, notifications, updates, and a winget package. This is what comes next, roughly in order. Nothing here is a promise or has a date, and ideas move up when people ask for them: open an issue or vote on one with a 👍.

## Next (3.4)

- **A French interface**, picked from Windows' or the desktop's language or in Settings, then more languages contributed by users.

## Later

- **Signed releases** (Authenticode), once a code-signing certificate fits the project's budget. Until then SmartScreen may warn on first run, and every release lists its SHA-256 checksums.

## Exploring

Ideas that need more thought before they get a slot.

- A macOS build, now that Linux shares most of the code with Windows.
- **The kitty image protocol**, which yazi and `kitten icat` use, next to Sixel and iTerm2 images.
- **Drop a file on an SSH pane** to upload it with scp into the folder the remote shell is in.
- **Workspaces that find you:** going into a project's folder offers to open the workspace saved for it.
- **Settings in a text file**, for people who would rather edit JSON, kept in step with the Settings window.

## Not planned

- Accounts, a cloud service of our own, or telemetry. Nothing leaves your machine except the update check, and your settings if you sync them through a file you chose.
- An extension marketplace.
- Becoming an editor or IDE.
