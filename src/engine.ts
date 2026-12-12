// The translation engine: language detection, target resolution, and the
// parallel channel model. Every enabled channel queries at once; the first
// success in priority order answers — its text, romanization and sentence
// pairs surface on the handle — while every channel's own entry fills the
// comparison rows. Entries are immutable: each update replaces the object
// in the array, so keyed rows re-render exactly when their channel does.
import { signal, type Signal } from "nsh";
import { detectScript, normalizeTag, resolveTarget } from "./languages";
import { orderedProviders, providerById } from "./providers";
import type { Provider, TranslateResult } from "./providers/types";
import { settings } from "./settings";

export type TranslateStatus = "idle" | "loading" | "streaming" | "done" | "error";

export interface ChannelEntry {
  id: string;
  name: string;
  status: TranslateStatus;
  text: string;
  error?: string;
  romanization?: string;
  sourceRomanization?: string;
  sentences?: Array<{ source: string; target: string }>;
}

export interface TranslationHandle {
  source: Signal<string>;
  target: Signal<string>;
  output: Signal<string>;
  status: Signal<TranslateStatus>;
  error: Signal<string | null>;
  providerId: Signal<string>;
  providerName: Signal<string>;
  /** Pronunciation of the answer (pinyin and friends), when reported. */
  romanization: Signal<string | null>;
  /** Pronunciation of the source text, when reported. */
  sourceRomanization: Signal<string | null>;
  /** Sentence-aligned source/target pairs of the answer, when segmented. */
  sentences: Signal<Array<{ source: string; target: string }> | null>;
  /** Every channel's entry in priority order, updated immutably. */
  entries: Signal<ChannelEntry[]>;
  cancel(): void;
}

export interface TranslateOptions {
  text: string;
  /** Explicit source or "auto" (default). */
  from?: string;
  /** Explicit target; default resolves own/foreign from the detected source. */
  to?: string;
  /** Pin one provider; default queries every enabled channel in parallel. */
  providerId?: string;
}

const MAX_CHUNK = 3800;

/** Splits long text at line boundaries into provider-sized chunks. */
function chunkText(text: string): string[] {
  if (text.length <= MAX_CHUNK) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHUNK) {
    let cut = rest.lastIndexOf("\n", MAX_CHUNK);
    if (cut < MAX_CHUNK / 2) cut = rest.lastIndexOf("。", MAX_CHUNK);
    if (cut < MAX_CHUNK / 2) cut = rest.lastIndexOf(". ", MAX_CHUNK);
    if (cut < MAX_CHUNK / 2) cut = MAX_CHUNK;
    chunks.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) chunks.push(rest);
  return chunks;
}

