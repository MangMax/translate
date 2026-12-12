// Provider contracts. A provider translates one text from `from` ("auto" or a
// catalog tag) to `to` (a catalog tag); streaming providers call `onDelta`.
import type { ProviderInstance } from "../settings";

export interface TranslateRequest {
  text: string;
  /** Catalog tag or "auto". */
  from: string;
  /** Catalog tag. */
  to: string;
  signal?: AbortSignal;
  action?: string;
  customAction?: string;
  glossary?: string;
  image?: string;
  /** Incremental output (AI streaming providers). */
  onDelta?: (text: string) => void;
}

export interface TranslateResult {
  text: string;
  /** Detected source language tag when the provider reports one. */
  detected?: string;
  /** Romanization/pronunciation of the OUTPUT text (Google `dt=rm`). */
  romanization?: string;
  /** Romanization of the INPUT text (same source, second array). */
  sourceRomanization?: string;
  /** Aligned sentence pairs when the provider reports segmentation. */
  sentences?: Array<{ source: string; target: string }>;
}

export interface Provider {
  id: string;
  name: string;
  /** Short description shown in settings. */
  hint: string;
  /** The configuration instance this runtime was built from (AI channels
   * and anything needing per-instance keys). */
  instance?: ProviderInstance;
  /** Whether the provider is ready (keys configured where needed). */
  ready(): boolean;
  translate(request: TranslateRequest): Promise<TranslateResult>;
}

export class TranslateError extends Error {
  providerId: string;
  constructor(providerId: string, message: string) {
    super(message);
    this.providerId = providerId;
  }
}

/** Reads a response as JSON with a provider-tagged error. */
export async function readJson(providerId: string, response: Response): Promise<any> {
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new TranslateError(providerId, `HTTP ${response.status}: ${body.slice(0, 200)}`);
  }
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new TranslateError(providerId, `响应不是 JSON: ${text.slice(0, 120)}`);
  }
}

export function requireOk(providerId: string, response: Response): void {
  if (!response.ok) {
    throw new TranslateError(providerId, `HTTP ${response.status}`);
  }
}
