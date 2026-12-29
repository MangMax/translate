import { channelFetch } from "../core/network";
import { actions, termsFor } from "../core/actions";
// AI translation channels in three wire protocols: OpenAI chat-completions
// (OpenAI, DeepSeek, Zhipu, Moonshot, OpenRouter, local Ollama / LM Studio),
// Anthropic messages (Claude and compatible services) and Google's native
// generateContent (Gemini). One instance picks its format; translation
// streams tokens whenever the wire allows it and the runtime delivers the
// body incrementally.
import { languageName } from "../languages";
import type { ProviderInstance } from "../settings";
import { TranslateError, type Provider, type TranslateRequest, type TranslateResult } from "./types";

export const DEFAULT_SYSTEM_PROMPT =
  "你是一个专业的翻译引擎。只输出译文本身，不要输出任何解释、注音、注释或引号。保持原文的格式、换行和标点风格。";

const DEFAULT_PROMPT_TEMPLATE = "将以下文本翻译成{targetName}：\n\n{text}";

export function buildPrompt(instance: ProviderInstance, request: TranslateRequest): { system: string; user: string } {
  const targetName = `${languageName(request.to)}（${request.to}）`;
  const custom = request.action === "custom";
  const instruction = custom ? request.customAction?.trim() : actions.find(a=>a.value === request.action)?.instruction;
  if (custom && !instruction) throw new Error("请先在设置中填写自定义动作");
  let system = instruction ? instruction.replaceAll("{targetName}",targetName).replaceAll("{target}",request.to) : DEFAULT_SYSTEM_PROMPT;
  const extra = request.image ? "" : (instance.systemPrompt ?? "").trim();
  if (extra) system += `\n${extra}`;
  const glossary = termsFor(request.text,request.glossary ?? "");
  if (glossary) system += "\n以下是匹配的术语，请使用指定写法：\n" + glossary;
  const template = instruction ? "{text}" : (instance.promptTemplate ?? "").trim() || DEFAULT_PROMPT_TEMPLATE;
  const user = template
    .replaceAll("{targetName}", targetName)
    .replaceAll("{target}", request.to)
    .replaceAll("{source}", request.from === "auto" ? "自动检测" : languageName(request.from))
    .replaceAll("{text}", () => request.text);
  return { system, user };
}

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** Parses one SSE stream, feeding decoded chunk payloads to `onPayload`. */
async function readSse(response: Response, onPayload: (data: any) => void): Promise<void> {
  const body = response.body;
  if (!body) throw new TranslateError("ai", "响应没有流");
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let complete = false;
  const parse = (line: string) => {
    if (!line.trim().startsWith("data:")) return;
    const payload = line.trim().slice(5).trim();
    if (!payload) return;
    if (payload === "[DONE]") { complete = true; return; }
    const data = JSON.parse(payload);
    if (data.error) throw new Error(data.error.message ?? "模型返回错误");
    const reason = data.choices?.[0]?.finish_reason ?? data.candidates?.[0]?.finishReason ?? data.delta?.stop_reason;
    if (reason && !["stop","STOP","end_turn","stop_sequence"].includes(reason)) throw new Error("输出未完成：" + reason);
    if (reason || data.type === "message_stop") complete = true;
    onPayload(data);
  };
  for (;;) {
    const {done,value} = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, {stream:true});
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) parse(line);
    if (done) { parse(buffer); break; }
  }
  if (!complete) throw new Error("流式输出中断，请重试");
}

// ---------- OpenAI wire ----------

function openaiUrl(endpoint: string): string {
  const base = trimSlash(endpoint);
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}

