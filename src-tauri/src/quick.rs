//! The quick terminal: a window that drops down from the top of the screen on a global
//! shortcut, over whatever is in front, and goes away on the same shortcut.
//!
//! Its shortcut names a physical key, as `KeyboardEvent.code` does: `Win+Backquote` is
//! the key under Escape on every layout (` in QWERTY, ² in AZERTY). It becomes the
//! layout's virtual key only when it's registered.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "quick";

/// Share of the screen's height the window takes, at most and at least.
const TALLEST: f64 = 0.9;
const SHORTEST: f64 = 0.25;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Key {
    /// A key that types a character, by scan code: its virtual key depends on the layout.
    Scan(u32),
    /// F1–F24 and the navigation keys, the same on every layout.
    Virtual(u32),
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct Shortcut {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub win: bool,
    pub key: Key,
}

fn key(code: &str) -> Option<Key> {
    const ROWS: [(&str, u32); 3] = [("QWERTYUIOP", 0x10), ("ASDFGHJKL", 0x1e), ("ZXCVBNM", 0x2c)];
    if let Some(letter) = code.strip_prefix("Key").filter(|rest| rest.len() == 1) {
        return ROWS.iter().find_map(|(row, first)| {
            row.find(letter)
                .map(|index| Key::Scan(first + index as u32))
        });
    }
    if let Some(digit) = code
        .strip_prefix("Digit")
        .and_then(|rest| rest.parse::<u32>().ok())
    {
        return (digit <= 9).then(|| Key::Scan(if digit == 0 { 0x0b } else { digit + 1 }));
    }
    if let Some(number) = code
        .strip_prefix('F')
        .and_then(|rest| rest.parse::<u32>().ok())
    {
        // VK_F1 is 0x70.
        return (1..=24)
            .contains(&number)
            .then(|| Key::Virtual(0x6f + number));
    }
    Some(match code {
        "Backquote" => Key::Scan(0x29),
        "Minus" => Key::Scan(0x0c),
        "Equal" => Key::Scan(0x0d),
        "BracketLeft" => Key::Scan(0x1a),
        "BracketRight" => Key::Scan(0x1b),
        "Semicolon" => Key::Scan(0x27),
        "Quote" => Key::Scan(0x28),
        "Backslash" => Key::Scan(0x2b),
        "Comma" => Key::Scan(0x33),
        "Period" => Key::Scan(0x34),
        "Slash" => Key::Scan(0x35),
        "IntlBackslash" => Key::Scan(0x56),
        "Space" => Key::Scan(0x39),
        "PageUp" => Key::Virtual(0x21),
        "PageDown" => Key::Virtual(0x22),
        "End" => Key::Virtual(0x23),
        "Home" => Key::Virtual(0x24),
        "ArrowLeft" => Key::Virtual(0x25),
        "ArrowUp" => Key::Virtual(0x26),
        "ArrowRight" => Key::Virtual(0x27),
        "ArrowDown" => Key::Virtual(0x28),
        "Insert" => Key::Virtual(0x2d),
        "Delete" => Key::Virtual(0x2e),
        _ => return None,
    })
}

/// Reads "Ctrl+Alt+Win+Backquote". A global shortcut needs Ctrl, Alt or Win, so it
/// can't take a key away from every other program.
pub fn parse(text: &str) -> Option<Shortcut> {
    let mut parts: Vec<&str> = text.split('+').map(str::trim).collect();
    let key = key(parts.pop()?)?;
    let mut shortcut = Shortcut {
        ctrl: false,
        alt: false,
        shift: false,
        win: false,
        key,
    };
    for part in parts {
        let flag = match part {
            "Ctrl" => &mut shortcut.ctrl,
            "Alt" => &mut shortcut.alt,
            "Shift" => &mut shortcut.shift,
            "Win" => &mut shortcut.win,
            _ => return None,
        };
        if *flag {
            return None;
        }
        *flag = true;
    }
    (shortcut.ctrl || shortcut.alt || shortcut.win).then_some(shortcut)
}

pub struct QuickTerminal {
    height: Mutex<f64>,
    hotkey: hotkey::Listener,
    /// The app stays in the notification area when its last window closes.
    keep_running: AtomicBool,
}

impl QuickTerminal {
    pub fn new(app: AppHandle) -> Self {
        #[cfg(target_os = "macos")]
        let _ = hotkey::APP.set(app.clone());
        Self {
            keep_running: AtomicBool::new(false),
            height: Mutex::new(0.5),
            hotkey: hotkey::Listener::start(move || {
                let app = app.clone();
                let _ = app.clone().run_on_main_thread(move || toggle(&app));
            }),
        }
    }
}

impl QuickTerminal {
    /// Whether closing the last window leaves the app running, for its shortcut.
    pub fn keeps_running(&self) -> bool {
        self.keep_running.load(Ordering::Relaxed)
    }
}

fn height(app: &AppHandle) -> f64 {
    app.state::<QuickTerminal>()
        .height
        .lock()
        .map(|height| *height)
        .unwrap_or(0.5)
}

/// Puts the window along the top of the screen the pointer is on.
fn place(app: &AppHandle, window: &tauri::WebviewWindow) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let area = monitor.work_area();
    let height = (f64::from(area.size.height) * height(app)).round() as u32;
    let _ = window.set_position(area.position);
    let _ = window.set_size(tauri::PhysicalSize::new(area.size.width, height));
}

