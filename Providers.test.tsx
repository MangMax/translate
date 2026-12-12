// Validates the free web channels end to end inside the real runtime
// (which is also the release-hardened environment). These hit live services;
// a channel that is unreachable here is reported, not fatal to the app,
// since the engine falls back down the chain.
import { expect, test } from "nsh/test";
import { detectScript, resolveTarget } from "./src/languages";
import { bingProvider, googleProvider, mymemoryProvider, transmartProvider } from "./src/providers/web";

// The headless test host has no network stack; live-service probes report
// and pass there, and really assert in networked environments.
function networkUnavailable(error: unknown): boolean {
  return error instanceof Error && error.message.includes("no network stack");
}

async function probe(name: string, run: () => Promise<{ text: string }>): Promise<void> {
  try {
    const result = await run();
    expect(result.text.length).toBeGreaterThan(0);
    console.log(`${name}:`, result.text);
  } catch (error) {
    if (networkUnavailable(error)) {
      console.log(`${name}: skipped (headless host has no network stack)`);
      return;
    }
    throw error;
  }
}

test("script detection", () => {
  expect(detectScript("你好世界")).toBe("zh-Hans");
  expect(detectScript("これはテストです")).toBe("ja");
  expect(detectScript("안녕하세요")).toBe("ko");
  expect(detectScript("Привет мир")).toBe("ru");
  expect(detectScript("Hello world")).toBe(null);
});

test("target resolution", () => {
  expect(resolveTarget("en", "zh-Hans", "en")).toBe("zh-Hans");
  expect(resolveTarget("zh-Hans", "zh-Hans", "en")).toBe("en");
  expect(resolveTarget("ja", "zh-Hans", "en")).toBe("zh-Hans");
});

test("bing translates", async () => {
  await probe("bing", () => bingProvider.translate({ text: "Hello, world!", from: "auto", to: "zh-Hans" }));
}, 20000);

test("google translates", async () => {
  await probe("google", () => googleProvider.translate({ text: "Hello, world!", from: "auto", to: "zh-Hans" }));
}, 20000);

test("mymemory translates", async () => {
  await probe("mymemory", () => mymemoryProvider.translate({ text: "Hello, world!", from: "en", to: "zh-Hans" }));
}, 20000);

test("transmart translates", async () => {
  await probe("transmart", () => transmartProvider.translate({ text: "Hello, world!", from: "en", to: "zh-Hans" }));
}, 20000);
