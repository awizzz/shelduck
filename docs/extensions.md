# Making an extension

An extension is a folder with an `extension.json`. It can bring themes, saved commands and highlights, and a plugin: JavaScript that adds commands to the palette and reacts to what happens in the terminal. Publish it from Settings > Extensions > Publish an extension, signed in with GitHub. It's listed at once under your GitHub name, and a new version replaces the old one.

```json
{
  "id": "deploy-helper",
  "name": "Deploy helper",
  "version": "1.0.0",
  "description": "Tells you when a deploy fails, and runs the last one again.",
  "contributes": {
    "themes": [],
    "savedCommands": [{ "name": "Deploy", "command": "npm run deploy" }],
    "highlights": [{ "text": "DEPLOY FAILED", "color": "red", "notify": true }]
  },
  "plugin": {
    "main": "plugin.js",
    "permissions": ["terminal:read", "terminal:write", "notifications"]
  }
}
```

- `id`: 2 to 40 lowercase letters, digits and dashes. It's yours once you publish it.
- `version`: like `1.0.0`. Each version you publish must be newer than the last.
- `contributes`: up to 20 themes, 50 saved commands and 50 highlights. A theme has the shape of one exported from Settings > Appearance (name, scheme, accent, background, foreground, cursor and 16 `ansi` colors). Saved commands never get a shortcut from an extension: people pick their own.
- `plugin.main`: a JavaScript file in the folder, 512 KB at most. The package as a whole can be 1 MB.

## Plugins

A plugin runs in a worker of its own. It has no page, no network and no access to files or to the rest of the app: it talks to Shelduck through `shelduck`, and Shelduck checks every call against the permissions the person installing it agreed to.

```js
shelduck.terminal.onCommandFinished(({ line, code, seconds, folder, shell }) => {
  if (code !== 0 && line.startsWith("npm run deploy")) {
    shelduck.notify("Deploy failed", `In ${folder}, after ${Math.round(seconds)} s`);
  }
});

shelduck.commands.register("redeploy", "Deploy again", () => {
  shelduck.terminal.send("npm run deploy\r");
});
```

| Call | Permission | What it does |
| --- | --- | --- |
| `shelduck.commands.register(id, label, run)` | none | Adds a command to the palette, under the extension's name. |
| `shelduck.terminal.onCommandFinished(listener)` | `terminal:read` | Hears of every command that ends: its line, exit code, duration, folder and shell. Commands typed after a space are never passed on. |
| `shelduck.terminal.send(text)` | `terminal:write` | Types into the pane in front. `\r` presses Enter. |
| `shelduck.notify(title, body)` | `notifications` | Shows a notification. |
| `shelduck.clipboard.write(text)` | `clipboard` | Puts text on the clipboard. |
| `shelduck.storage.get(key)`, `set(key, value)` | none | 100 KB of storage of its own, kept until it's uninstalled. Both return promises. |
| `shelduck.log(...parts)` | none | Shows a line under the extension in Settings, for debugging. |

A call without its permission does nothing and leaves a line in the log. Notifications, typing and the clipboard are limited to a few calls a minute.

The worker's network functions (`fetch`, `XMLHttpRequest`, `WebSocket` and the like) are taken away before the plugin's code runs, and the app's content policy blocks the rest. If your plugin needs something the API doesn't offer, open an issue.