export function translate(options: TranslateOptions): TranslationHandle {
  const source = signal("auto");
  const target = signal(options.to ?? "");
  const output = signal("");
  const status = signal<TranslateStatus>("idle");
  const error = signal<string | null>(null);
  const providerId = signal("");
  const providerName = signal("");
  const romanization = signal<string | null>(null);
  const sourceRomanization = signal<string | null>(null);
  const sentences = signal<Array<{ source: string; target: string }> | null>(null);
  const entries = signal<ChannelEntry[]>([]);
  const controller = new AbortController();
  let cancelled = false;

  const handle: TranslationHandle = {
    source,
    target,
    output,
    status,
    error,
    providerId,
    providerName,
    romanization,
    sourceRomanization,
    sentences,
    entries,
    cancel() {
      cancelled = true;
      controller.abort();
      if (status() === "loading" || status() === "streaming") {
        status.set("error");
        error.set("已取消");
      }
    },
  };

  void (async () => {
    const text = options.text.trim();
    if (!text) {
      status.set("idle");
      return;
    }
    status.set("loading");
    output.set("");
    error.set(null);
    entries.set([]);
    romanization.set(null);
    sourceRomanization.set(null);
    sentences.set(null);

    // 1. Source language: explicit, script guess, or the provider's detection.
    const guess = detectScript(text);
    let fromTag = options.from && options.from !== "auto" ? normalizeTag(options.from) : (guess ?? "auto");
    source.set(fromTag === "auto" ? "auto" : fromTag);

    // 2. Target language.
    const s = settings();
    const toTag = options.to
      ? normalizeTag(options.to)
      : resolveTarget(fromTag === "auto" ? "en" : fromTag, s.ownLanguage, s.foreignLanguage);
    target.set(toTag);

    if (toTag === fromTag && toTag !== "auto") {
      output.set(text);
      status.set("done");
      return;
    }

    // 3. Channels: the pinned one, else every enabled channel in priority
    // order — all queried at once.
    const pinned = options.providerId ? providerById(options.providerId) : undefined;
    const channels: Provider[] = pinned ? [pinned] : orderedProviders();
    if (channels.length === 0) {
      status.set("error");
      error.set("没有可用的翻译渠道，请在设置中配置");
      return;
    }

    const chunks = chunkText(text);
    // The entries array and the immutable update helper. The state's copy
    // is always the array object every reader shares between writes.
    const list: ChannelEntry[] = channels.map((provider) => ({
      id: provider.id,
      name: provider.name,
      status: "loading",
      text: "",
    }));
    entries.set([...list]);
    const update = (id: string, patch: Partial<ChannelEntry>) => {
      const index = list.findIndex((entry) => entry.id === id);
      if (index < 0) return;
      list[index] = { ...list[index], ...patch };
      entries.set([...list]);
    };

    // The answer resolution: the first entry in priority order that has
    // text — done or streaming — drives the output, its provider the
    // attribution. A settled failure drops out of the race; the answer is
    // final once nothing ahead of the current winner can still finish.
    const reevaluate = () => {
      let winnerIndex = -1;
      for (let index = 0; index < list.length; index++) {
        const entry = list[index];
        if (entry.text && (entry.status === "done" || entry.status === "streaming")) {
          winnerIndex = index;
          break;
        }
      }
      const winner = winnerIndex >= 0 ? list[winnerIndex] : null;
      if (winner) {
        providerId.set(winner.id);
        providerName.set(winner.name);
        output.set(winner.text);
        romanization.set(winner.romanization ?? null);
        sourceRomanization.set(winner.sourceRomanization ?? null);
        sentences.set(winner.sentences && winner.sentences.length > 1 ? winner.sentences : null);
      }
      const pendingAhead = winnerIndex >= 0 && list.slice(0, winnerIndex).some((entry) => entry.status === "loading" || entry.status === "streaming");
      if (winner && winner.status === "streaming") {
        status.set("streaming");
      } else if (winner && !pendingAhead) {
        status.set("done");
      } else if (winner) {
        status.set("streaming");
      }
      const allSettled = list.every((entry) => entry.status === "done" || entry.status === "error");
      if (!winner && allSettled) {
        status.set("error");
        error.set(
          list
            .map((entry) => `${entry.name}: ${entry.error ?? "失败"}`)
            .join("\n") || "所有渠道均失败",
        );
      } else if (winner && allSettled) {
        status.set("done");
      }
    };

    // Every channel runs its chunk loop concurrently.
    const runs = channels.map(async (provider) => {
      try {
        const assembled: string[] = [];
        let detected: string | undefined;
        let romanParts: string[] = [];
        let sourceRomanParts: string[] = [];
        let sentencePairs: Array<{ source: string; target: string }> = [];
        for (const chunk of chunks) {
          if (cancelled) return;
          let streamed = "";
          const result: TranslateResult = await provider.translate({
            text: chunk,
            from: fromTag,
            to: toTag,
            signal: controller.signal,
            onDelta: (partial) => {
              if (cancelled) return;
              streamed = partial;
              update(provider.id, { status: "streaming", text: [...assembled, partial].join("\n") });
              reevaluate();
            },
          });
          const text = (result.text || streamed).trim();
          assembled.push(result.text || streamed);
          if (result.detected) detected = result.detected;
          if (result.romanization) romanParts.push(result.romanization);
          if (result.sourceRomanization) sourceRomanParts.push(result.sourceRomanization);
          if (result.sentences) sentencePairs = sentencePairs.concat(result.sentences);
          update(provider.id, { status: "streaming", text: assembled.join("\n") });
          reevaluate();
        }
        const finalText = assembled.join("\n").trim();
        if (!finalText) throw new Error("空译文");
        if (cancelled) return;
        update(provider.id, {
          status: "done",
          text: finalText,
          romanization: romanParts.join(" ").trim() || undefined,
          sourceRomanization: sourceRomanParts.join(" ").trim() || undefined,
          sentences: sentencePairs.length > 1 ? sentencePairs : undefined,
        });
        reevaluate();
        // A detected language is a property of the text, not the channel —
        // the first detection wins.
        if (detected && source() === "auto") {
          source.set(detected);
        }
        if (detected && !options.to) {
          const proper = resolveTarget(detected, s.ownLanguage, s.foreignLanguage);
          if (proper !== toTag && normalizeTag(detected) !== toTag) {
            retarget(proper);
          }
        }
      } catch (cause) {
        if (cancelled) return;
        const message = cause instanceof Error ? cause.message : String(cause);
        update(provider.id, { status: "error", error: message.slice(0, 120) });
        reevaluate();
      }
    });

    // The re-resolution: the text turned out to be in the user's own
    // language, so it should have gone to the foreign one. Rerun once with
    // the proper target and mirror that run into this handle. Guarded so
    // only the first detection triggers it.
    let retargeted = false;
    const retarget = (proper: string) => {
      if (retargeted) return;
      retargeted = true;
      cancelled = true;
      controller.abort();
      const second = translate({ ...options, to: proper });
      const timer = setInterval(() => {
        output.set(second.output());
        status.set(second.status());
        error.set(second.error());
        target.set(second.target());
        providerId.set(second.providerId());
        providerName.set(second.providerName());
        romanization.set(second.romanization());
        sourceRomanization.set(second.sourceRomanization());
        sentences.set(second.sentences());
        entries.set(second.entries());
        if (second.status() === "done" || second.status() === "error") clearInterval(timer);
      }, 120);
    };

    await Promise.allSettled(runs);
    if (!cancelled) reevaluate();
  })();

  return handle;
}
