import { settings, settingsAvailable, settingsLoaded } from "../settings";
function allowIcons() {
  const s=settings();
  return settingsLoaded() && settingsAvailable() && s.onlineIcons && !s.localOnly && !s.privateMode;
}
// Supplier icons: every channel instance shows its brand mark in the
// settings page and the comparison view. The resolution order:
//   1. the instance's explicit icon — a pasted online URL, or a data URI
//      built from an uploaded file. A pasted *site* URL (one that does not
//      point at an image file) is treated as a website: its favicon is
//      resolved instead of loading the page itself as an image,
//   2. a cached auto-fetch (Storage, so the network cost is paid once),
//   3. a fresh auto-fetch of the site's favicon. The chain pays attention
//      to what it gets: Google's s2 service first — it re-encodes whatever
//      the site serves (ico, png, svg) into a plain PNG every platform
//      decodes — then, when the exact host has no favicon there
//      (api.deepseek.com 404s while deepseek.com resolves), progressively
//      broader parent domains, and finally the site's own /favicon.ico
//      read directly, unwrapping the PNG a modern .ico carries inside —
//      the only source that works where Google's service cannot reach,
//   4. a letter tile of the first name character, accent-tinted.
import { Image, Picker, Storage, Text, View, colorScheme, effect, signal } from "nsh";
import { FLUENT_FONT, colors } from "./fluent";

const CACHE_PREFIX = "icon-cache-v1/";
/** Negative entries age out: one dead network afternoon must not grey a
 * channel forever. Legacy bare "none" entries (pre-TTL) count as expired,
 * so hosts poisoned before this version heal themselves. */
const NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000;

function hostOf(website: string): string | null {
  try {
    return new URL(website).hostname || null;
  } catch {
    return null;
  }
}

/** A URL the user pasted as the icon: does it name the image file itself?
 * Extension-less CDN paths count as images too (the common case for a
 * deliberately pasted icon link); only URLs whose path is empty, "/" or
 * page- or directory-looking count as site addresses to resolve the
 * favicon of. */
export function looksLikeImageUrl(url: string): boolean {
  if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("asset:")) return true;
  try {
    const path = new URL(url).pathname;
    if (/\.(png|jpe?g|gif|webp|svg|ico|avif|bmp)$/i.test(path)) return true;
    if (path === "" || path === "/" || path.endsWith("/")) return false;
    if (/\.(html?|php|aspx?)$/i.test(path)) return false;
    return true;
  } catch {
    return false;
  }
}

/** The hosts worth asking a favicon service about, most specific first:
 * the exact host, then parent domains down to the registrable-looking
 * core. `api.deepseek.com` has no favicon anywhere; `deepseek.com` does. */
export function faviconHostChain(host: string): string[] {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host === "localhost") return [host];
  const chain: string[] = [];
  const bare = host.replace(/^www\./, "");
  chain.push(host);
  if (bare !== host) chain.push(bare);
  const labels = bare.split(".");
  while (labels.length > 2) {
    labels.shift();
    chain.push(labels.join("."));
  }
  return [...new Set(chain)];
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  try {
    return AbortSignal.timeout(ms);
  } catch {
    return undefined;
  }
}

async function fetchBytes(url: string, timeoutMs = 8000): Promise<Uint8Array | null> {
  try {
    if (!allowIcons()) return null;
    const signal = timeoutSignal(timeoutMs);
    const response = await fetch(url, signal ? { signal } : undefined);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length >= 40 ? bytes : null;
  } catch {
    return null;
  }
}

/** The PNG bytes inside an .ico: modern icons embed PNG frames, and the
 * bytes of a PNG frame decode as-is — pick the largest one. A plain PNG
 * (many sites serve one at /favicon.ico despite the name) passes through
 * untouched. */