pub fn toggle(app: &AppHandle) {
    match app.get_webview_window(LABEL) {
        Some(window) if window.is_visible().unwrap_or(false) => {
            if window.is_focused().unwrap_or(false) {
                // The page slides the window away, then hides it.
                let _ = app.emit_to(LABEL, "quick-terminal-hide", ());
            } else {
                let _ = window.set_focus();
            }
        }
        Some(window) => {
            place(app, &window);
            let _ = window.show();
            let _ = window.set_focus();
            let _ = app.emit_to(LABEL, "quick-terminal-show", ());
        }
        None => {
            let mut builder =
                WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()));
            if let Some(dir) = crate::portable::webview_dir() {
                builder = builder.data_directory(dir);
            }
            // A see-through window takes one of Apple's private APIs on macOS: there it's opaque.
            #[cfg(not(target_os = "macos"))]
            {
                builder = builder.transparent(true);
            }
            let built = builder
                .title("Shelduck")
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .visible(false)
                .initialization_script(crate::platform::page_script())
                .initialization_script("window.__SHELDUCK_WINDOW__ = 'quick';")
                .build();
            if let Ok(window) = built {
                place(app, &window);
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    }
}

/// Registers the shortcut, or removes it when `enabled` is false (which also closes the
/// window). Fails with a message the settings can show when another app owns the keys.
#[tauri::command]
pub async fn set_quick_terminal(
    app: AppHandle,
    state: State<'_, QuickTerminal>,
    enabled: bool,
    shortcut: String,
    height: f64,
    keep_running: bool,
) -> Result<(), String> {
    if let Ok(mut current) = state.height.lock() {
        *current = height.clamp(SHORTEST, TALLEST);
    }
    let in_tray = enabled && keep_running;
    state.keep_running.store(in_tray, Ordering::Relaxed);
    if in_tray {
        crate::tray::show(&app).map_err(|error| error.to_string())?;
    } else {
        crate::tray::hide(&app);
    }
    if !enabled {
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.destroy();
        }
        return state.hotkey.set(None);
    }
    let shortcut = parse(&shortcut).ok_or("Choose a shortcut with Ctrl, Alt or Win.")?;
    state.hotkey.set(Some(shortcut))?;
    // A new height applies at once to a window that's showing.
    if let Some(window) = app.get_webview_window(LABEL) {
        if window.is_visible().unwrap_or(false) {
            place(&app, &window);
        }
    }
    Ok(())
}

/// Called by the quick terminal's page once it has slid out of view.
#[tauri::command]
pub fn hide_quick_terminal(app: AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
}

#[cfg(windows)]
mod hotkey {
    //! RegisterHotKey on a thread of its own: Windows posts WM_HOTKEY to the thread
    //! that registered the keys, so that thread waits for messages and nothing else.

    use super::{Key, Shortcut};
    use std::sync::mpsc;
    use std::time::Duration;
    use windows_sys::Win32::{
        System::Threading::GetCurrentThreadId,
        UI::{
            Input::KeyboardAndMouse::{
                GetKeyboardLayout, MapVirtualKeyExW, RegisterHotKey, UnregisterHotKey,
                MAPVK_VSC_TO_VK_EX, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
            },
            WindowsAndMessaging::{
                GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_APP, WM_HOTKEY,
            },
        },
    };

    const SET: u32 = WM_APP + 1;
    const ID: i32 = 1;

