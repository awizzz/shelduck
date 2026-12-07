import { unzlibSync, zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { encodePng, kittyGraphics as makeGraphics, type KittyHost } from "./kittyGraphics";

/** The converter, for output that never reads a file: every answer is a string. */
const kittyGraphics = (reply: (data: string) => void, host?: KittyHost) => {
  const graphics = makeGraphics(reply, host);
  return { transform: (chunk: string) => graphics.transform(chunk) as string };
};

const APC = (body: string) => `\x1b_G${body}\x1b\\`;
const PNG = encodePng(new Uint8Array([255, 0, 0, 255]), 1, 1, 4);
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const png64 = toBase64(PNG);
const shown = (out: string) => /\x1b\]1337;File=([^:]*):([A-Za-z0-9+/=]*)\x07/.exec(out);

describe("kitty images", () => {
  it("shows a PNG as an iTerm2 inline image, in its place in the output", () => {
    const out = kittyGraphics(() => undefined).transform(`before ${APC(`a=T,f=100;${png64}`)} after`);
    expect(out.startsWith("before ")).toBe(true);
    expect(out.endsWith(" after")).toBe(true);
    expect(shown(out)?.[2]).toBe(png64);
    expect(shown(out)?.[1]).toBe(`inline=1;size=${PNG.length}`);
  });

  it("turns raw pixels into a PNG, compressed or not", () => {
    const pixels = new Uint8Array([10, 20, 30, 40, 50, 60]);
    for (const [options, payload] of [["", pixels], [",o=z", zlibSync(pixels)]] as const) {
      const out = kittyGraphics(() => undefined).transform(APC(`a=T,f=24,s=2,v=1${options};${toBase64(payload)}`));
      const image = fromBase64(shown(out)![2]!);
      expect([...image.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const dataStart = String.fromCharCode(...image).indexOf("IDAT") + 4;
      const length = new DataView(image.buffer).getUint32(dataStart - 8);
      expect([...unzlibSync(image.subarray(dataStart, dataStart + length))]).toEqual([0, 10, 20, 30, 40, 50, 60]);
    }
  });

  it("puts chunks back together, even cut in the middle of a sequence", () => {
    const graphics = kittyGraphics(() => undefined);
    const half = Math.floor(png64.length / 2);
    const first = APC(`a=T,f=100,m=1;${png64.slice(0, half)}`);
    const rest = `${APC(`m=0;${png64.slice(half)}`)}done`;
    let out = graphics.transform(first + rest.slice(0, 5));
    out += graphics.transform(rest.slice(5));
    expect(shown(out)?.[2]).toBe(png64);
    expect(out.endsWith("done")).toBe(true);
  });

  it("keeps an ESC at the end of a chunk for the next one", () => {
    const graphics = kittyGraphics(() => undefined);
    expect(graphics.transform("text\x1b")).toBe("text");
    expect(graphics.transform("[31mred")).toBe("\x1b[31mred");
  });

  it("answers queries and requests with an id, unless told to be quiet", () => {
    const replies: string[] = [];
    const graphics = kittyGraphics((data) => replies.push(data));
    expect(graphics.transform(APC("i=31,s=1,v=1,a=q,t=d,f=24;AAAA"))).toBe("");
    graphics.transform(APC(`a=T,f=100,i=7,q=1;${png64}`));
    graphics.transform(APC("a=T,f=100,i=8,t=f;L3RtcC9pbWFnZS5wbmc="));
    expect(replies).toEqual(["\x1b_Gi=31;OK\x1b\\", "\x1b_Gi=8;EINVAL:only PNG, JPEG and GIF files on this computer can be read\x1b\\"]);
  });

  it("shows an image sent earlier by id, and keeps the cursor when asked", () => {
    const graphics = kittyGraphics(() => undefined);
    expect(graphics.transform(APC(`a=t,f=100,i=5;${png64}`))).toBe("");
    const out = graphics.transform(APC("a=p,i=5,c=10,r=4,C=1"));
    expect(out.startsWith("\x1b7") && out.endsWith("\x1b8")).toBe(true);
    expect(shown(out)?.[1]).toBe(`inline=1;size=${PNG.length};width=10;height=4;preserveAspectRatio=0`);
  });

  it("leaves other output alone", () => {
    const text = "\x1b]0;title\x07\x1b[1mbold\x1b[0m \x1b_Xnot graphics\x1b\\";
    expect(kittyGraphics(() => undefined).transform(text)).toBe(text);
  });
});

describe("kitty images from files", () => {
  it("reads PNG files on this computer and waits for them, in order", async () => {
    const asked: Array<[string, boolean]> = [];
    const graphics = makeGraphics(() => undefined, { readFile: async (path, temporary) => { asked.push([path, temporary]); return png64; } });
    const path = toBase64(new TextEncoder().encode("/tmp/tty-graphics-protocol-x.png"));
    const out = graphics.transform(`a${APC(`a=T,f=100,t=t;${path}`)}b`);
    expect(typeof out).not.toBe("string");
    const text = await out;
    expect(text.startsWith("a") && text.endsWith("b")).toBe(true);
    expect(shown(text)?.[2]).toBe(png64);
    expect(asked).toEqual([["/tmp/tty-graphics-protocol-x.png", true]]);
  });

  it("refuses files where there's no reading them, and clears every image when asked", () => {
    const replies: string[] = [];
    let cleared = 0;
    const graphics = makeGraphics((data) => replies.push(data), { clearImages: () => { cleared++; } });
    expect(graphics.transform(APC("a=T,f=100,t=f,i=4;L2V0Yy9wYXNzd2Q="))).toBe("");
    expect(replies[0]).toMatch(/^\x1b_Gi=4;EINVAL/);
    graphics.transform(APC("a=d,d=A"));
    graphics.transform(APC("a=d,d=i,i=4"));
    expect(cleared).toBe(1);
  });
});
