import { test, expect } from "nsh/test";
import { createSmallModel } from "../src/core/ocrModels";

function fixture(installed = false) {
  const calls = { downloads: 0, activations: 0, cancels: 0 };
  const api = {
    smallOcrReady: async () => installed,
    installSmallOcr: async () => { calls.downloads++; installed = true; },
    smallOcrProgress: () => 50,
    cancelSmallOcr: () => { calls.cancels++; }
  };
  const model = createSmallModel(api);
  const choose = (download = true, local = false) =>
    model.select(download, () => local, () => { calls.activations++; });
  return {api, model, choose, calls};
}

test("inspecting OCR models, local-only mode and stale cache entries never trigger downloads", async () => {
  const {model, choose, calls} = fixture();
  expect(await model.inspect()).toBe(false);
  await choose(true,true);
  await choose(false);
  expect(calls.downloads).toBe(0);
  expect(calls.activations).toBe(0);
  expect(!!model.error()).toBe(true);
});
test("verified Small is reused offline and duplicate presses start only one download", async () => {
  const {model, choose, calls} = fixture();
  await Promise.all([choose(), choose()]);
  expect(calls.downloads).toBe(1);
  expect(model.ready()).toBe(true);
  await choose(false,true);
  expect(calls.downloads).toBe(1);
  expect(calls.activations).toBe(2);
});
test("failure and incomplete verification preserve current engine and allow retry", async () => {
  const {api, model, choose, calls} = fixture();
  const install = api.installSmallOcr;
  api.installSmallOcr = async () => { throw new Error("network"); };
  await choose();
  expect(model.error()).toBe("network");
  expect(model.progress()).toBe(null);
  api.installSmallOcr = async () => {};
  await choose();
  expect(calls.activations).toBe(0);
  api.installSmallOcr = install;
  await choose();
  expect(calls.activations).toBe(1);
  expect(model.error()).toBe("");
});
test("cancellation suppresses activation even when the last file finished", async () => {
  const {api, model, choose, calls} = fixture();
  const install = api.installSmallOcr;
  api.installSmallOcr = async () => { model.cancel(); await install(); };
  await choose();
  expect(calls.cancels).toBe(1);
  expect(calls.activations).toBe(0);
  expect(model.progress()).toBe(null);
  expect(model.error()).toBe("");
});
