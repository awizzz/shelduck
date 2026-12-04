# Roadmap

Shelduck covers daily use: shells, scripts, tabs, mixed splits, several windows, pinned tabs, tabs dropped onto panes, profiles with their own look, SSH connections that reconnect or start from the palette, environment variables per profile, closed tabs that come back, workspaces that start commands, a quick terminal, images, background images, pane zoom, one command history for every shell, pane recordings, a portable copy, tab groups, icons for profiles, a French interface, kitty images, files dropped on SSH panes, settings in a JSON file, workspaces that find you, a macOS build, saved commands with blanks and shortcuts, command blocks, find in every tab, a tab switcher, pane logs, restored output, watched tabs, highlights, mark mode, tabs on the side, command durations, search in Settings, backups, panes from the keyboard, pane titles, read-only panes, clickable file paths, shell integration, settings sync, accessibility, Windows on Arm, Linux with its own repositories and quick terminal, a profile in Windows Terminal, notifications, updates, and a winget package. This is what comes next, roughly in order. Nothing here is a promise or has a date, and ideas move up when people ask for them: open an issue or vote on one with a 👍.

## Next (3.5)

- **More languages**, contributed by users: each one is a dictionary in `src/locales`, next to the French one.
- **More of kitty's images:** images read from files, animation, and deleting images.
- **More of macOS:** the quick terminal, updates that install themselves, and a build for Intel Macs.

## Later

- **Signed releases** (Authenticode on Windows, Apple's notarization on macOS), once the certificates fit the project's budget. Until then SmartScreen may warn on first run, macOS asks you to allow the app once, and every release lists its SHA-256 checksums.

## Exploring

Ideas that need more thought before they get a slot.

- **Downloads from an SSH pane**, the other way round from dropping files on it.
- **A workspace per project folder kept up to date**, saved again as you change its tabs.

## Not planned

- Accounts, a cloud service of our own, or telemetry. Nothing leaves your machine except the update check, and your settings if you sync them through a file you chose.
- An extension marketplace.
- Becoming an editor or IDE.