export function pngBytesOfIconFile(bytes: Uint8Array): Uint8Array | null {
  const isPng = (data: Uint8Array) => data.length >= 4 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
  if (isPng(bytes)) return bytes;
  // ICO container: reserved(2)=0, type(2)=1, count(2); entries of 16 bytes:
  // width, height, colors, reserved, planes(2), bitcount(2), size(4), offset(4).
  if (bytes.length < 6 || bytes[0] !== 0 || bytes[1] !== 0 || bytes[3] !== 1) return null;
  const count = bytes[4] | (bytes[5] << 8);
  let best: Uint8Array | null = null;
  let bestPixels = 0;
  for (let index = 0; index < count; index++) {
    const base = 6 + index * 16;
    if (base + 16 > bytes.length) break;
    const width = bytes[base] || 256;
    const height = bytes[base + 1] || 256;
    const size = bytes[base + 8] | (bytes[base + 9] << 8) | (bytes[base + 10] << 16) | (bytes[base + 11] << 24);
    const offset = bytes[base + 12] | (bytes[base + 13] << 8) | (bytes[base + 14] << 16) | (bytes[base + 15] << 24);
    if (offset + size > bytes.length || size < 8) continue;
    const frame = bytes.slice(offset, offset + size);
    if (!isPng(frame)) continue;
    if (width * height > bestPixels) {
      bestPixels = width * height;
      best = frame;
    }
  }
  return best;
}

/** Resolves the favicon of a host as a PNG data URI: Google's re-encoding
 * service for the exact host and then its parent domains, then the site's
 * own /favicon.ico unwrapped. The byte fetch is injectable so the chain's
 * order and fall-through are testable without a network. */
export async function resolveFavicon(host: string, fetcher: (url: string) => Promise<Uint8Array | null> = fetchBytes): Promise<string | null> {
  for (const candidate of faviconHostChain(host)) {
    const bytes = await fetcher(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(candidate)}&sz=64`);
    if (bytes) return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
  }
  for (const candidate of faviconHostChain(host)) {
    const bytes = await fetcher(`https://${candidate}/favicon.ico`);
    if (!bytes) continue;
    const png = pngBytesOfIconFile(bytes);
    if (png) return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
  }
  return null;
}

/** Asks the resolution chain for the site's mark as a PNG data URI. */
export async function fetchProviderIcon(website: string): Promise<string | null> {
  const host = hostOf(website);
  if (!host) return null;
  return resolveFavicon(host);
}

/** The cached auto-fetch for a site, fetching when nothing is stored. */
export async function cachedProviderIcon(website: string): Promise<string | null> {
  const host = hostOf(website);
  if (!host) return null;
  const key = CACHE_PREFIX + host;
  try {
    const stored = await Storage.getItem(key);
    if (stored) {
      if (!stored.startsWith("none")) return stored;
      // "none@<ms>" or a legacy bare "none"; the legacy reads as long expired.
      const stamp = Number(stored.split("@")[1] ?? 0);
      if (Date.now() - stamp < NEGATIVE_TTL_MS) return null;
    }
    const fetched = await fetchProviderIcon(website);
    void Storage.setItem(key, fetched ?? `none@${Date.now()}`).catch(() => {});
    return fetched;
  } catch {
    return null;
  }
}

/** Drops the cache entry so the next resolve fetches again. */
export async function invalidateProviderIcon(website: string): Promise<void> {
  const host = hostOf(website);
  if (!host) return;
  try {
    await Storage.removeItem(CACHE_PREFIX + host);
  } catch {
    // Nothing stored.
  }
}

