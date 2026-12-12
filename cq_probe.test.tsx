// Verifies the container-query mechanism end to end: `@max-[400px]:hidden`
// must disengage the hint when the container's content width drops below
// 400pt and re-engage it above. `app.layout()` reports `hidden` per node.
import { expect, open, test } from "nsh/test";

test("container query hides the hint below 400pt content width", async () => {
  const app = await open("./cq_probe.tsx");
  await app.wait(600);

  // Wide: viewport 560 -> content 560-28=532, card border-box ~530,
  // content ~528 -> the query does not match, the hint is visible.
  await app.setViewport(560, 300);
  await app.wait(200);
  const wide = app.layout("label:probe-hint");
  expect(wide).not.toBe(null);
  console.log("probe wide layout:", JSON.stringify(wide));
  expect(wide!.hidden).toBe(false);

  // Narrow: viewport 440 -> content 412, card content ~406-410: still
  // above 400 -> visible. This is the live panel's minimum-width case.
  await app.setViewport(440, 300);
  await app.wait(200);
  const mid = app.layout("label:probe-hint");
  console.log("probe mid layout:", JSON.stringify(mid));
  expect(mid).not.toBe(null);

  // Narrower: viewport 420 -> content 392, card content ~382-386: below
  // 400 -> the query matches, the hint leaves the layout tree entirely
  // (measured: `display:none` nodes are absent, not zero-sized).
  await app.setViewport(420, 300);
  await app.wait(200);
  const narrow = app.layout("label:probe-hint");
  console.log("probe narrow layout:", JSON.stringify(narrow));
  expect(narrow).toBe(null);

  // The control text never hides: the probe is not a blanket collapse.
  const control = app.layout("label:probe-control");
  expect(control).not.toBe(null);
});