    struct Request {
        shortcut: Option<Shortcut>,
        reply: mpsc::Sender<Result<(), String>>,
    }

    pub struct Listener {
        thread: Option<u32>,
    }

    impl Listener {
        pub fn start(on_press: impl Fn() + Send + 'static) -> Self {
            let (ready, started) = mpsc::channel();
            std::thread::spawn(move || {
                let mut msg: MSG = unsafe { std::mem::zeroed() };
                // SAFETY: plain Win32 calls on this thread's own message queue. The first
                // PeekMessage creates the queue, so PostThreadMessage can reach it.
                unsafe {
                    PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
                    let _ = ready.send(GetCurrentThreadId());
                    while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                        match msg.message {
                            WM_HOTKEY => on_press(),
                            SET => {
                                // SAFETY: `set` boxed this request and gave up ownership.
                                let request = Box::from_raw(msg.lParam as *mut Request);
                                let _ = request.reply.send(apply(request.shortcut));
                            }
                            _ => {}
                        }
                    }
                }
            });
            Self {
                thread: started.recv_timeout(Duration::from_secs(2)).ok(),
            }
        }

        pub fn set(&self, shortcut: Option<Shortcut>) -> Result<(), String> {
            let thread = self.thread.ok_or("The shortcut listener didn't start.")?;
            let (reply, answer) = mpsc::channel();
            let request = Box::into_raw(Box::new(Request { shortcut, reply }));
            // SAFETY: on success the thread takes the box back; on failure it's ours again.
            unsafe {
                if PostThreadMessageW(thread, SET, 0, request as isize) == 0 {
                    drop(Box::from_raw(request));
                    return Err("The shortcut listener has stopped.".to_owned());
                }
            }
            answer
                .recv_timeout(Duration::from_secs(2))
                .map_err(|_| "The shortcut listener didn't answer.".to_owned())?
        }
    }

    fn apply(shortcut: Option<Shortcut>) -> Result<(), String> {
        // SAFETY: the hotkey belongs to this thread; unregistering a missing one is harmless.
        unsafe { UnregisterHotKey(std::ptr::null_mut(), ID) };
        let Some(shortcut) = shortcut else {
            return Ok(());
        };
        let vk = match shortcut.key {
            Key::Virtual(vk) => vk,
            // SAFETY: reads the keyboard layout of this thread, which follows the user's.
            Key::Scan(scan) => unsafe {
                MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, GetKeyboardLayout(0))
            },
        };
        if vk == 0 {
            return Err("This key doesn't exist on your keyboard layout.".to_owned());
        }
        let mut modifiers = MOD_NOREPEAT;
        for (on, flag) in [
            (shortcut.ctrl, MOD_CONTROL),
            (shortcut.alt, MOD_ALT),
            (shortcut.shift, MOD_SHIFT),
            (shortcut.win, MOD_WIN),
        ] {
            if on {
                modifiers |= flag;
            }
        }
        // SAFETY: a thread hotkey (no window); WM_HOTKEY comes to this thread's queue.
        if unsafe { RegisterHotKey(std::ptr::null_mut(), ID, modifiers, vk) } == 0 {
            return Err("Another app already uses this shortcut.".to_owned());
        }
        Ok(())
    }
}

/// The key as Linux numbers it (evdev): the PC scan codes of the keys that type, and
/// their own codes for the rest. X11 key codes are these plus 8.
#[cfg(any(target_os = "linux", test))]
fn evdev_code(key: Key) -> Option<u32> {
    Some(match key {
        Key::Scan(code) => code,
        // F1–F10, F11 and F12, then F13–F24.
        Key::Virtual(vk @ 0x70..=0x79) => vk - 0x70 + 59,
        Key::Virtual(0x7a) => 87,
        Key::Virtual(0x7b) => 88,
        Key::Virtual(vk @ 0x7c..=0x87) => vk - 0x7c + 183,
        Key::Virtual(0x21) => 104,
        Key::Virtual(0x22) => 109,
        Key::Virtual(0x23) => 107,
        Key::Virtual(0x24) => 102,
        Key::Virtual(0x25) => 105,
        Key::Virtual(0x26) => 103,
        Key::Virtual(0x27) => 106,
        Key::Virtual(0x28) => 108,
        Key::Virtual(0x2d) => 110,
        Key::Virtual(0x2e) => 111,
        Key::Virtual(_) => return None,
    })
}

