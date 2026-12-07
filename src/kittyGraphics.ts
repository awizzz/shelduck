import { unzlibSync, zlibSync } from "fflate";

/*
 * The kitty graphics protocol (APC `ESC _ G … ESC \`), which yazi, `kitten icat`, timg and
 * chafa use. xterm.js ignores APC sequences, but it draws iTerm2 inline images (OSC 1337),
 * so each kitty image is turned into one of those before the output reaches it. What this
 * covers: images sent in the output (in one go or in chunks), PNG or raw RGB/RGBA, zlib
 * compressed or not; PNG, JPEG and GIF files on this computer (`t=f`, and `t=t` temporary
 * files, deleted once read), which `kitten icat` sends; shown at once or later by id, at a
 * size in cells, with or without moving the cursor; deleting every image; and the queries
 * programs send to find out whether images work. Not covered: shared memory, deleting one
 * image, animation and Unicode placeholders. Those requests are answered with an error, as
 * kitty would for a terminal that can't.
 */

const START = "\x1b_G";
const END = "\x1b\\";
/** Every image this pane was sent and may show again, at most. */
const MAX_IMAGES = 64;
/** A single image, encoded, at most. */
const MAX_BYTES = 32 * 1024 * 1024;

interface Pending {
  keys: Record<string, string>;
  chunks: string[];
  size: number;
}

export interface KittyGraphics {
  /**
   * The output with kitty images turned into iTerm2 ones. A sequence cut at the end of a chunk
   * waits for the next. An image read from a file makes it a promise: what follows waits for it.
   */
  transform: (chunk: string) => string | Promise<string>;
}

export interface KittyHost {
  /** Reads an image file on this computer, as base64; a temporary one is deleted once read. Absent where files aren't this computer's (SSH). */
  readFile?: (path: string, temporary: boolean) => Promise<string>;
  /** Takes every image off the screen. */
  clearImages?: () => void;
}

