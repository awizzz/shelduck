// Tells you when a command that took a while fails, even in the tab you're looking at, and
// keeps the last failure to run it again from the palette.
const LONG_ENOUGH_SECONDS = 10;
let lastFailure = null;

shelduck.storage.get("lastFailure").then((saved) => {
  if (saved && !lastFailure) lastFailure = saved;
});

shelduck.terminal.onCommandFinished(({ line, code, seconds, folder }) => {
  if (code === 0 || code === null) return;
  lastFailure = { line, folder };
  shelduck.storage.set("lastFailure", lastFailure);
  if (seconds < LONG_ENOUGH_SECONDS) return;
  const where = folder ? ` in ${folder}` : "";
  shelduck.notify(`${line.slice(0, 60)} failed`, `Exit code ${code} after ${Math.round(seconds)} s${where}`);
});

shelduck.commands.register("again", "Run the last failed command again", () => {
  if (!lastFailure) {
    shelduck.notify("Nothing has failed yet", "");
    return;
  }
  shelduck.terminal.send(`${lastFailure.line}\r`);
});