/// The key by its DOM name (`KeyboardEvent.code`), as the settings write it: "Backquote", "KeyT".
#[cfg(any(target_os = "macos", test))]
fn code_name(key: Key) -> Option<String> {
    const LETTERS: [(u32, &str); 3] =
        [(0x10, "QWERTYUIOP"), (0x1e, "ASDFGHJKL"), (0x2c, "ZXCVBNM")];
    Some(match key {
        Key::Scan(code @ 0x02..=0x0b) => format!("Digit{}", (code - 1) % 10),
        Key::Scan(code) => {
            if let Some(letter) = LETTERS.iter().find_map(|(first, row)| {
                code.checked_sub(*first)
                    .and_then(|index| row.chars().nth(index as usize))
            }) {
                return Some(format!("Key{letter}"));
            }
            match code {
                0x29 => "Backquote",
                0x0c => "Minus",
                0x0d => "Equal",
                0x1a => "BracketLeft",
                0x1b => "BracketRight",
                0x27 => "Semicolon",
                0x28 => "Quote",
                0x2b => "Backslash",
                0x33 => "Comma",
                0x34 => "Period",
                0x35 => "Slash",
                0x56 => "IntlBackslash",
                0x39 => "Space",
                _ => return None,
            }
            .to_owned()
        }
        Key::Virtual(vk @ 0x70..=0x87) => format!("F{}", vk - 0x6f),
        Key::Virtual(vk) => match vk {
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "ArrowLeft",
            0x26 => "ArrowUp",
            0x27 => "ArrowRight",
            0x28 => "ArrowDown",
            0x2d => "Insert",
            0x2e => "Delete",
            _ => return None,
        }
        .to_owned(),
    })
}

/// The shortcut as the GlobalShortcuts portal reads it: "CTRL+ALT+grave".
#[cfg(any(target_os = "linux", test))]
fn portal_trigger(shortcut: &Shortcut) -> Option<String> {
    const LETTERS: [(u32, &str); 3] =
        [(0x10, "qwertyuiop"), (0x1e, "asdfghjkl"), (0x2c, "zxcvbnm")];
    let name = match shortcut.key {
        Key::Scan(code @ 0x02..=0x0b) => ((code - 1) % 10).to_string(),
        Key::Scan(code) => LETTERS
            .iter()
            .find_map(|(first, row)| {
                code.checked_sub(*first)
                    .and_then(|index| row.chars().nth(index as usize))
                    .map(String::from)
            })
            .or_else(|| {
                let name = match code {
                    0x29 => "grave",
                    0x0c => "minus",
                    0x0d => "equal",
                    0x1a => "bracketleft",
                    0x1b => "bracketright",
                    0x27 => "semicolon",
                    0x28 => "apostrophe",
                    0x2b => "backslash",
                    0x33 => "comma",
                    0x34 => "period",
                    0x35 => "slash",
                    0x56 => "less",
                    0x39 => "space",
                    _ => return None,
                };
                Some(name.to_owned())
            })?,
        Key::Virtual(vk @ 0x70..=0x87) => format!("F{}", vk - 0x6f),
        Key::Virtual(vk) => match vk {
            0x21 => "Page_Up",
            0x22 => "Page_Down",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "Left",
            0x26 => "Up",
            0x27 => "Right",
            0x28 => "Down",
            0x2d => "Insert",
            0x2e => "Delete",
            _ => return None,
        }
        .to_owned(),
    };
    let modifiers = [
        (shortcut.ctrl, "CTRL"),
        (shortcut.alt, "ALT"),
        (shortcut.shift, "SHIFT"),
        (shortcut.win, "LOGO"),
    ];
    let mut parts: Vec<String> = modifiers
        .iter()
        .filter(|(on, _)| *on)
        .map(|(_, name)| (*name).to_owned())
        .collect();
    parts.push(name);
    Some(parts.join("+"))
}

#[cfg(target_os = "linux")]
mod hotkey {
    //! A global shortcut on Linux. On X11 the key is grabbed on the root window, through
    //! an X connection of its own. Wayland lets no app do that: the desktop binds it
    //! instead, through the GlobalShortcuts portal (KDE Plasma 6, GNOME 48 and later),
    //! and asks the user to confirm it once.

    use super::Shortcut;
    use std::sync::mpsc;
    use std::time::Duration;

    pub(super) enum Request {
        Set(Option<Shortcut>, mpsc::Sender<Result<(), String>>),
    }

