"use strict";

import {
  isCollectionPlaceholder,
  matchCollectionOption,
  normalizeCollectionName,
} from "../../../shared/videoCollection.js";
import { isPageClosedError } from "./uploadTimeouts.js";

// B 站同一页面也有创建合集、批量添加等控件。只操作当前视频的「加入合集」。
const ROOT = ".video-season .video-season-select .season-select";

function stop(message) {
  const err = new Error("B 站合集：" + message);
  err.noRetry = true;
  throw err;
}

// 在页面上下文执行，避免把付费角标、悬浮提示、创建入口当成合集名称。
function inspectList(rootSelector, pick) {
  const root = document.querySelector(rootSelector);
  const list = root && root.querySelector(".season-dropdown");
  if (!list || !list.getClientRects().length) return null;
  const items = Array.from(list.querySelectorAll(".season-content .season-item"));
  const names = items.map((item) => {
    const title = item.querySelector(".season-item-title");
    return title ? title.textContent.trim() : "";
  });
  if (!pick) {
    // 列表触底后异步追加下一页，不能找到第一项就直接选中。
    list.scrollTop = list.scrollHeight;
    return names;
  }
  // 匹配、点击之间可能有新一页进入，必须在同一轮页面执行中复查。
  if (JSON.stringify(names) !== JSON.stringify(pick.names)) return "changed";
  const item = items[pick.index];
  if (!item || item.classList.contains("disabled") || !item.getClientRects().length) {
    return "disabled";
  }
  // B 站再次点已选项会取消选择。
  if (item.classList.contains("season-item-active")) {
    root.querySelector(".season-enter").click();
  } else {
    item.click();
  }
  return "picked";
}

async function readAllOptions(page) {
  let previous;
  for (let round = 0; round < 24; round++) {
    const names = await page.evaluate(inspectList, ROOT);
    if (names === null) stop("列表在选择前已关闭");
    if (previous && JSON.stringify(names) === JSON.stringify(previous)) {
      if (names.some((name) => !normalizeCollectionName(name))) {
        stop("部分选项缺少名称，无法确认是否同名");
      }
      return names;
    }
    previous = names;
    // 平台对触底加载有 500ms 防抖，等待列表稳定后再匹配。
    await page.waitForTimeout(1500);
  }
  stop("列表仍在加载，无法确认名称唯一");
}

export async function selectBlblCollection(page, data = {}) {
  const video = data.data || {};
  const raw = video.collection || video.collectionName || data.collection || data.collectionName;
  if (!raw) return;
  const target = normalizeCollectionName(raw);
  if (!target || isCollectionPlaceholder(target)) stop("请提供有效的合集名称");

  try {
    await page.waitForSelector(ROOT + " .season-enter", { visible: true, timeout: 10000 });
    const opened = await page.evaluate((selector) => {
      const widgets = document.querySelectorAll(selector);
      if (widgets.length !== 1) return false;
      const entry = widgets[0].querySelector(".season-enter");
      if (!entry || entry.classList.contains("disabled")) return false;
      if (!widgets[0].querySelector(".season-dropdown")) entry.click();
      return true;
    }, ROOT);
    if (!opened) stop("无法唯一确定可用的「加入合集」入口");
    await page.waitForSelector(ROOT + " .season-dropdown", { visible: true, timeout: 5000 });
    const names = await readAllOptions(page);
    const result = matchCollectionOption(names.map(normalizeCollectionName), target, "B 站");
    if (!result.ok) stop(result.error);
    const picked = await page.evaluate(inspectList, ROOT, { index: result.match.index, names });
    if (picked === "disabled") stop("目标合集不可选");
    if (picked !== "picked") stop("合集列表已变化，请重新确认");

    for (let i = 0; i < 20; i++) {
      const selected = await page.evaluate((selector) => {
        const root = document.querySelector(selector);
        if (!root || root.querySelector(".season-dropdown")) return "";
        const name = root.querySelector(".season-enter .season-enter-text-name");
        return name ? name.textContent : "";
      }, ROOT);
      if (normalizeCollectionName(selected) === target) {
        console.log("[blbl] 已选择并回读确认目标合集");
        return;
      }
      await page.waitForTimeout(200);
    }
    stop("选中后回读不一致，请检查合集是否需要分组");
  } catch (err) {
    if (isPageClosedError(err) || (err && err.noRetry)) throw err;
    if (err && err.name === "TimeoutError") {
      stop("未找到「加入合集」控件或列表，请检查账号权限");
    }
    stop("无法确认选择结果，已中止提交：" + (err?.message || String(err)));
  }
}
