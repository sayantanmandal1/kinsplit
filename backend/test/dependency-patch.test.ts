import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
type Merge = ((target: object, source: object, options?: { arrayMerge?: (a: unknown[], b: unknown[]) => unknown[] }) => Record<string, unknown>) & {
  all(values: object[]): Record<string, unknown>;
};
const merge: Merge = require("deepmerge");

test("deepmerge never assigns attacker data to the result prototype", () => {
  const target = JSON.parse('{"__proto__":{"poisoned":true},"nested":{"__proto__":{"poisoned":true}}}');
  const source = Object.assign(Object.create(null), JSON.parse('{"__proto__":{"poisoned":true}}'));
  for (const result of [merge(target, {}), merge({}, source), merge(target, source)]) {
    assert.equal(Object.getPrototypeOf(result), Object.prototype);
    assert.equal(result.poisoned, undefined);
    if (result.nested) {
      assert.equal(Object.getPrototypeOf(result.nested), Object.prototype);
      assert.equal(Reflect.get(result.nested as object, "poisoned"), undefined);
    }
  }
  assert.equal(Reflect.get({}, "poisoned"), undefined);
});

test("patched merging preserves Expo configuration behavior", () => {
  assert.deepEqual(merge({ android: { package: "com.example" }, plugins: ["a"] }, { android: { versionCode: 2 }, plugins: ["b"] }),
    { android: { package: "com.example", versionCode: 2 }, plugins: ["a", "b"] });
  assert.deepEqual(merge.all([{ a: 1 }, { b: 2 }]), { a: 1, b: 2 });
  assert.deepEqual(merge({ plugins: ["a"] }, { plugins: ["b"] }, { arrayMerge: (_target, source) => source }), { plugins: ["b"] });
});
