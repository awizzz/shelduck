// Copies the last command you ran, alone or with a cd to the folder it ran in.
let last = null;

shelduck.terminal.onCommandFinished(({ line, folder }) => {
  last = { line, folder };
});

shelduck.commands.register("copy", "Copy the last command", () => {
  if (last) shelduck.clipboard.write(last.line);
});

shelduck.commands.register("copy-with-folder", "Copy the last command with its folder", () => {
  if (!last) return;
  const folder = last.folder ? `cd "${last.folder}" && ` : "";
  shelduck.clipboard.write(`${folder}${last.line}`);
});