function parseKeys(control: string): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const pair of control.split(",")) {
    const at = pair.indexOf("=");
    if (at > 0) keys[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return keys;
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text.replace(/[^A-Za-z0-9+/=]/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A PNG of raw pixels, 3 (RGB) or 4 (RGBA) bytes each, row after row. */
export function encodePng(pixels: Uint8Array, width: number, height: number, channels: 3 | 4): Uint8Array {
  const stride = width * channels;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array(4 + data.length);
    body.set([...type].map((char) => char.charCodeAt(0)), 0);
    body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlibSync(rows, { level: 6 })), chunk("IEND", new Uint8Array())];
  const png = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

/** The image in a finished transmission, as a PNG, JPEG or GIF; or the error to answer with. */
function decode(keys: Record<string, string>, payload: string): Uint8Array | string {
  if ((keys.t ?? "d") !== "d") return "EINVAL:only images sent in the output are supported";
  let bytes = base64ToBytes(payload);
  if (keys.o === "z") {
    try {
      bytes = unzlibSync(bytes);
    } catch {
      return "EINVAL:the data could not be uncompressed";
    }
  }
  const format = keys.f ?? "32";
  if (format === "100") return bytes;
  const channels = format === "24" ? 3 : format === "32" ? 4 : 0;
  const width = Number(keys.s);
  const height = Number(keys.v);
  if (!channels || !(width > 0) || !(height > 0)) return "EINVAL:unknown format or size";
  if (bytes.length < width * height * channels) return "ENODATA:fewer pixels than the size says";
  return encodePng(bytes, width, height, channels);
}

/** The iTerm2 sequence that shows `image`, sized and placed as the kitty request asked. */
function inlineImage(image: Uint8Array, keys: Record<string, string>): string {
  const params = [`inline=1`, `size=${image.length}`];
  if (Number(keys.c) > 0) params.push(`width=${Number(keys.c)}`);
  if (Number(keys.r) > 0) params.push(`height=${Number(keys.r)}`);
  if (Number(keys.c) > 0 && Number(keys.r) > 0) params.push("preserveAspectRatio=0");
  const sequence = `\x1b]1337;File=${params.join(";")}:${bytesToBase64(image)}\x07`;
  // C=1 asks for the cursor to stay where it is.
  return keys.C === "1" ? `\x1b7${sequence}\x1b8` : sequence;
}

/**
 * A converter for one pane. `reply` sends answers back to the program, as if typed:
 * kitty answers requests that carry an image id, unless told to be quiet.
 */
export function kittyGraphics(reply: (data: string) => void, host: KittyHost = {}): KittyGraphics {
  let carry = "";
  let pending: Pending | null = null;
  const images = new Map<string, Uint8Array>();

  const answer = (keys: Record<string, string>, message: string) => {
    const quiet = Number(keys.q ?? 0);
    if (!keys.i && !keys.I) return;
    if (quiet >= 2 || (quiet === 1 && message === "OK")) return;
    const ids = [keys.i && `i=${keys.i}`, keys.I && `I=${keys.I}`, keys.p && `p=${keys.p}`].filter(Boolean).join(",");
    reply(`${START}${ids};${message}${END}`);
  };

  const keep = (id: string | undefined, image: Uint8Array) => {
    if (!id) return;
    images.delete(id);
    images.set(id, image);
    if (images.size > MAX_IMAGES) images.delete(images.keys().next().value!);
  };

  /** What a finished transmission shows, once its bytes are an image. */
  const shown = (keys: Record<string, string>, image: Uint8Array | string, action: string, id: string | undefined): string => {
    if (typeof image === "string") {
      answer(keys, image);
      return "";
    }
    if (image.length > MAX_BYTES) {
      answer(keys, "EFBIG:image too large");
      return "";
    }
    keep(id, image);
    answer(keys, "OK");
    return action === "T" ? inlineImage(image, keys) : "";
  };

  /** The text one APC G sequence turns into. */
  const handle = (body: string): string | Promise<string> => {
    const separator = body.indexOf(";");
    const control = separator < 0 ? body : body.slice(0, separator);
    const payload = separator < 0 ? "" : body.slice(separator + 1);
    const given = parseKeys(control);
    // Chunks after the first carry only m (and maybe q); the first one's keys hold.
    const keys = pending ? { ...pending.keys, ...given } : given;
    if (pending || given.m === "1") {
      pending ??= { keys, chunks: [], size: 0 };
      pending.chunks.push(payload);
      pending.size += payload.length;
      if (pending.size > MAX_BYTES * 1.4) {
        const dropped = pending;
        pending = null;
        answer(dropped.keys, "EFBIG:image too large");
        return "";
      }
      if (given.m === "1") return "";
    }
    const whole = pending ? pending.chunks.join("") : payload;
    pending = null;
    const action = keys.a ?? "t";
    const id = keys.i ?? (keys.I && `#${keys.I}`);

    if (action === "q") {
      const image = decode(keys, whole);
      answer(keys, typeof image === "string" ? image : "OK");
      return "";
    }
    if (action === "p") {
      const image = id ? images.get(id) : undefined;
      if (!image) {
        answer(keys, "ENOENT:no image with this id");
        return "";
      }
      answer(keys, "OK");
      return inlineImage(image, keys);
    }
    if ((action === "t" || action === "T") && (keys.t === "f" || keys.t === "t")) {
      if (!host.readFile || (keys.f ?? "32") !== "100") {
        answer(keys, "EINVAL:only PNG, JPEG and GIF files on this computer can be read");
        return "";
      }
      let path: string;
      try {
        path = new TextDecoder().decode(base64ToBytes(whole));
      } catch {
        answer(keys, "EINVAL:the file name could not be read");
        return "";
      }
      return host.readFile(path, keys.t === "t")
        .then((data) => shown(keys, base64ToBytes(data), action, id))
        .catch((error: unknown) => shown(keys, `ENOENT:${String(error instanceof Error ? error.message : error).replace(/[\x00-\x1f;]/g, " ").slice(0, 200)}`, action, id));
    }
    if (action === "t" || action === "T") return shown(keys, decode(keys, whole), action, id);
    // Delete every image on the screen (`d=a`, `d=A`, or no target); one image can't be taken
    // off alone once xterm.js has drawn it. Frames and animation: nothing to show.
    if (action === "d") {
      if (!keys.d || keys.d === "a" || keys.d === "A") host.clearImages?.();
      return "";
    }
    answer(keys, "EINVAL:not supported");
    return "";
  };

  return {
    transform: (chunk) => {
      let text = carry + chunk;
      carry = "";
      if (!text.includes("\x1b")) return text;
      // Mostly strings; a promise for an image read from a file, which what follows waits for.
      const parts: Array<string | Promise<string>> = [];
      const joined = () => parts.some((part) => typeof part !== "string")
        ? Promise.all(parts).then((done) => done.join(""))
        : parts.join("");
      for (;;) {
        const start = text.indexOf(START);
        if (start < 0) {
          // An ESC at the very end may start a sequence the next chunk finishes.
          const tail = text.lastIndexOf("\x1b");
          if (tail >= 0 && tail >= text.length - START.length + 1 && START.startsWith(text.slice(tail))) {
            carry = text.slice(tail);
            parts.push(text.slice(0, tail));
            return joined();
          }
          parts.push(text);
          return joined();
        }
        const end = text.indexOf(END, start + START.length);
        if (end < 0) {
          carry = text.slice(start);
          // A sequence that never ends must not hold the output back forever.
          if (carry.length > MAX_BYTES * 1.4) carry = "";
          parts.push(text.slice(0, start));
          return joined();
        }
        parts.push(text.slice(0, start), handle(text.slice(start + START.length, end)));
        text = text.slice(end + END.length);
      }
    },
  };
}
