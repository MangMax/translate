// The favicon resolution chain's unit coverage: which URLs count as image
// links, which hosts get asked and in what order, and the .ico unwrap —
// the pieces that decide whether "https://deepseek.com" in the icon field
// shows the whale or the letter tile.
import { expect, test } from "nsh/test";
import { faviconHostChain, looksLikeImageUrl, pngBytesOfIconFile, resolveFavicon } from "../src/ui/providerIcons";

test("image-link detection separates direct links from site addresses", () => {
  // Direct image links — extension-bearing or extension-less CDN paths.
  expect(looksLikeImageUrl("https://cdn.example.com/logo.png")).toBe(true);
  expect(looksLikeImageUrl("https://cdn.example.com/assets/logo")).toBe(true);
  expect(looksLikeImageUrl("data:image/png;base64,iVBOR")).toBe(true);
  // Site addresses — what a user pastes meaning "fetch the site's icon".
  expect(looksLikeImageUrl("https://deepseek.com")).toBe(false);
  expect(looksLikeImageUrl("https://deepseek.com/")).toBe(false);
  expect(looksLikeImageUrl("https://chat.deepseek.com/")).toBe(false);
  expect(looksLikeImageUrl("https://example.com/index.html")).toBe(false);
  expect(looksLikeImageUrl("https://example.com/docs/")).toBe(false);
  expect(looksLikeImageUrl("not a url")).toBe(false);
});

test("the host chain walks from the exact host to parent domains", () => {
  expect(faviconHostChain("api.deepseek.com")).toEqual(["api.deepseek.com", "deepseek.com"]);
  expect(faviconHostChain("deepseek.com")).toEqual(["deepseek.com"]);
  expect(faviconHostChain("www.bing.com")).toEqual(["www.bing.com", "bing.com"]);
  expect(faviconHostChain("a.b.co.uk")).toEqual(["a.b.co.uk", "b.co.uk", "co.uk"]);
  expect(faviconHostChain("127.0.0.1")).toEqual(["127.0.0.1"]);
  expect(faviconHostChain("localhost")).toEqual(["localhost"]);
});

function fakePng(size = 64): Uint8Array {
  // Not a real image — enough bytes with the PNG magic for the chain,
  // which only checks length and magic before handing off to the decoder.
  const bytes = new Uint8Array(size).fill(65);
  bytes[0] = 0x89;
  bytes[1] = 0x50;
  bytes[2] = 0x4e;
  bytes[3] = 0x47;
  return bytes;
}

test("png extraction unwraps the largest PNG frame of an .ico", () => {
  const small = fakePng(100);
  const large = fakePng(200);
  // ICO header: reserved 0, type 1, count 2; two directory entries.
  const header = new Uint8Array(6);
  header[3] = 1;
  header[4] = 2;
  const entry = (width: number, size: number, offset: number) => {
    const bytes = new Uint8Array(16);
    bytes[0] = width;
    bytes[1] = width;
    bytes[8] = size & 0xff;
    bytes[9] = (size >> 8) & 0xff;
    bytes[12] = offset & 0xff;
    bytes[13] = (offset >> 8) & 0xff;
    return bytes;
  };
  const off1 = 6 + 16 * 2;
  const off2 = off1 + small.length;
  const ico = new Uint8Array(off2 + large.length);
  ico.set(header, 0);
  ico.set(entry(16, small.length, off1), 6);
  ico.set(entry(64, large.length, off2), 6 + 16);
  ico.set(small, off1);
  ico.set(large, off2);
  const extracted = pngBytesOfIconFile(ico);
  expect(extracted?.length).toBe(200);
  // A plain PNG passes through; garbage yields nothing.
  expect(pngBytesOfIconFile(fakePng(64))?.length).toBe(64);
  expect(pngBytesOfIconFile(new Uint8Array(100).fill(3))).toBe(null);
});

test("the resolution chain falls back from the exact host to its parent", async () => {
  const calls: string[] = [];
  const icon = await resolveFavicon("api.deepseek.com", async (url) => {
    calls.push(url);
    // The exact host 404s at the favicon service; the parent resolves.
    if (url.includes("domain=api.deepseek.com")) return null;
    if (url.includes("domain=deepseek.com")) return fakePng();
    return null;
  });
  expect(icon).not.toBe(null);
  expect(icon?.startsWith("data:image/png;base64,")).toBe(true);
  // The parent was asked before any direct /favicon.ico grab.
  expect(calls[0]).toContain("domain=api.deepseek.com");
  expect(calls[1]).toContain("domain=deepseek.com");
  expect(calls.some((url) => url.endsWith("/favicon.ico"))).toBe(false);
});

test("the resolution chain reaches /favicon.ico when the service has nothing", async () => {
  const icon = await resolveFavicon("deepseek.com", async (url) => {
    if (url.endsWith("/favicon.ico")) return fakePng();
    return null;
  });
  expect(icon).not.toBe(null);
});

test("total failure resolves to null, not a broken data URI", async () => {
  const icon = await resolveFavicon("deepseek.com", async () => null);
  expect(icon).toBe(null);
});
