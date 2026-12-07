# Shelduck

[![CI](https://github.com/awizzz/shelduck/actions/workflows/ci.yml/badge.svg)](https://github.com/awizzz/shelduck/actions/workflows/ci.yml)
[![Security audit](https://github.com/awizzz/shelduck/actions/workflows/security.yml/badge.svg)](https://github.com/awizzz/shelduck/actions/workflows/security.yml)
[![License: PolyForm Shield](https://img.shields.io/badge/license-PolyForm%20Shield-blue.svg)](LICENSE)

A terminal for Windows, Linux and macOS, with Linux commands built in. Tabs, split panes, a command palette and a settings screen you can actually click through. It opens its own shell by default, and runs PowerShell, Command Prompt, Git Bash and WSL on Windows, bash, zsh and fish on Linux.

Website and download: [shelduck.awizz.space](https://shelduck.awizz.space)

![Shelduck running its own shell](docs/images/terminal.png)

| | |
| --- | --- |
| ![A theme picked from the command palette in a few letters](docs/images/palette.gif) | ![Splits from the keyboard, a zoomed pane, and a tab dropped onto a pane](docs/images/splits.gif) |
| Every action and theme in the palette (`Ctrl+Shift+P`) | Splits, resizing and zoom from the keyboard, and a tab dropped onto a pane |
| ![Command blocks under the pointer, and a word found in every tab](docs/images/blocks.gif) | ![Tabs listed down the side of the window, with highlighted words](docs/images/sidetabs.gif) |
| Command blocks, and find in every tab (`Ctrl+Shift+Alt+F`) | Tabs on the side, and highlights |

## Install

### Windows

Download the latest installer from [Releases](https://github.com/awizzz/shelduck/releases/latest):

- `Shelduck_<version>_x64-setup.exe`: per-user installer (recommended)
- `Shelduck_<version>_x64_en-US.msi`: MSI for managed machines
- `Shelduck-<version>-windows-x64-portable.zip`: no installation, just unzip and run. Settings, tabs and history stay in its `data` folder, so it can live on a USB stick; the first start copies the settings of an installed Shelduck
- `Shelduck_<version>_arm64-setup.exe` and `Shelduck-<version>-windows-arm64-portable.zip`: the same for Windows on Arm (Snapdragon laptops, Surface Pro X)

Releases are not code-signed yet, so Windows SmartScreen may warn you the first time. Check the file against `SHA256SUMS.txt` from the same release before you continue:

```powershell
Get-FileHash '.\Shelduck_3.6.1_x64-setup.exe' -Algorithm SHA256
```

With winget, which comes with Windows 11 and current Windows 10. `--scope user` picks the per-user setup and `--scope machine` the MSI, and `winget upgrade Awizz.Shelduck` follows new releases:

```powershell
winget install Awizz.Shelduck
```

With [Scoop](https://scoop.sh), which installs the portable version, keeps its settings across updates and adds the `shelduck` command. `scoop update shelduck` follows new releases:

```powershell
scoop install https://github.com/awizzz/shelduck/releases/latest/download/shelduck.json
```

Requires Windows 10 1809 or later (ConPTY) and the WebView2 runtime, which ships with Windows 11 and current Windows 10 builds.

### Linux

From the same [Releases](https://github.com/awizzz/shelduck/releases/latest) page:

- `Shelduck_<version>_amd64.deb`: Debian, Ubuntu, Linux Mint, Pop!_OS
- `Shelduck-<version>-1.x86_64.rpm`: Fedora, openSUSE, RHEL and the like
- `Shelduck_<version>_amd64.AppImage`: any distribution, nothing to install
- `arm64` and `aarch64` versions of the three for 64-bit Arm machines

```sh
sudo apt install ./Shelduck_3.6.1_amd64.deb
sudo dnf install ./Shelduck-3.6.1-1.x86_64.rpm
chmod +x Shelduck_3.6.1_amd64.AppImage && ./Shelduck_3.6.1_amd64.AppImage
```

To get updates with the rest of the system, add Shelduck's repository instead. On Debian, Ubuntu and their relatives:

```sh
curl -fsSL https://shelduck.awizz.space/apt/shelduck.gpg | sudo tee /usr/share/keyrings/shelduck.gpg > /dev/null
echo "deb [signed-by=/usr/share/keyrings/shelduck.gpg] https://shelduck.awizz.space/apt stable main" | sudo tee /etc/apt/sources.list.d/shelduck.list
sudo apt update && sudo apt install shelduck
```

On Fedora, RHEL and openSUSE (with `zypper addrepo` for the last):

```sh
sudo curl -fsSL -o /etc/yum.repos.d/shelduck.repo https://shelduck.awizz.space/rpm/shelduck.repo
sudo dnf install shelduck
```

All three install their own updates. The AppImage replaces itself; the packages ask for your password through your system's dialog (pkexec), then apt or dnf installs the new version. `sha256sum -c SHA256SUMS.txt --ignore-missing` checks what you downloaded. You need a distribution from 2022 or later (glibc 2.35 and WebKitGTK 4.1): Ubuntu 22.04, Debian 12, Fedora 36 or newer. AppImages need FUSE 2, which Ubuntu 24.04 leaves out: `sudo apt install libfuse2t64`.

Your login shell opens by default. Bash and zsh get shell integration (command blocks, notifications, new tabs in the same folder), `Ctrl+Z` suspends a program in the Shelduck shell as in bash, and the deb and rpm packages add the `shelduck` command. What stays on Windows: the default terminal, the Explorer menu, administrator windows and Mica.

### macOS

From the same [Releases](https://github.com/awizzz/shelduck/releases/latest) page: `Shelduck_<version>_aarch64.dmg` for Macs with Apple silicon, `Shelduck_<version>_x64.dmg` for Intel Macs. Drag Shelduck to Applications. It isn't signed by Apple yet, so the first start is refused; allow it in **System Settings → Privacy & Security** (Open Anyway), or run once:

```sh
xattr -dr com.apple.quarantine /Applications/Shelduck.app
```

Updates install themselves, as on Windows, once Shelduck is in a folder it can write to, like Applications. The quick terminal's shortcut is ``Ctrl+` `` there, since ``Cmd+` `` switches windows. The Mac build is checked by the CI on every change but hasn't been used much yet: tell us what goes wrong in an issue. What stays on Windows applies here too.

## The Shelduck shell

If you know Linux, you already know this shell. `ls`, `cd`, `cat`, `cp`, `mv`, `rm`, `grep`, `find`, `sed`, `awk`, `diff`, `head`, `tail`, `sort`, `wc`, `tree`, `ps`, `kill` and about 70 more commands work on Windows with the options you're used to. Windows programs like `git`, `node`, `python` or `code` run as usual.

```text
~/projects/app on  main !1 ?1
❯ grep -rn TODO src | head -5
```

- **The real GNU behaviour.** The core commands come from [uutils coreutils](https://github.com/uutils/coreutils), a faithful MIT-licensed rewrite of GNU coreutils, and `sed`, `diff` and `cmp` from the uutils [sed](https://github.com/uutils/sed) and [diffutils](https://github.com/uutils/diffutils). `grep`, `find`, `tree`, `ps`, `kill`, `xargs` and `open` are written for Shelduck.
- **A real `awk`.** The POSIX language (patterns, fields, arrays, functions, `printf`, `getline`, pipes to and from commands) and the gawk functions people reach for: `gensub`, `strftime`, `asort`, `match` with groups. It was checked line by line against GNU awk.
- **Shell syntax you expect.** Pipes, `&&`, `||`, `;`, redirections (`>`, `>>`, `2>&1`, `&>`, here-documents), `$VAR`, `export`, `$(…)`, `~`, `*.txt`, `**/*.rs` for every subfolder, `{a,b}` and `{1..10}`, aliases, `!!` and `!$`. `/c/Users` and `/dev/null` work too.
- **Real scripts.** `if`, `for`, `while`, `case`, functions with `local` variables, arrays and associative arrays, `$((…))`, `[[ … ]]`, `read`, `mapfile`, `${name%.txt}` and the other `${…}` forms, `getopts`, `set -e`, `trap`. Run a script with `shelduck-sh deploy.sh` or `./deploy.sh`.
- **Jobs, as in bash.** `cmd &` runs while you keep typing; `jobs`, `wait`, `fg` and `kill %1` handle them. `Ctrl+Z` pauses the command in front (in the Shelduck shell), then `fg` or `bg` resumes it, and `kill -STOP` and `kill -CONT` work too. A job can't take the keyboard, and Ctrl+C only stops what runs in front.
- **Nicer than a plain prompt, and yours to shape.** It shows the folder, Git branch and changes, how long slow commands took, and failed exit codes; `~/.shelduckrc` can add the time, background jobs, an admin marker or the Node, Python and Rust versions of your project, reorder and recolor it all, or hand it to Starship. Commands are colored as you type (green if they exist, red if not), suggestions from your history appear in grey (→ to accept).
- **Tab completion that knows things.** Commands and paths, the options of every built-in command (`ls --<Tab>`), Git subcommands and branches, the scripts of your `package.json` (`npm run`, `pnpm`, `yarn`, `bun`), the commands of `cargo`, `winget`, `docker`, `kubectl`, `gh`, `az`, `terraform`, `helm`, `dotnet`, `go`, `pip`, `uv` and more, Makefile targets, `$VARIABLES` and your SSH hosts. Add your own in `~/.shelduck-completions`.
- **Examples when you need them.** `help grep` shows a few commands for what people do with grep, the way tldr does, for 40 commands.
- **Finds what you did before.** `Ctrl+R` searches your history as you type, fuzzily: `gpo` finds `git push origin`. `z proj` jumps to the folder you visit most that matches, learned from your `cd`s.
- **`ls` and `tree` with icons and colors** on screen. When the output goes to a file or another command, it stays plain.
- **Helpful errors.** Typing `gti` suggests `git`, and `dir`, `cls` or `findstr` point to `ls`, `clear` and `grep`.

Your history is saved in `%APPDATA%\Shelduck\history.txt`, and the folders `z` knows in `dirs.txt` next to it. Aliases and variables can go in `~/.shelduckrc`, which runs at startup:

```sh
alias gs='git status'
export EDITOR=code

# The prompt: segments in order, their colors, the symbol, and one line instead of two.
SHELDUCK_PROMPT="folder git node python rust jobs duration status time"
SHELDUCK_PROMPT_COLORS="folder=bold+cyan time=dim git=#c678dd"
SHELDUCK_PROMPT_SYMBOL="❯"
SHELDUCK_PROMPT_LINES=2
```

Prompt segments: `folder`, `git`, `duration`, `status`, `time`, `user`, `host`, `admin`, `jobs`, `node`, `python` and `rust`. Colors take a name (`red`, `bright-blue`, `gray`…), `#rrggbb` or a number from 0 to 255, plus `bold`, `dim`, `italic` or `underline`, joined by `+`. `SHELDUCK_PROMPT=starship` uses [Starship](https://starship.rs) when it's installed.

`shelduck-sh.exe` also works on its own in Windows Terminal or any other terminal. Set `SHELDUCK_ICONS=1` there if your font includes Nerd Font icons.

A short script, to give an idea:

```sh
#!/usr/bin/env shelduck
set -e
for file in *.log; do
  size=$(wc -c < "$file")
  if (( size > 1000000 )); then
    echo "${file%.log} is $(( size / 1024 )) KB"
  fi
done
```

Your own completions go in `~/.shelduck-completions`, one per line: the command, the words before the one to complete, that word, and what it means after a colon.

```text
deploy staging: the staging servers
deploy production: the real thing
deploy production eu
```

## What you get

- **Your shells, detected automatically.** The Shelduck shell, PowerShell 7, Windows PowerShell, Command Prompt, Git Bash and WSL, plus one entry for each WSL distribution and for each host in your `~/.ssh/config`. The Shelduck shell is the default, and you can pick another in Settings.
- **Your own profiles and SSH connections.** Settings → Profiles runs any program in a tab, with its own arguments, starting folder, color and icon, and you see how the arguments will be split before you save. Add SSH connection does the same for a server: user, port, key file and port forwards, with the ssh command shown as you type. A connection that drops reconnects on its own, and any profile can set its own environment variables. For a server you reach once, type `user@server` in the palette.
- **A look per profile.** Give any profile its own theme, font and size. Its tabs wear them, and the whole window takes its colors while one is in front. Admin windows are red, so an elevated shell never passes for an ordinary one.
- **Any shell as administrator.** The shield next to a shell in the new-tab menu opens it in an admin window, after the usual Windows confirmation. Every tab there is elevated and the title bar says so, while your other tabs stay as they are. Open as administrator on a tab does the same in its folder, File Explorer has an entry for it too, and Settings → Keyboard can give it a shortcut.
- **Workspaces.** Save the open tabs under a name, with their splits and folders, and open them again in one click from the new-tab menu or the palette, or every time the app starts. Each pane can start a command too, like `npm run dev`. Going into the folder a workspace was saved in offers to open it.
- **Tabs, split panes and windows.** Drag tabs to reorder them, middle-click to close, and right-click for more. They can sit across the top or in a list down the side, and gather in groups with a name and a color that fold away with a click. Double-click a tab to rename it, give it a color, or pin it so it stays on the left and can't be closed by accident. Split any pane right or down, up to eight panes per tab, and drag the dividers or press `Alt+Shift+Arrow` to resize them; the palette swaps panes and evens them out. Panes can show their title and folder, and a pane that shows a log can be made read-only. A pane can move to a tab of its own, a tab dragged onto a pane splits it, and a tab dragged out of the window gets its own, or joins another window: the shells keep running.
- **Images and progress.** Sixel, iTerm2 and kitty images show in the terminal (`imgcat photo.png` in the Shelduck shell, yazi, `kitten icat`), programs that report progress (winget, for one) fill a bar on their tab and on the taskbar button, and vim or tmux over SSH can copy to your clipboard, never read it.
- **Command palette** (`Ctrl+Shift+P`). Every action, shell and theme in one searchable list, and `Ctrl+Shift+Space` jumps to any tab by a few letters of its name or folder. The commands you save in Settings run from there too, or from a shortcut of their own, with blanks like `{{host}}` filled in as they start.
- **A quick terminal on a shortcut.** `` Win+` `` drops a terminal down from the top of the screen over any app, and puts it away again. It keeps its own tabs, and its height and shortcut are yours to pick. On Linux it works on X11, and on Wayland with desktops that offer global shortcuts to apps (KDE Plasma 6, GNOME 48 and later), which ask you to confirm the shortcut once.
- **Eleven themes, and 850 more in a gallery**: Nord, Rosé Pine, Catppuccin, Solarized, Kanagawa, GitHub and the rest, searchable and sorted into dark and light. Click one and the terminal wears it at once. You can also import schemes from Windows Terminal or iTerm2, and **edit any theme**: change its 16 colors, background, text and accent with a live preview, get warned when a color is hard to read, and export the result for Windows Terminal. The window chrome follows the terminal colors, so a light theme gives you a light app, and Follow Windows switches between a dark and a light theme with Windows' app mode. You can also pick an accent color, adjust transparency, and choose a Mica, solid or image background. The image can be a photo or an animated GIF, dimmed, blurred and fitted to the window as you like.
- **In English or French**, following Windows or your desktop, or picked in Settings.
- **Extensions.** Themes, saved commands, highlights and plugins other people made, found and installed in Settings > Extensions. A plugin runs apart from the terminal and only does what you allow it to: see [making an extension](docs/extensions.md) to write one.
- **An account, if you want one.** Sign in with GitHub to keep your settings the same on every computer without a sync file, and to publish extensions. Nothing needs an account otherwise.
- **Settings without a config file, and on every PC.** Fonts, cursor, padding, scrollback, profiles, starting folder and shortcuts, all found from one search box, and every change applies immediately. Point Sync settings at a file in OneDrive, Dropbox or a Git repository, and your other PCs get the same themes, shortcuts and saved commands, with no account, or save a backup file and restore it when you need it. If you'd rather type, every setting is in a `settings.json` that Shelduck keeps in step with the window.
- **For everyone.** Screen reader support for Narrator, NVDA and JAWS, which also hear when a long command ends or one fails, two high contrast themes that keep every color at 7:1, and terminals that follow Windows' contrast themes on their own.
- **Safe paste.** Pasting several lines shows exactly what will run before it reaches the shell, lets you change it, or joins a command a web page broke over several lines back into one. A single pasted line never runs on its own.
- **Shell integration, built in.** PowerShell, Git Bash and WSL (bash) mark their commands and report their folder without any setup, so notifications, command jumps and new tabs in the current folder work there as they do in the Shelduck shell. Your own profile and startup files still run.
- **Knows when you're done.** When a long command finishes in a tab you're not looking at, you get a Windows notification and a green or red dot on the tab.
- **Updates itself.** When a new version is out, the app offers to install it and restarts. You can also check from Settings → About.
- **Opens from Explorer and from any shell.** Right-click a folder and choose Open in Shelduck, or type `shelduck .` in cmd, PowerShell, Git Bash or WSL. Both open a tab in the window you already have. Open in Shelduck (Administrator) opens an admin window there instead.
- **Your default terminal, if you want.** On Windows 11, Settings → Behavior makes Shelduck the default terminal: `cmd`, scripts and other console programs started from the Start menu or Explorer open in a tab. If you'd rather stay in Windows Terminal, the same page adds Shelduck to its profiles.
- **Click a path to open it.** `Ctrl+Click` on `src/main.rs:42` in a compiler error or a `grep` result opens the file at that line, in VS Code, Cursor, the app Windows uses or a command you choose. Folders open in File Explorer.
- **Windows habits.** `Ctrl+C` copies when text is selected and interrupts otherwise, `Ctrl+V` pastes, and dropping files inserts their quoted paths; on an SSH pane, Shelduck offers to copy them to the server with scp. Copy with colors, in the right-click menu, pastes into Word or a chat with the terminal's colors, and `Ctrl+Shift+M` selects with the keyboard alone.
- **Type in every pane at once.** `Ctrl+Shift+B` sends what you type to all the panes of a tab, and Type in every tab, in the palette, to every tab of the window, to run the same command on several servers or shells. A colored outline shows when it's on.
- **Every command is a block.** Point at a finished command to see how long it took, copy it, copy its output or both as Markdown, or run it again.
- **Find in every tab** (`Ctrl+Shift+Alt+F`), save a pane's output to a text file or a web page with its colors from its right-click menu, or log everything it prints to a file until you stop.
- **One history for every shell.** The commands you run in the Shelduck shell, PowerShell, Git Bash, WSL, bash, zsh and SSH sessions land in one list, with the folder and the shell they ran in. `Ctrl+Shift+H` searches it: `Enter` runs a command again in the pane in front, `Shift+Enter` types it without running. It starts with what your shells' own history files hold, stays on your computer, and skips a command typed after a space.
- **Record a pane** as an asciinema `.cast` file, with its timing, to share a demo or a bug. Play a recording opens one in a tab of its own: `Space` pauses, and long pauses are shortened. The file plays on asciinema.org and with `asciinema play` too.
- **Watch a tab.** Get a notification when a tab you're not looking at prints something, or when a long job has been quiet for 30 seconds.
- **Highlights.** Words like `error` or `FAILED` stand out in color in every pane, with a mark by the scrollbar, and can notify you when they show up in another tab.
- **Jump between commands.** `Ctrl+↑` and `Ctrl+↓` scroll from one prompt to the next, a click on a prompt selects that command's output, and failed commands leave a red mark by the scrollbar. Copy last command output is in the palette and the right-click menu.
- **Opens where you are.** New tabs and splits start in the folder of the shell you're in, and the new-tab menu keeps the folders you were in lately. Otherwise shells start in your user folder, or your Desktop, Documents or any folder you pick.
- **Picks up where you left off.** Your tabs, their names and colors, your splits and the folder each one was in are restored on launch, and each pane shows what it printed last time above a fresh shell.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| New tab | `Ctrl+Shift+T` |
| Close tab | `Ctrl+Shift+W` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Go to tab 1–9 | `Ctrl+Alt+1` … `Ctrl+Alt+9` |
| Rename the tab (full-screen programs like htop keep `F2`) | `F2` |
| Move the tab left / right | `Ctrl+Shift+PageUp` / `Ctrl+Shift+PageDown` |
| Split right / down | `Ctrl+Shift+D` / `Ctrl+Shift+E` |
| Move to the pane left, right, above or below | `Alt+Arrow` |
| Resize the pane in front | `Alt+Shift+Arrow` |
| Close pane | `Ctrl+Shift+Q` |
| Find (`Alt+C` match case, `Alt+W` whole word, `Alt+R` regex) | `Ctrl+Shift+F` |
| Previous / next command | `Ctrl+↑` / `Ctrl+↓` |
| Type in every pane | `Ctrl+Shift+B` |
| Zoom the pane in front | `Ctrl+Shift+Z` |
| Find in every tab | `Ctrl+Shift+Alt+F` |
| Switch to a tab | `Ctrl+Shift+Space` |
| Search the commands you ran, in every shell | `Ctrl+Shift+H` |
| Mark mode (select with the keyboard) | `Ctrl+Shift+M` |
| Pause the command in front (Shelduck shell) | `Ctrl+Z` |
| Reopen the tab closed last | `Ctrl+Shift+Alt+T` |
| Command palette | `Ctrl+Shift+P` |
| Settings | `Ctrl+,` |
| Zoom in / out / reset | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` (or `Ctrl+Wheel`) |
| Zoom the text of one pane | `Ctrl+Shift+Wheel` |
| Open a link or a file path | `Ctrl+Click` |
| Quick terminal, from any app | `` Win+` `` (the key under Escape) |

All of these except going to a tab by number, moving between panes and opening links can be changed in **Settings → Keyboard**, and the quick terminal's in **Settings → Behavior**. The recorder warns you when two actions share a shortcut.

## What's next

Next up: more for plugins as their authors ask, more languages, and kitty's animations. See the [roadmap](docs/roadmap.md), and open an issue for anything you'd like to see.

## Build from source

You need Node.js 24 and Rust 1.98.1 (pinned in `rust-toolchain.toml`). On Windows, the MSVC build tools and WebView2. On Linux, WebKitGTK 4.1 and a few libraries; on Debian or Ubuntu:

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev patchelf
```

Then:

```sh
git clone https://github.com/awizzz/shelduck.git
cd shelduck
npm ci
npm run tauri dev      # builds the shell, then runs the app with hot reload
npm run tauri build    # build the installers into src-tauri/target/release/bundle
```

`npm run dev` opens the interface in a browser with a fake session. That's handy for UI work, but no shell runs there.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the checks CI runs and [docs/architecture.md](docs/architecture.md) for how the code is organized.

## License

[PolyForm Shield 1.0.0](LICENSE). Use Shelduck for anything, including at work, read the code and send pull requests; just don't use the code to build a product that competes with it. Versions up to 1.1.0 were released under the MIT License and stay under it.

Shelduck ships [uutils coreutils](https://github.com/uutils/coreutils) and [sed](https://github.com/uutils/sed) (MIT), [uutils diffutils](https://github.com/uutils/diffutils) (MIT or Apache 2.0) icons from [Nerd Fonts](https://www.nerdfonts.com) (MIT, see `src/assets/fonts/LICENSE-nerd-fonts.txt`), the typefaces [Alegreya Sans](https://github.com/huertatipografica/Alegreya-Sans) and [IBM Plex Mono](https://github.com/IBM/plex) (SIL Open Font License 1.1, see `public/fonts/`), and the color schemes of the theme gallery from [iTerm2-Color-Schemes](https://github.com/mbadolato/iTerm2-Color-Schemes) (MIT, see `src/assets/LICENSE-color-schemes.txt`; each scheme belongs to its author).
