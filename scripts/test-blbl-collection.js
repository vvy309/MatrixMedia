"use strict";

require("@babel/register")({
  extensions: [".js"],
  ignore: [/node_modules/],
  presets: [["@babel/preset-env", { targets: { node: "20" }, modules: "commonjs" }]],
});

const assert = require("node:assert/strict");
const vm = require("node:vm");
const { selectBlblCollection } = require("../src/main/services/upLoad/blblCollection");
const { isCollectionSupportedPlatform } = require("../src/shared/videoCollection");
const { parsePublishArgs, publishBodyToArgv } = require("../src/main/cli/parsePublishArgs");

assert.equal(isCollectionSupportedPlatform("哔哩哔哩"), true);
const base = ["-p", "blbl", "--phone", "demo", "-f", "demo.mp4", "-t", "测试", "--draft"];
assert.equal(parsePublishArgs([...base.slice(0, -1), "--collection", "--draft"]).ok, false);
for (const arg of [["--collection", "剪辑 01"], ["--collection=剪辑 01"]]) {
  const parsed = parsePublishArgs([...base, ...arg]);
  assert.ok(parsed.ok, parsed.error);
  assert.equal(parsed.value.collection, "剪辑 01");
  assert.equal(parsed.value.draft, true);
}
for (const key of ["collection", "collectionName", "collection-name"]) {
  const argv = publishBodyToArgv({
    platform: "blbl", phone: "demo", file: "demo.mp4", title: "测试", [key]: "剪辑",
  });
  assert.equal(parsePublishArgs(argv).value.collection, "剪辑");
}

// 在独立上下文运行页面函数，检查误用主进程闭包、重复点击已选项等问题。
function fixture(names, options = {}) {
  const state = { open: false, selected: options.selected, clicks: [], reads: 0 };
  const rects = () => [{}];
  const entry = {
    click() { state.open = !state.open; },
    classList: { contains: (name) => name === "disabled" && !!options.disabled },
  };
  const list = {
    getClientRects: rects,
    querySelectorAll(selector) {
      assert.equal(selector, ".season-content .season-item");
      if (++state.reads === options.appendAt) names.push(options.extra);
      return names.map((name) => ({
        getClientRects: rects,
        classList: { contains: (cls) => cls === "season-item-active"
          ? state.selected === name : !!options.blockItem },
        querySelector: (s) => s === ".season-item-title" ? { textContent: name } : null,
        click() {
          state.clicks.push(name);
          state.selected = options.readback || name;
          state.open = false;
        },
      }));
    },
  };
  const root = {
    querySelector(selector) {
      if (selector === ".season-enter") return entry;
      if (selector === ".season-dropdown") return state.open ? list : null;
      if (selector === ".season-enter .season-enter-text-name") {
        return { textContent: state.selected };
      }
      throw Error(selector);
    },
  };
  const document = { querySelector: () => root, querySelectorAll: () => [root] };
  const page = {
    async waitForSelector() {
      if (options.missing) throw Object.assign(new Error(), { name: "TimeoutError" });
    },
    async waitForTimeout() {},
    async evaluate(fn, ...args) {
      return vm.runInNewContext("(" + fn.toString() + ")(...args)", { document, args });
    },
  };
  return { page, state };
}

(async () => {
  await selectBlblCollection(null, { data: {} });
  const choose = (page) => selectBlblCollection(page, { data: { collection: "剪辑" } });
  for (const [names, options] of [
    [["剪辑课", "剪辑"], {}],
    [["剪辑课"], { appendAt: 2, extra: "剪辑" }],
    [["剪辑"], { selected: "剪辑" }],
  ]) {
    const { page, state } = fixture(names, options);
    await choose(page);
    assert.deepEqual(state.clicks, options.selected ? [] : ["剪辑"]);
    assert.equal(state.open, false);
  }
  for (const [names, options, pattern] of [
    [[], {}, /暂无/],
    [["剪辑课"], {}, /未找到目标/],
    [["剪辑", "剪辑"], {}, /同名/],
    [["剪辑"], { appendAt: 2, extra: "剪辑" }, /同名/],
    [["剪辑"], { appendAt: 3, extra: "剪辑" }, /列表已变化/],
    [["剪辑"], { disabled: true }, /入口/],
    [["剪辑"], { blockItem: true }, /不可选/],
    [["剪辑"], { missing: true }, /账号权限/],
    [["剪辑"], { readback: "剪辑课" }, /回读不一致/],
  ]) {
    const { page, state } = fixture(names, options);
    await assert.rejects(choose(page), (err) => err.noRetry === true && pattern.test(err.message));
    if (!options.readback) assert.equal(state.clicks.length, 0);
  }
  console.log("B 站合集选择、回读与 CLI/HTTP 透传测试通过");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