    pub struct Listener {
        requests: mpsc::Sender<Request>,
    }

    impl Listener {
        pub fn start(on_press: impl Fn() + Send + 'static) -> Self {
            let (requests, received) = mpsc::channel();
            let wayland =
                std::env::var_os("WAYLAND_DISPLAY").is_some_and(|display| !display.is_empty());
            std::thread::spawn(move || {
                if wayland {
                    portal::run(received, on_press);
                } else {
                    x11::run(received, on_press);
                }
            });
            Self { requests }
        }

        pub fn set(&self, shortcut: Option<Shortcut>) -> Result<(), String> {
            let (reply, answer) = mpsc::channel();
            self.requests
                .send(Request::Set(shortcut, reply))
                .map_err(|_| "The shortcut stopped working. Restart Shelduck.".to_owned())?;
            answer
                .recv_timeout(Duration::from_secs(5))
                .unwrap_or_else(|_| Err("The desktop didn't answer about the shortcut.".to_owned()))
        }
    }

    /// Answers every request with `error`, for a listener that can't work.
    fn refuse(requests: mpsc::Receiver<Request>, error: &str) {
        for Request::Set(_, reply) in requests {
            let _ = reply.send(Err(error.to_owned()));
        }
    }

    mod x11 {
        use super::super::{evdev_code, Shortcut};
        use super::{refuse, Request};
        use std::os::fd::AsRawFd;
        use std::sync::mpsc;
        use std::time::{Duration, Instant};
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::{ConnectionExt, GrabMode, KeyButMask, ModMask, Window};
        use x11rb::protocol::Event;

        /// Holding the keys repeats them; a second press this soon is the same one.
        const REPEAT: Duration = Duration::from_millis(350);

        fn modifiers(shortcut: &Shortcut) -> u16 {
            let mut mask = 0;
            for (on, bit) in [
                (shortcut.ctrl, ModMask::CONTROL),
                (shortcut.alt, ModMask::M1),
                (shortcut.shift, ModMask::SHIFT),
                (shortcut.win, ModMask::M4),
            ] {
                if on {
                    mask |= u16::from(bit);
                }
            }
            mask
        }

        /// The same keys with Caps Lock or Num Lock on.
        fn variants(mask: u16) -> [u16; 4] {
            let (caps, num) = (u16::from(ModMask::LOCK), u16::from(ModMask::M2));
            [mask, mask | caps, mask | num, mask | caps | num]
        }

        fn grab(
            connection: &impl Connection,
            root: Window,
            code: u8,
            mask: u16,
        ) -> Result<(), String> {
            for (index, variant) in variants(mask).into_iter().enumerate() {
                let grabbed = connection
                    .grab_key(
                        true,
                        root,
                        ModMask::from(variant),
                        code,
                        GrabMode::ASYNC,
                        GrabMode::ASYNC,
                    )
                    .map_err(|error| error.to_string())
                    .and_then(|cookie| cookie.check().map_err(|error| error.to_string()));
                if grabbed.is_err() {
                    ungrab(connection, root, code, &variants(mask)[..index]);
                    return Err(
                        "Another app already uses this shortcut. Pick another one.".to_owned()
                    );
                }
            }
            Ok(())
        }

        fn ungrab(connection: &impl Connection, root: Window, code: u8, masks: &[u16]) {
            for mask in masks {
                if let Ok(cookie) = connection.ungrab_key(code, root, ModMask::from(*mask)) {
                    let _ = cookie.check();
                }
            }
        }

