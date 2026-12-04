/*
 * French, by area of the interface. Each file maps the English text, exactly as the code
 * writes it, to its French.
 */
import app from "./app";
import settings from "./settings";
import terminal from "./terminal";

const fr: Readonly<Record<string, string>> = { ...app, ...settings, ...terminal };

export default fr;
