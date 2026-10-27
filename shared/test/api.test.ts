import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiClient } from "../src/api.js";

test("API requests use portable abort signals and clean up their timeout", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | undefined;
  globalThis.fetch = async (_url, options) => {
    signal = options?.signal ?? undefined;
    assert.ok(signal instanceof AbortSignal);
    return new Response('{"ok":true}', { headers: { "content-type": "application/json" } });
  };
  assert.deepEqual(await new ApiClient("https://example.com").request("/health"), { ok: true });
  t.mock.timers.tick(30000);
  assert.equal(signal?.aborted, false);
});

test("API requests abort after thirty seconds and propagate failure", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => reject(new Error("Request aborted")), { once: true });
  });
  const pending = new ApiClient("https://example.com").request("/health");
  const rejected = assert.rejects(pending, /Request aborted/);
  t.mock.timers.tick(30000);
  await rejected;
});