        pub(super) fn run(requests: mpsc::Receiver<Request>, on_press: impl Fn()) {
            let Ok((connection, screen)) = x11rb::connect(None) else {
                return refuse(
                    requests,
                    "There's no X display to listen to the shortcut on.",
                );
            };
            let root = connection.setup().roots[screen].root;
            let watched = u16::from(
                KeyButMask::CONTROL | KeyButMask::MOD1 | KeyButMask::SHIFT | KeyButMask::MOD4,
            );
            let mut current: Option<(u8, u16)> = None;
            let mut last_press: Option<Instant> = None;
            loop {
                loop {
                    match requests.try_recv() {
                        Ok(Request::Set(shortcut, reply)) => {
                            if let Some((code, mask)) = current.take() {
                                ungrab(&connection, root, code, &variants(mask));
                            }
                            let wanted = shortcut.and_then(|shortcut| {
                                let code = u8::try_from(evdev_code(shortcut.key)? + 8).ok()?;
                                Some((code, modifiers(&shortcut)))
                            });
                            let result = match wanted {
                                Some((code, mask)) => grab(&connection, root, code, mask)
                                    .map(|()| current = Some((code, mask))),
                                None if shortcut.is_some() => {
                                    Err("This key can't be a shortcut here.".to_owned())
                                }
                                None => Ok(()),
                            };
                            let _ = connection.flush();
                            let _ = reply.send(result);
                        }
                        Err(mpsc::TryRecvError::Empty) => break,
                        Err(mpsc::TryRecvError::Disconnected) => return,
                    }
                }
                while let Ok(Some(event)) = connection.poll_for_event() {
                    let Event::KeyPress(press) = event else {
                        continue;
                    };
                    let pressed = (press.detail, u16::from(press.state) & watched);
                    if current != Some(pressed) {
                        continue;
                    }
                    if last_press.is_some_and(|at| at.elapsed() < REPEAT) {
                        continue;
                    }
                    last_press = Some(Instant::now());
                    on_press();
                }
                // Wait for the X server, a fifth of a second at most, so requests aren't kept waiting.
                let mut fd = libc::pollfd {
                    fd: connection.stream().as_raw_fd(),
                    events: libc::POLLIN,
                    revents: 0,
                };
                // SAFETY: one pollfd for a descriptor this connection owns while it's alive.
                unsafe { libc::poll(&mut fd, 1, 200) };
            }
        }
    }

    mod portal {
        use super::super::{portal_trigger, Shortcut};
        use super::{refuse, Request};
        use ashpd::desktop::global_shortcuts::{
            BindShortcutsOptions, GlobalShortcuts, ListShortcutsOptions, NewShortcut,
        };
        use ashpd::desktop::{CreateSessionOptions, Session};
        use futures_util::StreamExt;
        use std::sync::mpsc;

        const ID: &str = "quick-terminal";
        /// Who Shelduck is to the portal, so the desktop keeps its shortcut from one start to
        /// the next. The packages install a hidden `dev.awizz.shelduck.desktop` to go with it.
        const APP_ID: &str = "dev.awizz.shelduck";
        const NO_PORTAL: &str = "Your desktop doesn't let apps have a global shortcut. KDE Plasma 6 and GNOME 48 or later do.";

        pub(super) fn run(requests: mpsc::Receiver<Request>, on_press: impl Fn() + Send + 'static) {
            let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            else {
                return refuse(requests, NO_PORTAL);
            };
            let (forward, mut incoming) = tokio::sync::mpsc::unbounded_channel();
            std::thread::spawn(move || {
                for request in requests {
                    if forward.send(request).is_err() {
                        return;
                    }
                }
            });
            runtime.block_on(async move {
                // Must come before any other portal call. Without it, KDE takes each start
                // for a new app and asks for the shortcut again. Portals before 1.19 lack it.
                if let Ok(app_id) = APP_ID.parse() {
                    let _ = ashpd::register_host_app(app_id).await;
                }
                let Ok(portal) = GlobalShortcuts::new().await else {
                    while let Some(Request::Set(_, reply)) = incoming.recv().await {
                        let _ = reply.send(Err(NO_PORTAL.to_owned()));
                    }
                    return;
                };
                let Ok(mut activated) = portal.receive_activated().await else {
                    return;
                };
                let mut session: Option<Session<GlobalShortcuts>> = None;
                let mut bound: Option<Shortcut> = None;
                loop {
                    tokio::select! {
                        request = incoming.recv() => {
                            let Some(Request::Set(shortcut, reply)) = request else { return };
                            // The other quick terminal settings come through here too: the
                            // same shortcut keeps its session rather than asking the desktop again.
                            if shortcut == bound && (session.is_some() || shortcut.is_none()) {
                                let _ = reply.send(Ok(()));
                                continue;
                            }
                            bound = None;
                            if let Some(old) = session.take() {
                                let _ = old.close().await;
                            }
                            let Some(shortcut) = shortcut else {
                                let _ = reply.send(Ok(()));
                                continue;
                            };
                            match bind(&portal, &shortcut).await {
                                Ok(opened) => {
                                    session = Some(opened);
                                    bound = Some(shortcut);
                                    let _ = reply.send(Ok(()));
                                }
                                Err(error) => {
                                    let _ = reply.send(Err(error));
                                }
                            }
                        }
                        Some(event) = activated.next() => {
                            if session.is_some() && event.shortcut_id() == ID {
                                on_press();
                            }
                        }
                    }
                }
            });
        }

