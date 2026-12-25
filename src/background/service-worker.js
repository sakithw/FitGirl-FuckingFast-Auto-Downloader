"use strict";

importScripts("../settings.js", "../hosts/fuckingfast.js", "auto-close.js", "controller.js");

const getSettings = () => globalThis.FFAD.readSettings(chrome.storage.local);
const lookupDownload = async (id) => (await chrome.downloads.search({ id }))[0] || null;
let timer;
let armedAt;

// Timers handle short delays. A single alarm wakes a suspended worker, which
// rechecks the stored deadline and discards stale operations.
async function scheduleDeadline(when) {
  if (armedAt === when) return;
  clearTimeout(timer);
  armedAt = when;
  timer = setTimeout(runDeadlines, Math.max(0, when - Date.now()));
  await chrome.alarms.create("ffad-deadline", { when: Math.max(when, Date.now() + 30000) });
}
function runDeadlines() {
  armedAt = undefined;
  controller.tick().catch(() => console.error("[FFAD] Deadline check failed."));
}
function clearDeadline() {
  clearTimeout(timer);
  armedAt = undefined;
  return chrome.alarms.clear("ffad-deadline");
}

const controller = globalThis.FFAD.createDownloadController({
  storage: chrome.storage.session,
  getEnabled: async () => (await getSettings()).autoEnabled,
  autoClose: globalThis.FFAD.createAutoClose({ tabs: chrome.tabs, getSettings, lookupDownload }),
  scheduleDeadline, clearDeadline, lookupDownload,
  onEvent: (code, details) => {
    const fields = ["tMs", "sinceClaimMs", "sinceClickMs", "pendingCount", "value", "reason"]
      .filter((key) => details[key] !== null && details[key] !== undefined)
      .map((key) => `${key}=${details[key]}`);
    console.info(`[FFAD] ${code}; ${fields.join("; ")}.`);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  controller.handleMessage(message, sender)
    .then(sendResponse)
    .catch(() => sendResponse({ error: "worker-error" }));
  return true;
});

chrome.downloads.onCreated.addListener((item) => {
  controller.downloadCreated(item).catch(() => {
    console.error("[FFAD] Download event could not be processed.");
  });
});

chrome.downloads.onChanged.addListener((delta) => {
  controller.downloadChanged(delta).catch(() => {
    console.error("[FFAD] Download status could not be processed.");
  });
});

chrome.downloads.onErased.addListener((id) => {
  controller.downloadChanged({ id, exists: { current: false } }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  controller.tabRemoved(tabId).catch(() => {});
});

chrome.tabs.onCreated.addListener((tab) => {
  if (Number.isInteger(tab.openerTabId)) controller.protectSource(tab.openerTabId).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" || changeInfo.url || changeInfo.pinned || changeInfo.discarded) {
    controller.tabLoading(tabId).catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "ffad-deadline") runDeadlines();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && [changes.autoEnabled, changes.autoCloseTabs].some(
    (change) => change && change.newValue !== true)) {
    controller.enabledChanged(false).catch(() => {});
  }
});

controller.recover().catch(() => {
  console.error("[FFAD] Deadline recovery failed.");
});
