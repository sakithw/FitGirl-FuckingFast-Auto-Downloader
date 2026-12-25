"use strict";

// Chrome cannot atomically compare a document and remove its tab. Check the
// document by ID, then inspect the window immediately before the one removal.
function createAutoClose({ tabs, lookupDownload, getSettings, now = Date.now }) {
  // Concurrent queries can see the same window snapshot. Reserve each target
  // synchronously so two removals cannot count one another as a surviving tab.
  const removing = new Set();
  const snapshots = new Set();
  const unsafe = (item) => item.paused === true || Boolean(item.error) ||
    (item.danger !== undefined && item.danger !== "safe") ||
    (item.state !== undefined && !["in_progress", "complete"].includes(item.state));

  async function enabled() {
    try {
      const prefs = await getSettings();
      return prefs.autoEnabled && prefs.autoCloseTabs ? prefs.autoCloseDelaySeconds : 0;
    } catch { return 0; }
  }

  async function removeIfSafe(tabId, record, fingerprint, current) {
    const { documentId, clickedAt, downloadId, closeDueAt } = record;
    const timely = () => now() >= closeDueAt && now() - closeDueAt <= 5000;
    if (!timely() || !current() || !record.closeEligible || !documentId ||
        record.attempt !== "clicked" || record.detection !== "candidate" || record.valid !== 1 ||
        !["started", "complete"].includes(record.download)) return false;

    const tab = await tabs.get(tabId);
    if (tab?.id !== tabId || tab.windowId !== record.windowId || tab.pinned !== false ||
        tab.discarded || tab.pendingUrl || tab.status !== "complete") return false;
    const item = await lookupDownload(downloadId);
    if (item?.id !== downloadId || unsafe(item) || item.byExtensionId || item.exists === false ||
        item.danger !== "safe" || item.paused !== false ||
        !(item.state === "complete" || (item.state === "in_progress" && item.bytesReceived > 0)) ||
        Date.parse(item.startTime) !== record.downloadStartedAt || record.downloadStartedAt < clickedAt) return false;

    const host = globalThis.FFAD.fuckingFast;
    const referrer = host.parseFilePageUrl(item.referrer);
    if (!referrer || await fingerprint(referrer.url.origin + referrer.url.pathname) !== record.fingerprint) return false;
    if (record.expectedFilenameHash) {
      const name = host.normalizeFilename(item.filename, true);
      if (!name || await fingerprint("filename:" + name) !== record.expectedFilenameHash) return false;
    }
    const response = await tabs.sendMessage(tabId, { type: "CHECK_CLOSE", clickedAt }, { documentId });
    if (response?.eligible !== true || !(await enabled())) return false;
    // A slow query may return a snapshot taken before another removal finished.
    const reserved = new Set(removing);
    snapshots.add(reserved);
    let peers;
    try {
      peers = await tabs.query({ windowId: tab.windowId });
    } finally { snapshots.delete(reserved); }
    const target = peers.find((peer) => peer.id === tabId);
    if (target?.pinned !== false || target.status !== "complete" || target.discarded || target.pendingUrl ||
        !peers.some((peer) => Number.isInteger(peer.id) && peer.id !== tabId && peer.windowId === tab.windowId &&
          !reserved.has(peer.id) && !removing.has(peer.id)) ||
        peers.some((peer) => peer.openerTabId === tabId) || !current() || !timely()) return false;
    for (const snapshot of snapshots) snapshot.add(tabId);
    removing.add(tabId);
    try {
      await tabs.remove(tabId);
      return true;
    } finally { removing.delete(tabId); }
  }
  return Object.freeze({ enabled, unsafe, removeIfSafe });
}

globalThis.FFAD = globalThis.FFAD || {};
globalThis.FFAD.createAutoClose = createAutoClose;