        /// A session with the shortcut. The first time, the desktop shows the user a dialog
        /// and keeps the trigger they choose (`shortcut` is only a suggestion); after that it
        /// already lists it, and it's changed in the desktop's own settings.
        async fn bind(
            portal: &GlobalShortcuts,
            shortcut: &Shortcut,
        ) -> Result<Session<GlobalShortcuts>, String> {
            let session = portal
                .create_session(CreateSessionOptions::default())
                .await
                .map_err(|_| NO_PORTAL.to_owned())?;
            let known = match portal
                .list_shortcuts(&session, ListShortcutsOptions::default())
                .await
            {
                Ok(request) => request
                    .response()
                    .is_ok_and(|listed| listed.shortcuts().iter().any(|listed| listed.id() == ID)),
                Err(_) => false,
            };
            if known {
                return Ok(session);
            }
            let trigger = portal_trigger(shortcut);
            let wanted = NewShortcut::new(ID, "Show or hide the quick terminal")
                .preferred_trigger(trigger.as_deref());
            portal
                .bind_shortcuts(&session, &[wanted], None, BindShortcutsOptions::default())
                .await
                .map_err(|error| format!("The desktop refused the shortcut: {error}"))?;
            Ok(session)
        }
    }
}

#[cfg(target_os = "macos")]
mod hotkey {
    //! A global shortcut on macOS, through Tauri's global-shortcut plugin (Carbon hot keys,
    //! which need no accessibility permission). Registered on the main thread, as AppKit wants.

    use super::{code_name, Shortcut};
    use std::sync::{mpsc, Arc, Mutex, OnceLock};
    use std::time::Duration;
    use tauri::AppHandle;
    use tauri_plugin_global_shortcut::{
        Code, GlobalShortcutExt, Modifiers, Shortcut as HotKey, ShortcutState,
    };

    /// Set by the quick terminal when the app starts.
    pub(super) static APP: OnceLock<AppHandle> = OnceLock::new();

    type Press = Arc<Mutex<Box<dyn Fn() + Send>>>;

    pub struct Listener {
        on_press: Press,
        current: Arc<Mutex<Option<HotKey>>>,
    }

    impl Listener {
        pub fn start(on_press: impl Fn() + Send + 'static) -> Self {
            Self {
                on_press: Arc::new(Mutex::new(Box::new(on_press))),
                current: Arc::new(Mutex::new(None)),
            }
        }

