import { Sys } from "app-native";
import { settings } from "./settings";
import { chunkText } from "./core/chunks";
// Text-to-speech through Google Translate's public TTS endpoint — the same
// one the translate web page uses for its speaker button. It caps a request
// at ~200 characters, so long text is chunked at sentence boundaries and
// the pieces play back to back. Playback is an AudioPlayer per chunk; the
// queue survives the panel's hide/show cycle because it lives in module
// scope, and `stopAll` silences everything (a new speak, or the window
// closing) at once.
import { AudioPlayer, signal } from "nsh";

const GOOGLE_TTS_TAGS: Record<string, string> = { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW" };

function ttsTag(tag: string): string {
  return GOOGLE_TTS_TAGS[tag] ?? tag;
}

let generation = 0;
let voiceTicket=0;
const activePlayers = new Set<AudioPlayer>();

/** Reactive playback state for the speaker buttons: pressed becomes stop. */
export const ttsActive = signal(false);

export function stopAll(): void {
  generation += 1;
  voiceTicket=Sys.stopSpeech();
  ttsActive.set(false);
  for (const player of activePlayers) {
    try {
      player.dispose();
    } catch {
      // Already freed.
    }
  }
  activePlayers.clear();
}

/** Speaks `text` in `tag`'s voice, queueing chunks back to back. Anything
 * already playing stops first. Errors of individual chunks end the queue
 * quietly — speech is a convenience, never a failure state. */
export async function speak(text: string, tag: string): Promise<void> {
  stopAll();
  const ticket = generation;
  if (!text.trim()) return;
  if (settings().localOnly || settings().localVoice || settings().privateMode) {
    ttsActive.set(true);
    try { await Sys.speakLocal(text,tag,voiceTicket); }
    catch { console.warn("系统朗读不可用"); }
    finally { if(ticket===generation) ttsActive.set(false); }
    return;
  }
  const chunks = chunkText(text,180);
  const lang = ttsTag(tag);
  if (chunks.length > 0) ttsActive.set(true);
  for (const chunk of chunks) {
    if (ticket !== generation || settings().localOnly || settings().privateMode) return;
    try {
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(chunk)}`;
      const player = new AudioPlayer(url);
      activePlayers.add(player);

      const ended = new Promise<void>((resolve) => {
        const unEnd = player.on("end", () => {
          unEnd();
          unErr();
          resolve();
        });
        const unErr = player.on("error", () => {
          unEnd();
          unErr();
          resolve();
        });
      });
      await player.play();
      await ended;
      activePlayers.delete(player);
      try {
        player.dispose();
      } catch {
        // Freed already.
      }
    } catch {
      // A missing audio capability or a network failure ends speech quietly.
      if (ticket === generation) ttsActive.set(false);
      return;
    }
  }
  if (ticket === generation) {

    ttsActive.set(false);
  }
}