async function translateOpenAi(instance: ProviderInstance, request: TranslateRequest): Promise<TranslateResult> {
  const { system, user } = buildPrompt(instance, request);
  const useStream = instance.stream !== false && typeof request.onDelta === "function";
  const effort = resolveReasoningEffort(instance);
  const payload: Record<string, unknown> = {
    model: (instance.fields.model ?? "").trim(),
    messages: [
      { role: "system", content: system },
      { role: "user", content: request.image ? [{type:"text",text:user},{type:"image_url",image_url:{url:request.image}}] : user },
    ],
    temperature: typeof instance.temperature === "number" ? instance.temperature : 0.3,
    stream: useStream,
  };
  if (effort) payload.reasoning_effort = effort;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = (instance.fields.apiKey ?? "").trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  const response = await channelFetch(openaiUrl(instance.fields.endpoint ?? ""), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: request.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new TranslateError(instance.id, `HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  if (useStream) {
    let output = "";
    await readSse(response, (chunk) => {
      const delta = chunk?.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta) {
        output += delta;
        request.onDelta!(output);
      }
    });
    if (output.trim()) return { text: output.trim() };
    throw new TranslateError(instance.id, "流式响应为空");
  }
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw new TranslateError(instance.id, "空译文或意外的响应格式");
  }
  const trimmed = text.trim();
  request.onDelta?.(trimmed);
  return { text: trimmed };
}

// ---------- Anthropic wire ----------

function anthropicUrl(endpoint: string): string {
  const base = trimSlash(endpoint);
  if (base.endsWith("/messages")) return base;
  if (base.endsWith("/v1")) return `${base}/messages`;
  return `${base}/v1/messages`;
}

async function translateAnthropic(instance: ProviderInstance, request: TranslateRequest): Promise<TranslateResult> {
  const { system, user } = buildPrompt(instance, request);
  const useStream = instance.stream !== false && typeof request.onDelta === "function";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  const key = (instance.fields.apiKey ?? "").trim();
  if (key) headers["x-api-key"] = key;
  const effort = resolveReasoningEffort(instance);
  const payload: Record<string, unknown> = {
    model: (instance.fields.model ?? "").trim(),
    max_tokens: 4096,
    system,
    messages: [{ role: "user", content: request.image ? [{type:"image",source:{type:"base64",media_type:request.image.slice(5,request.image.indexOf(";")),data:request.image.split(",")[1]}},{type:"text",text:user}] : user }],
    stream: useStream,
  };
  if (typeof instance.temperature === "number") payload.temperature = instance.temperature;
  if (effort) {
    if (effort === "none" || effort === "off") payload.thinking = { type: "disabled" };
    else payload.output_config = { effort };
  }
  const response = await channelFetch(anthropicUrl(instance.fields.endpoint ?? ""), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: request.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new TranslateError(instance.id, `HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  if (useStream) {
    let output = "";
    await readSse(response, (chunk) => {
      if (chunk?.type !== "content_block_delta") return;
      const delta = chunk?.delta?.text;
      if (typeof delta === "string" && delta) {
        output += delta;
        request.onDelta!(output);
      }
    });
    if (output.trim()) return { text: output.trim() };
    throw new TranslateError(instance.id, "流式响应为空");
  }
  const data = await response.json();
  const parts = data?.content;
  const text = Array.isArray(parts) ? parts.map((part: any) => (part?.type === "text" ? String(part.text ?? "") : "")).join("") : "";
  if (!text.trim()) throw new TranslateError(instance.id, "空译文或意外的响应格式");
  const trimmed = text.trim();
  request.onDelta?.(trimmed);
  return { text: trimmed };
}

// ---------- Google (Gemini) wire ----------

function googleBase(endpoint: string): string {
  const base = trimSlash(endpoint);
  if (base.endsWith("/v1beta")) return base;
  return `${base}/v1beta`;
}

async function translateGoogle(instance: ProviderInstance, request: TranslateRequest): Promise<TranslateResult> {
  const { system, user } = buildPrompt(instance, request);
  const useStream = instance.stream !== false && typeof request.onDelta === "function";
  const key = (instance.fields.apiKey ?? "").trim();
  const model = (instance.fields.model ?? "").trim();
  const method = useStream ? "streamGenerateContent?alt=sse" : "generateContent";
  const sep = useStream ? "&" : "?";
  const url = `${googleBase(instance.fields.endpoint ?? "")}/models/${encodeURIComponent(model)}:${method}${sep}key=${encodeURIComponent(key)}`;
  const effort = resolveReasoningEffort(instance);
  const generationConfig: Record<string, unknown> = {
    temperature: typeof instance.temperature === "number" ? instance.temperature : 0.3,
  };
  if (effort) {
    const lower = model.toLowerCase();
    if (effort === "none" || effort === "off") {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (lower.includes("gemini-2.5")) {
      const budgets: Record<string, number> = { minimal: 512, low: 1024, medium: 8192, high: 24576, xhigh: 24576, max: 24576 };
      generationConfig.thinkingConfig = { thinkingBudget: budgets[effort] ?? 1024 };
    } else {
      generationConfig.thinkingConfig = { thinkingLevel: effort.toUpperCase() };
    }
  }
  const payload = {
    contents: [{ role: "user", parts: request.image ? [{ text: user },{inline_data:{mime_type:request.image.slice(5,request.image.indexOf(";")),data:request.image.split(",")[1]}}] : [{text:user}] }],
    systemInstruction: { parts: [{ text: system }] },
    generationConfig,
  };
  const response = await channelFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: request.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new TranslateError(instance.id, `HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  const pickParts = (data: any): string => {
    const parts = data?.candidates?.[0]?.content?.parts;
    return Array.isArray(parts) ? parts.filter((part: any) => !part?.thought).map((part: any) => String(part?.text ?? "")).join("") : "";
  };
  if (useStream) {
    let output = "";
    await readSse(response, (chunk) => {
      const delta = pickParts(chunk);
      if (delta) {
        output += delta;
        request.onDelta!(output);
      }
    });
    if (output.trim()) return { text: output.trim() };
    throw new TranslateError(instance.id, "流式响应为空");
  }
  const data = await response.json();
  const text = pickParts(data);
  if (!text.trim()) throw new TranslateError(instance.id, "空译文或意外的响应格式");
  const trimmed = text.trim();
  request.onDelta?.(trimmed);
  return { text: trimmed };
}

// ---------- Model listing and capabilities ----------

export interface ModelInfo {
  id: string;
  name: string;
  contextTokens?: number;
  outputTokens?: number;
  inputModalities: string[];
  outputModalities: string[];
  evidence: "reported" | "inferred" | "unknown";
  unreportedOutput?: boolean;
  reasoning?: boolean | "optional";
  /** Available thinking/reasoning effort levels sorted from lowest to highest. */
  reasoningEfforts?: string[];
  streaming: boolean;
}

const EFFORT_RANK = ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
const EFFORT_ALIASES: Record<string, string> = { light: "low", extra_high: "xhigh" };

export function sortReasoningEfforts(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of values) {
    const value = String(raw ?? "").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(value);
  }
  const rank = (value: string): number => {
    const lower = value.toLowerCase();
    const canonical = EFFORT_ALIASES[lower] ?? lower;
    const idx = EFFORT_RANK.indexOf(canonical);
    return idx >= 0 ? idx : EFFORT_RANK.length;
  };
  return unique.sort((a, b) => rank(a) - rank(b));
}

export function reasoningEffortLabel(effort: string): string {
  const lower = effort.toLowerCase();
  const labels: Record<string, string> = {
    none: "关闭 (none)",
    off: "关闭 (off)",
    minimal: "极低 (minimal)",
    light: "低 (light)",
    low: "低 (low)",
    medium: "中 (medium)",
    high: "高 (high)",
    extra_high: "极高 (extra_high)",
    xhigh: "极高 (xhigh)",
    max: "最高 (max)",
    ultra: "极致 (ultra)",
  };
  return labels[lower] ?? effort;
}

function catalogModelFor(instance: ProviderInstance): ModelInfo | undefined {
  const modelId = (instance.fields.model ?? "").trim();
  if (!modelId) return undefined;
  try {
    const data = JSON.parse(instance.fields.modelCatalog || "[]");
    if (Array.isArray(data)) {
      const found = data.find((m: any) => m?.id === modelId);
      if (found && Array.isArray(found.inputModalities) && Array.isArray(found.outputModalities)) {
        return found as ModelInfo;
      }
    }
  } catch { /* ignore stale catalog */ }
  return inferCapabilities(modelId);
}

/** Returns the available thinking effort levels for the channel's selected model, lowest first. */
export function availableReasoningEfforts(instance: ProviderInstance, info?: ModelInfo): string[] {
  const resolved = info ?? catalogModelFor(instance);
  const raw = resolved?.reasoningEfforts;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return sortReasoningEfforts(raw);
}

/** Resolves the active thinking effort for a channel: preserves a valid saved level,
 * otherwise defaults to the model's lowest available thinking effort. */
export function resolveReasoningEffort(instance: ProviderInstance, info?: ModelInfo): string | undefined {
  const levels = availableReasoningEfforts(instance, info);
  if (levels.length === 0) return undefined;
  const saved = (instance.reasoningEffort ?? "").trim();
  if (saved && levels.includes(saved)) return saved;
  return levels[0];
}

/** Well-known model capabilities, matched by id substring: the OpenAI
 * models endpoint reports ids only, so anything beyond the id is known
 * here or not at all. Anthropic publishes stable context windows; Gemini
 * reports its own per-model limits in the API response itself. */
const KNOWN_MODELS: Array<{ match: string; info: Partial<ModelInfo> }> = [
  { match: "gpt-5.2", info: { contextTokens: 400000, inputModalities: ["text", "image"], reasoning: "optional", reasoningEfforts: ["none", "low", "medium", "high", "xhigh"] } },
  { match: "gpt-5.1", info: { contextTokens: 400000, inputModalities: ["text", "image"], reasoning: "optional", reasoningEfforts: ["none", "low", "medium", "high"] } },
  { match: "gpt-5", info: { contextTokens: 400000, inputModalities: ["text", "image"], reasoning: "optional", reasoningEfforts: ["minimal", "low", "medium", "high"] } },
  { match: "gpt-4o", info: { contextTokens: 128000, inputModalities: ["text", "image"] } },
  { match: "gpt-4.1", info: { contextTokens: 1047576, inputModalities: ["text", "image"] } },
  { match: "o1", info: { contextTokens: 200000, inputModalities: ["text", "image"], reasoning: true, reasoningEfforts: ["low", "medium", "high"] } },
  { match: "o3", info: { contextTokens: 200000, inputModalities: ["text", "image"], reasoning: true, reasoningEfforts: ["low", "medium", "high"] } },
  { match: "o4-mini", info: { contextTokens: 200000, inputModalities: ["text", "image"], reasoning: true, reasoningEfforts: ["low", "medium", "high"] } },
  { match: "deepseek-reasoner", info: { contextTokens: 65536, inputModalities: ["text"], reasoning: true } },
  { match: "deepseek-chat", info: { contextTokens: 65536, inputModalities: ["text"] } },
  { match: "glm-4v", info: { contextTokens: 8192, inputModalities: ["text", "image"] } },
  { match: "glm-4", info: { contextTokens: 128000, inputModalities: ["text"] } },
  { match: "moonshot-v1-128k", info: { contextTokens: 128000, inputModalities: ["text"] } },
  { match: "moonshot-v1-32k", info: { contextTokens: 32768, inputModalities: ["text"] } },
  { match: "moonshot-v1-8k", info: { contextTokens: 8192, inputModalities: ["text"] } },
  { match: "qwen-vl", info: { contextTokens: 32768, inputModalities: ["text", "image"] } },
  { match: "qwen", info: { contextTokens: 32768, inputModalities: ["text"] } },
  { match: "claude-opus-4", info: { contextTokens: 200000, inputModalities: ["text", "image"], reasoning: "optional", reasoningEfforts: ["none", "low", "medium", "high"] } },
  { match: "claude-sonnet-4", info: { contextTokens: 200000, inputModalities: ["text", "image"], reasoning: "optional", reasoningEfforts: ["none", "low", "medium", "high"] } },
  { match: "claude-3-7", info: { contextTokens: 200000, inputModalities: ["text", "image"], reasoning: "optional", reasoningEfforts: ["none", "low", "medium", "high"] } },
  { match: "claude", info: { contextTokens: 200000, inputModalities: ["text", "image"] } },
  { match: "gemini-3", info: { contextTokens: 1048576, inputModalities: ["text", "image", "audio", "video"], reasoning: "optional", reasoningEfforts: ["low", "medium", "high"] } },
  { match: "gemini-2.5-flash", info: { contextTokens: 1048576, inputModalities: ["text", "image", "audio", "video"], reasoning: "optional", reasoningEfforts: ["none", "low", "medium", "high"] } },
  { match: "gemini-2.5-pro", info: { contextTokens: 1048576, inputModalities: ["text", "image", "audio", "video"], reasoning: true, reasoningEfforts: ["low", "medium", "high"] } },
  { match: "gemini-2", info: { contextTokens: 1048576, inputModalities: ["text", "image", "audio", "video"] } },
  { match: "gemini-1.5", info: { contextTokens: 2000000, inputModalities: ["text", "image", "audio", "video"] } },
];

export function inferCapabilities(id: string, base?: Partial<ModelInfo>): ModelInfo {
  const lower = id.toLowerCase();
  const known = KNOWN_MODELS.find(entry => lower.split("/").pop()?.startsWith(entry.match));
  const tts = /(?:^|[-_/])tts(?:$|[-_])|text-to-speech/.test(lower);
  const speechIn = /whisper|transcrib|speech-to-text/.test(lower);
  const audio = /^(?:gpt-audio|gpt-4o(?:-mini)?-audio)/.test(lower.split("/").pop()!);
  const other = /embedding|rerank|moderation|dall-e|gpt-image|realtime/.test(lower);
  const inputs = tts ? ["text"] : speechIn ? ["audio"] : audio ? ["text","audio"] :
    other ? [] : known?.info.inputModalities;
  const outputs = tts ? ["audio"] : audio ? ["text","audio"] : other ? [] : ["text"];
  const reasoningKeywords = ["o1", "o3", "o4", "reasoner", "thinking", "r1"];
  const hasExplicitEfforts = base?.reasoningEfforts !== undefined;
  const rawEfforts = hasExplicitEfforts
    ? base.reasoningEfforts
    : known?.info.reasoningEfforts ?? (base?.reasoning === "optional" ? ["low", "medium", "high"] : undefined);
  const reasoningEfforts = rawEfforts && rawEfforts.length > 0 ? sortReasoningEfforts(rawEfforts) : undefined;
  const reasoning = base?.reasoning !== undefined
    ? base.reasoning
    : reasoningEfforts?.length
      ? (reasoningEfforts.includes("none") || reasoningEfforts.includes("off") ? "optional" : true)
      : known?.info.reasoning ?? (reasoningKeywords.some((word) => lower.includes(word)) ? true : undefined);
  return {
    id,
    name: base?.name ?? id,
    contextTokens: base?.contextTokens ?? known?.info.contextTokens,
    outputTokens: base?.outputTokens,
    inputModalities: base?.inputModalities ?? inputs ?? ["text"],
    outputModalities: base?.outputModalities ?? outputs,
    evidence: base?.inputModalities || base?.outputModalities ? "reported" : inputs ? "inferred" : "unknown",
    unreportedOutput: !!base?.inputModalities && !base?.outputModalities,
    reasoning,
    reasoningEfforts,
    streaming: true,
  };
}

function modalities(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  return [...new Set(raw.map(value => String(value).toLowerCase().replace(/^speech$/, "audio").replace(/^vision$/, "image")))];
}

function extractEffortList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim()) out.push(entry.trim());
    else if (entry && typeof entry === "object") {
      const value = (entry as any).effort ?? (entry as any).level ?? (entry as any).value ?? (entry as any).id;
      if (typeof value === "string" && value.trim()) out.push(value.trim());
    }
  }
  return sortReasoningEfforts(out);
}

function extractReasoningOptions(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  let hasToggle = false;
  for (const opt of raw) {
    if (!opt || typeof opt !== "object") continue;
    const type = String((opt as any).type ?? "").toLowerCase();
    if (type === "effort" && Array.isArray((opt as any).values)) {
      for (const v of (opt as any).values) {
        if (typeof v === "string" && v.trim()) out.push(v.trim());
      }
    } else if (type === "toggle") {
      hasToggle = true;
    }
  }
  if (hasToggle) {
    if (out.length > 0) {
      if (!out.some((v) => v.toLowerCase() === "none" || v.toLowerCase() === "off")) out.unshift("none");
    } else {
      out.push("none", "high");
    }
  }
  return out.length > 0 ? sortReasoningEfforts(out) : [];
}

function readReasoningEfforts(item: any): { efforts?: string[]; reasoning?: boolean | "optional" } {
  const caps = item?.capabilities ?? {};
  const candidates = [
    item?.reasoning_levels,
    item?.supported_reasoning_levels,
    item?.reasoning_efforts,
    item?.supported_efforts,
    item?.efforts,
    caps?.reasoning_levels,
    caps?.supported_reasoning_levels,
    caps?.reasoning_efforts,
    caps?.supported_efforts,
  ];
  for (const candidate of candidates) {
    const parsed = extractEffortList(candidate);
    if (parsed !== undefined) {
      return {
        efforts: parsed,
        reasoning: parsed.length > 0
          ? (parsed.some((v) => v.toLowerCase() === "none" || v.toLowerCase() === "off") ? "optional" : true)
          : item?.reasoning === true ? true : item?.reasoning === false ? false : undefined,
      };
    }
  }
  if (Array.isArray(item?.reasoning_options)) {
    const parsed = extractReasoningOptions(item.reasoning_options);
    if (parsed !== undefined) {
      return {
        efforts: parsed,
        reasoning: parsed.length > 0
          ? (parsed.some((v) => v.toLowerCase() === "none" || v.toLowerCase() === "off") ? "optional" : true)
          : item?.reasoning === true ? true : undefined,
      };
    }
  }
  const params = Array.isArray(item?.supported_parameters) ? item.supported_parameters.map((p: unknown) => String(p).toLowerCase()) : [];
  if (params.includes("reasoning_effort")) {
    return { reasoning: "optional", efforts: undefined };
  }
  if (params.includes("reasoning")) {
    return { reasoning: "optional" };
  }
  if (item?.thinking === true || item?.reasoning === true || caps?.reasoning === true) {
    return { reasoning: true };
  }
  if (item?.reasoning === false) {
    return { efforts: [], reasoning: false };
  }
  return {};
}

export function readModel(item: any, id: string): ModelInfo {
  const meta = item.architecture ?? item;
  const mode = typeof meta.modality === "string" ? meta.modality.split("->") : [];
  const caps = item.capabilities ?? {};
  const input = modalities(item.modalities?.input ?? meta.input_modalities ?? item.inputModalities ?? item.input_modalities ??
    caps.input_modalities ?? item.supportedInputModalities ?? mode[0]?.split("+"));
  const output = modalities(item.modalities?.output ?? meta.output_modalities ?? item.outputModalities ?? item.output_modalities ??
    caps.output_modalities ?? item.supportedOutputModalities ?? mode[1]?.split("+"));
  const think = readReasoningEfforts(item);
  return inferCapabilities(id, {
    name: String(item.displayName ?? item.display_name ?? item.name ?? id),
    inputModalities: input ?? (caps.vision === true || caps.image_input === true ? ["text","image"] : undefined),
    outputModalities: output ?? (caps.audio_output === true ? ["audio"] : undefined),
    contextTokens: item.inputTokenLimit ?? item.context_length ?? item.context_window ?? item.max_input_tokens,
    outputTokens: item.outputTokenLimit ?? item.max_output_tokens,
    reasoning: think.reasoning,
    reasoningEfforts: think.efforts,
  });
}

export async function fetchModelList(instance: ProviderInstance): Promise<ModelInfo[]> {
  const endpoint = (instance.fields.endpoint ?? "").trim();
  const key = (instance.fields.apiKey ?? "").trim();
  if (!endpoint) throw new TranslateError(instance.id, "未配置接口地址");
  const format = instance.format ?? "openai";
  if (format === "openai") {
    const base = trimSlash(endpoint);
    const root = base.endsWith("/chat/completions") ? base.slice(0, -"/chat/completions".length) : base;
    const headers: Record<string, string> = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    const response = await channelFetch(`${root}/models`, { headers });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new TranslateError(instance.id, `HTTP ${response.status}: ${text.slice(0, 160)}`);
    }
    const data = await response.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    return list
      .filter((item: any) => item?.id)
      .map((item: any) => readModel(item, String(item.id)))
      .sort((a: ModelInfo, b: ModelInfo) => a.id.localeCompare(b.id));
  }
  if (format === "anthropic") {
    const base = trimSlash(endpoint);
    const root = base.endsWith("/v1") ? base : `${base}/v1`;
    const headers: Record<string, string> = { "anthropic-version": "2023-06-01" };
    if (key) headers["x-api-key"] = key;
    const response = await channelFetch(`${root}/models`, { headers });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new TranslateError(instance.id, `HTTP ${response.status}: ${text.slice(0, 160)}`);
    }
    const data = await response.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    return list
      .map((item: any) => readModel(item, String(item?.id ?? "")))
      .filter((info: ModelInfo) => Boolean(info.id));
  }
  const root = googleBase(endpoint);
  const response = await channelFetch(`${root}/models?key=${encodeURIComponent(key)}&pageSize=200`);
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new TranslateError(instance.id, `HTTP ${response.status}: ${text.slice(0, 160)}`);
  }
  const data = await response.json();
  const list = Array.isArray(data?.models) ? data.models : [];
  return list
    .filter((item: any) => Array.isArray(item?.supportedGenerationMethods) && item.supportedGenerationMethods.includes("generateContent"))
    .map((item: any) => {
      const id = String(item?.name ?? "").replace(/^models\//, "");
      return readModel(item, id);
    })
    .filter((info: ModelInfo) => Boolean(info.id));
}

// ---------- The provider ----------

export function createAiProvider(instance: ProviderInstance): Provider {
  const format = instance.format ?? "openai";
  const formatName = format === "openai" ? "OpenAI" : format === "anthropic" ? "Anthropic" : "Gemini";
  return {
    id: instance.id,
    name: instance.name || "AI 翻译",
    hint: `${instance.fields.model ?? "未配置模型"} · ${formatName} 格式`,
    instance,
    ready: () => instance.enabled && (instance.fields.endpoint ?? "").trim().length > 0 && (instance.fields.model ?? "").trim().length > 0,
    async translate(request: TranslateRequest): Promise<TranslateResult> {
      if (format === "anthropic") return translateAnthropic(instance, request);
      if (format === "google") return translateGoogle(instance, request);
      return translateOpenAi(instance, request);
    },
  };
}