        pub fn set(&self, shortcut: Option<Shortcut>) -> Result<(), String> {
            let app = APP
                .get()
                .ok_or("The shortcut isn't ready yet. Try again.")?
                .clone();
            let wanted = match shortcut {
                Some(shortcut) => {
                    let code: Code = code_name(shortcut.key)
                        .and_then(|name| name.parse().ok())
                        .ok_or("This key can't be a shortcut here.")?;
                    let mut modifiers = Modifiers::empty();
                    for (on, modifier) in [
                        (shortcut.ctrl, Modifiers::CONTROL),
                        (shortcut.alt, Modifiers::ALT),
                        (shortcut.shift, Modifiers::SHIFT),
                        (shortcut.win, Modifiers::SUPER),
                    ] {
                        if on {
                            modifiers |= modifier;
                        }
                    }
                    Some(HotKey::new(Some(modifiers), code))
                }
                None => None,
            };
            let (reply, answer) = mpsc::channel();
            let on_press = self.on_press.clone();
            let current = self.current.clone();
            let handle = app.clone();
            app.run_on_main_thread(move || {
                let shortcuts = handle.global_shortcut();
                if let Some(old) = current.lock().ok().and_then(|mut current| current.take()) {
                    let _ = shortcuts.unregister(old);
                }
                let result = match wanted {
                    Some(hotkey) => shortcuts
                        .on_shortcut(hotkey, move |_, _, event| {
                            if event.state == ShortcutState::Pressed {
                                if let Ok(press) = on_press.lock() {
                                    press();
                                }
                            }
                        })
                        .map(|()| {
                            if let Ok(mut current) = current.lock() {
                                *current = Some(hotkey);
                            }
                        })
                        .map_err(|_| {
                            "Another app already uses this shortcut. Pick another one.".to_owned()
                        }),
                    None => Ok(()),
                };
                let _ = reply.send(result);
            })
            .map_err(|error| error.to_string())?;
            answer
                .recv_timeout(Duration::from_secs(5))
                .unwrap_or_else(|_| Err("The shortcut didn't answer.".to_owned()))
        }
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod hotkey {
    use super::Shortcut;

    pub struct Listener;

    impl Listener {
        pub fn start(_on_press: impl Fn() + Send + 'static) -> Self {
            Self
        }

        pub fn set(&self, _shortcut: Option<Shortcut>) -> Result<(), String> {
            Err("The quick terminal isn't available on this system yet.".to_owned())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_keys_back_for_macos() {
        for text in [
            "Ctrl+Backquote",
            "Win+KeyT",
            "Alt+Digit0",
            "Ctrl+Digit1",
            "Alt+F12",
            "Ctrl+PageDown",
            "Ctrl+Space",
            "Ctrl+Slash",
        ] {
            let key = text.rsplit('+').next().unwrap();
            assert_eq!(
                code_name(parse(text).unwrap().key).as_deref(),
                Some(key),
                "{text}"
            );
        }
    }

    #[test]
    fn names_keys_for_linux() {
        let shortcut = |text: &str| parse(text).unwrap();
        assert_eq!(evdev_code(shortcut("Ctrl+Backquote").key), Some(41));
        assert_eq!(evdev_code(shortcut("Ctrl+KeyT").key), Some(20));
        assert_eq!(evdev_code(shortcut("Alt+F12").key), Some(88));
        assert_eq!(evdev_code(shortcut("Alt+F13").key), Some(183));
        assert_eq!(evdev_code(shortcut("Ctrl+ArrowDown").key), Some(108));
        assert_eq!(
            portal_trigger(&shortcut("Ctrl+Backquote")).as_deref(),
            Some("CTRL+grave")
        );
        assert_eq!(
            portal_trigger(&shortcut("Ctrl+Shift+KeyT")).as_deref(),
            Some("CTRL+SHIFT+t")
        );
        assert_eq!(
            portal_trigger(&shortcut("Win+Digit0")).as_deref(),
            Some("LOGO+0")
        );
        assert_eq!(
            portal_trigger(&shortcut("Ctrl+Alt+Digit1")).as_deref(),
            Some("CTRL+ALT+1")
        );
        assert_eq!(
            portal_trigger(&shortcut("Alt+F9")).as_deref(),
            Some("ALT+F9")
        );
        assert_eq!(
            portal_trigger(&shortcut("Ctrl+PageDown")).as_deref(),
            Some("CTRL+Page_Down")
        );
        assert_eq!(
            portal_trigger(&shortcut("Ctrl+KeyM")).as_deref(),
            Some("CTRL+m")
        );
    }

    #[test]
    fn reads_physical_keys() {
        let shortcut = parse("Win+Backquote").unwrap();
        assert!(shortcut.win && !shortcut.ctrl && !shortcut.alt && !shortcut.shift);
        assert_eq!(shortcut.key, Key::Scan(0x29));
        assert_eq!(parse("Ctrl+Alt+KeyT").unwrap().key, Key::Scan(0x14));
        assert_eq!(parse("Ctrl+Alt+KeyM").unwrap().key, Key::Scan(0x32));
        assert_eq!(parse("Alt+Digit1").unwrap().key, Key::Scan(0x02));
        assert_eq!(parse("Alt+Digit0").unwrap().key, Key::Scan(0x0b));
        assert_eq!(parse("Ctrl+Shift+F12").unwrap().key, Key::Virtual(0x7b));
        assert_eq!(parse("Win+ArrowDown").unwrap().key, Key::Virtual(0x28));
        assert_eq!(parse("Ctrl+Space").unwrap().key, Key::Scan(0x39));
    }

    #[test]
    fn refuses_shortcuts_that_would_take_a_key_from_everyone() {
        assert_eq!(parse("Backquote"), None);
        assert_eq!(parse("Shift+KeyA"), None);
        assert_eq!(parse("Win+Win+KeyA"), None);
        assert_eq!(parse("Hyper+KeyA"), None);
        assert_eq!(parse("Win+NumpadEnter"), None);
        assert_eq!(parse("Win+KeyAB"), None);
        assert_eq!(parse("Win+F25"), None);
        assert_eq!(parse(""), None);
    }
}