/** Reads an image file with the native picker as a data URI. */
export async function pickIconFile(): Promise<string | null> {
  try {
    const picked = await Picker.pickFiles({
      multiple: false,
      filters: [{ name: "图像", extensions: ["png", "jpg", "jpeg", "gif", "webp", "ico", "svg"] }],
      maxSize: 256 * 1024,
    });
    const first = picked?.[0];
    if (!first?.file) return null;
    const bytes = new Uint8Array(await first.file.arrayBuffer());
    const type = first.type && first.type.startsWith("image/") ? first.type : "image/png";
    return `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

export interface IconProps {
  /** The instance's explicit icon (URL or data URI); empty falls through to the auto-fetch. */
  explicit?: () => string | undefined;
  /** The supplier site the auto-fetch derives its icon from. */
  website?: string;
  /** The display name the letter tile falls back to. */
  name?: () => string;
  size?: number;
}

/** One supplier icon, resolving async sources into signals. The component
 * lives inside a keyed row, so the signals survive configuration patches;
 * the effect re-resolves whenever the explicit icon or the name changes.
 * A pasted URL that names no image file resolves as a website instead —
 * "https://deepseek.com" means the site's mark, not the HTML page as a
 * picture; a direct image link that fails to load falls back to the
 * favicon of its host once before giving up to the letter tile. */
export function ProviderIcon(props: IconProps) {
  const size = props.size ?? 20;
  const resolved = signal<string | null>(null);
  const failed = signal(false);
  const fallback = signal<string | null>(null);
  const fallbackTried = signal(false);

  effect(() => {
    const explicit = props.explicit?.()?.trim();
    failed.set(false);
    fallback.set(null);
    fallbackTried.set(false);
    if (!allowIcons()) { resolved.set(explicit?.startsWith("data:image/") ? explicit : null); return; }
    if (explicit) {
      if (looksLikeImageUrl(explicit)) {
        resolved.set(explicit);
      } else {
        // A site address: the user means the site's mark. Resolve it the
        // same cached way the auto-fetch does, keyed by the pasted host.
        let cancelled = false;
        resolved.set(null);
        void cachedProviderIcon(explicit).then((icon) => {
          if (!cancelled) resolved.set(icon);
        });
        return () => {
          cancelled = true;
        };
      }
      return;
    }
    if (!props.website) {
      resolved.set(null);
      return;
    }
    let cancelled = false;
    resolved.set(null);
    void cachedProviderIcon(props.website).then((icon) => {
      if (!cancelled) resolved.set(icon);
    });
    return () => {
      cancelled = true;
    };
  });

  const onImageError = () => {
    if (!allowIcons()) return;
    const current = resolved();
    if (current && !fallbackTried() && !current.startsWith("data:")) {
      // A direct image link that does not load: once, try the favicon of
      // its host before falling back to the letter tile.
      fallbackTried.set(true);
      const host = hostOf(current);
      if (host) {
        void resolveFavicon(host).then((icon) => {
          if (icon) {
            fallback.set(icon);
            failed.set(false);
          } else {
            failed.set(true);
          }
        });
        return;
      }
    }
    failed.set(true);
  };

  const src = () => failed() || (!allowIcons() && !resolved()?.startsWith("data:image/")) ? null : (fallback() ?? resolved());
  const needsLightBacking = () => {
    if (!src() || colorScheme() === "light") return false;
    const hint = `${props.website ?? ""} ${props.explicit?.() ?? ""} ${props.name?.() ?? ""}`.toLowerCase();
    return hint.includes("mymemory") || hint.includes("libretranslate");
  };
  const inset = () => (needsLightBacking() ? 2 : 0);
  return (
    <View
      class="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: needsLightBacking() ? 5 : 4,
        overflow: "hidden",
        backgroundColor: src() ? (needsLightBacking() ? "rgba(255,255,255,0.90)" : "transparent") : colors.controlFill,
        borderWidth: src() ? 0 : 1,
        borderColor: colors.controlStroke,
      }}
    >
      {src() ? (
        <Image src={src()!} style={{ width: size - inset() * 2, height: size - inset() * 2 }} onError={() => onImageError()} />
      ) : (
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: Math.round(size * 0.56), fontWeight: "600", color: colors.textSecondary }}>
          {(props.name?.() || "?").trim().charAt(0).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

import type { ProviderInstance } from "../settings";
import { schemaOf } from "../providers/catalog";
export function providerWebsite(item?: ProviderInstance) {
  if (!item) return undefined;
  const schema = schemaOf(item.kind);
    const branded = schema?.website;
    if (schema?.type !== "ai") return branded;
    // Custom AI endpoints have no brand page: when the endpoint belongs to
    // the format's own vendor (api.openai.com under openai.com), the brand
    // mark applies; a third-party gateway tries its own host's favicon —
    // public gateways often serve one — and anything else falls through
    // to the letter tile.
    const endpoint = (item.fields.endpoint ?? "").trim();
    if (!endpoint || /^(https?:\/\/)?(127\.|localhost|192\.168\.|10\.|172\.)/.test(endpoint)) return branded;
    try {
      const host = new URL(endpoint).hostname;
      if (branded) {
        const brandHost = new URL(branded).hostname.replace(/^www\./, "");
        if (host === brandHost || host.endsWith(`.${brandHost}`)) return branded;
      }
      return `${new URL(endpoint).protocol}//${host}`;
    } catch {
      return branded;
    }
}
