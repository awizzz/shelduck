// What an extension may hold, checked before it's published. The app checks every item again
// when it installs one; this only keeps the registry to packages of a sane shape and size.

const MAX_PACKAGE = 1024 * 1024;
const MAX_CODE = 512 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
export const PERMISSIONS = ["terminal:read", "terminal:write", "notifications", "clipboard"];
const LIMITS = { themes: 20, savedCommands: 50, highlights: 50, profiles: 10 };

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => VERSION.exec(version).slice(1).map(Number));
  for (let index = 0; index < 3; index++) if (x[index] !== y[index]) return x[index] - y[index];
  return 0;
}

const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/** The package's manifest and its text to store, or what's wrong with it. */
export function checkPackage(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "An extension is one JSON object.";
  const stored = JSON.stringify(value);
  if (stored.length > MAX_PACKAGE) return "An extension can be 1 MB at most.";
  const { id, name, version, description, contributes = {}, plugin } = value;
  if (typeof id !== "string" || !ID.test(id)) return "The id is 2 to 40 lowercase letters, digits and dashes, like nord-plus.";
  if (!text(name, 60)) return "Give it a name, 60 characters at most.";
  if (typeof version !== "string" || !VERSION.test(version)) return "The version looks like 1.0.0.";
  if (!text(description, 300)) return "Describe it in 300 characters at most.";
  if (typeof contributes !== "object" || contributes === null || Array.isArray(contributes)) return "contributes is an object.";
  for (const [kind, items] of Object.entries(contributes)) {
    if (!(kind in LIMITS)) return `Extensions can't contribute “${kind}”.`;
    if (!Array.isArray(items) || items.length === 0) return `${kind} is a list.`;
    if (items.length > LIMITS[kind]) return `${LIMITS[kind]} ${kind} at most.`;
    if (!items.every((item) => typeof item === "object" && item !== null && !Array.isArray(item))) return `Each of ${kind} is an object.`;
  }
  if (plugin !== undefined) {
    if (typeof plugin !== "object" || plugin === null) return "plugin is an object.";
    if (typeof plugin.code !== "string" || !plugin.code.trim()) return "The plugin has no code.";
    if (plugin.code.length > MAX_CODE) return "A plugin's code can be 512 KB at most.";
    const permissions = plugin.permissions ?? [];
    if (!Array.isArray(permissions) || !permissions.every((permission) => PERMISSIONS.includes(permission))) return `Permissions are among: ${PERMISSIONS.join(", ")}.`;
  }
  if (Object.keys(contributes).length === 0 && plugin === undefined) return "It contributes nothing.";
  return { manifest: value, text: stored };
}
