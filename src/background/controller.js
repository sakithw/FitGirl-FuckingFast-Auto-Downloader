"use strict";

const FFAD_TIMEOUT_MS = 15000;
const FFAD_STATE_PREFIX = "ffad:tab:";

async function ffadFingerprint(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function createDownloadController({ storage, getEnabled, now = Date.now, fingerprint = ffadFingerprint,
  scheduleDeadline = async () => {}, clearDeadline = async () => {},
  lookupDownload = async () => null, autoClose = null, onEvent = () => {} }) {
  const host = globalThis.FFAD.fuckingFast;
  const workerStartedAt = now();
  const elapsed = (since) => Math.max(0, Math.round(now() - since));
  const emit = (code, details = {}) => onEvent(code, { tMs: elapsed(workerStartedAt), ...details });
  // A change arriving during asynchronous Chrome checks must veto removal immediately.
  const checking = new Map();
  function invalidate(tabId, downloadId) {
    for (const check of checking.values()) {
      if ((tabId === undefined || check.tabId === tabId) &&
          (downloadId === undefined || check.downloadId === downloadId)) check.cancelled = true;
    }
  }
  function cancelClose(record) {
    if (record.closeDueAt || record.awaitingName) record.closeCancelled = true;
    record.closeEligible = false;
    delete record.closeDueAt;
    delete record.awaitingName;
  }
  let serial = Promise.resolve();
  const locked = (work) => {
    const next = serial.then(work, work);
    serial = next.catch(() => {});
    return next;
  };
  const keyFor = (tabId) => `${FFAD_STATE_PREFIX}${tabId}`;
  const pageFromSender = (sender, requireFilePage = true) => {
    if (!Number.isInteger(sender?.tab?.id) || sender.frameId !== 0 ||
        !host.isSupportedUrl(sender.url)) return null;
    const url = new URL(sender.url);
    if (requireFilePage && !/^\/[A-Za-z0-9_-]+$/.test(url.pathname)) return null;
    return { tabId: sender.tab.id, documentId: sender.documentId || `tab-${sender.tab.id}`,
      fingerprintInput: `${url.origin}${url.pathname}` };
  };
  const fresh = (documentId) => ({
    documentId, detection: "unknown", valid: 0, invalid: 0, reason: null,
    attempt: "idle", download: "none", fallback: false, error: null,
    attemptedAt: 0, clickedAt: 0, fingerprint: null, expectedFilenameHash: null,
    downloadId: null, metadataDetails: []
  });
  const publicState = (record) => {
    if (!record) return { detection: "unknown", valid: 0, invalid: 0, reason: null,
      attempt: "idle", download: "none", fallback: false, error: null };
    const { detection, valid, invalid, reason, attempt, download, fallback, error } = record;
    return { detection, valid, invalid, reason, attempt, download, fallback, error,
      closeDueAt: record.closeDueAt, closeCancelled: record.closeCancelled };
  };
  const getRecord = async (tabId) => (await storage.get(keyFor(tabId)))[keyFor(tabId)];
  const putRecord = (tabId, record) => storage.set({ [keyFor(tabId)]: record });
  const entries = (all) => Object.entries(all).filter(([key, record]) =>
    key.startsWith(FFAD_STATE_PREFIX) && record && Number.isInteger(Number(key.slice(FFAD_STATE_PREFIX.length))));

  async function expire(tabId, record) {
    if (record?.awaitingName && now() - record.attemptedAt >= FFAD_TIMEOUT_MS) {
      cancelClose(record);
      await putRecord(tabId, record);
    }
    if (record?.download === "waiting" && now() - record.attemptedAt >= FFAD_TIMEOUT_MS) {
      cancelClose(record);
      record.metadataDetails = [];
      record.download = "unconfirmed";
      record.fallback = true;
      record.error = "No matching browser download was observed after one click.";
      await putRecord(tabId, record);
      emit("attempt-timed-out", { sinceClaimMs: elapsed(record.attemptedAt) });
      return true;
    }
    return false;
  }

  async function updateAlarm() {
    const all = await storage.get(null);
    const deadlines = entries(all)
      .flatMap(([, record]) => {
        if (record.closeDueAt) return [record.closeDueAt];
        return record.download === "waiting" || record.awaitingName ? [record.attemptedAt + FFAD_TIMEOUT_MS] : [];
      });
    if (deadlines.length) await scheduleDeadline(Math.min(...deadlines));
    else await clearDeadline();
  }

  async function takeDue() {
    const all = await storage.get(null);
    const due = [];
    for (const [key, record] of entries(all)) {
      const tabId = Number(key.slice(FFAD_STATE_PREFIX.length));
      await expire(tabId, record);
      if (!record.closeDueAt || record.closeDueAt > now()) continue;
      // Consume durably before invoking Chrome. A restart can miss a close, never replay it.
      const operation = { ...record };
      const check = { tabId, downloadId: operation.downloadId, cancelled: false };
      checking.set(tabId, check);
      cancelClose(record);
      delete record.closeCancelled;
      due.push({ key, operation, check, record });
    }
    try {
      if (due.length) await storage.set(Object.fromEntries(due.map(({ key, record }) => [key, record])));
      await updateAlarm();
      return due;
    } catch (error) {
      for (const { check } of due) checking.delete(check.tabId);
      throw error;
    }
  }

  async function finishClose({ key, operation, check }) {
    let timer;
    let closed = false;
    try {
      closed = await Promise.race([
        autoClose.removeIfSafe(check.tabId, operation, fingerprint, () => !check.cancelled),
        new Promise((resolve) => { timer = setTimeout(() => resolve(false), 1500); })
      ]);
    } catch { emit("close-cancelled"); }
    finally {
      check.cancelled = true;
      if (checking.get(check.tabId) === check) checking.delete(check.tabId);
      clearTimeout(timer);
    }
    await locked(async () => {
      const record = await getRecord(check.tabId);
      if (record?.documentId !== operation.documentId || record.downloadId !== check.downloadId) return;
      if (closed) await storage.remove(key);
      else await putRecord(check.tabId, { ...record, closeCancelled: true });
    });
  }

  async function reconcile() {
    const due = await locked(takeDue);
    await Promise.all(due.map(finishClose));
  }

  async function reportPage(message, sender) {
    const page = pageFromSender(sender, false);
    if (!page) return { accepted: false };
    const allowed = new Set(["candidate", "missing", "invalid", "ambiguous", "unsupported-page", "error"]);
    if (!allowed.has(message.status)) return { accepted: false };
    const existing = await getRecord(page.tabId);
    const sameDocument = existing?.documentId === page.documentId;
    if (!sameDocument || message.status !== "candidate" || message.valid !== 1) invalidate(page.tabId);
    const record = sameDocument ? existing : fresh(page.documentId);
    record.documentId = page.documentId;
    record.detection = message.status;
    record.valid = Number.isInteger(message.valid) ? Math.max(0, Math.min(message.valid, 99)) : 0;
    record.invalid = Number.isInteger(message.invalid) ? Math.max(0, Math.min(message.invalid, 99)) : 0;
    record.reason = typeof message.reason === "string" && /^[a-z-]{1,40}$/.test(message.reason) ? message.reason : null;
    if (record.closeEligible && (record.detection !== "candidate" || record.valid !== 1)) cancelClose(record);
    if (record.attempt === "idle" && message.status === "candidate") {
      const name = host.normalizeFilename(message.expectedFilename);
      record.expectedFilenameHash = name ? await fingerprint(`filename:${name}`) : null;
    }
    await putRecord(page.tabId, record);
    return { accepted: true };
  }

  async function claim(sender) {
    const page = pageFromSender(sender);
    if (!page) return { allowed: false, reason: "unsupported-page" };
    if (!(await getEnabled())) return { allowed: false, reason: "automation-disabled" };
    const record = await getRecord(page.tabId);
    if (!record || record.documentId !== page.documentId ||
        record.detection !== "candidate" || record.valid !== 1) {
      return { allowed: false, reason: "no-candidate" };
    }
    if (record.attempt !== "idle") return { allowed: false, reason: "already-attempted" };
    record.attempt = "claimed";
    record.download = "waiting";
    record.attemptedAt = now();
    record.fingerprint = await fingerprint(page.fingerprintInput);
    record.windowId = sender.tab.windowId;
    record.closeEligible = Boolean(autoClose && !record.sourcePage && sender.documentId && Number.isInteger(record.windowId) &&
      sender.tab.pinned === false && await autoClose.enabled());
    // Two overlapping attempts for the same path cannot be distinguished by referrer.
    if (autoClose) {
      for (const [key, other] of entries(await storage.get(null))) {
        if (other.fingerprint !== record.fingerprint ||
            (!other.closeDueAt && now() - other.attemptedAt >= FFAD_TIMEOUT_MS)) continue;
        invalidate(undefined, other.downloadId);
        cancelClose(record);
        cancelClose(other);
        await storage.set({ [key]: other });
      }
    }
    await putRecord(page.tabId, record);
    await updateAlarm();
    emit("attempt-claimed", { sinceClaimMs: 0 });
    return { allowed: true, reason: "attempt-started" };
  }

  async function nameHash(path) {
    const name = host.normalizeFilename(path, true);
    return name ? fingerprint("filename:" + name) : null;
  }

  async function scheduleClose(record, hash) {
    if (!record.closeEligible) return;
    const delay = await autoClose.enabled();
    if (!delay || (record.expectedFilenameHash && hash && hash !== record.expectedFilenameHash)) {
      cancelClose(record);
    } else if (record.expectedFilenameHash && !hash) {
      record.awaitingName = true;
    } else {
      delete record.awaitingName;
      record.closeDueAt = now() + delay * 1000;
    }
  }

  async function confirmDownload(key, record, detail) {
    const { id, startedAt, state, filenameHash, referrerHash } = detail;
    if (record.download !== "waiting" || record.attempt !== "clicked" ||
        startedAt < record.clickedAt || now() - record.attemptedAt >= FFAD_TIMEOUT_MS) return false;
    const exact = referrerHash && referrerHash === record.fingerprint;
    if (!exact && (!filenameHash || filenameHash !== record.expectedFilenameHash)) return false;

    record.download = state === "interrupted" ? "interrupted" : state === "complete" ? "complete" : "started";
    record.downloadId = id;
    record.downloadStartedAt = startedAt;
    record.metadataDetails = [];
    record.fallback = state === "interrupted";
    record.error = record.fallback ? "Browser download was interrupted." : null;
    // Filename fallback is status-only, even if there is only one pending tab.
    if (!exact || detail.unsafe || record.fallback) cancelClose(record);
    else await scheduleClose(record, filenameHash);
    await storage.set({ [key]: record });
    emit(exact ? "download-matched-referrer" : "download-matched-filename", {
      sinceClaimMs: elapsed(record.attemptedAt), sinceClickMs: elapsed(record.clickedAt)
    });
    emit(record.fallback ? "download-unconfirmed" : "attempt-confirmed", { sinceClaimMs: elapsed(record.attemptedAt) });
    await updateAlarm();
    return true;
  }

  async function reportAttempt(message, sender) {
    const page = pageFromSender(sender);
    if (!page) return { accepted: false };
    const record = await getRecord(page.tabId);
    if (!record || record.documentId !== page.documentId || record.attempt !== "claimed") {
      return { accepted: false };
    }
    if (message.result === "clicked") {
      record.attempt = "clicked";
      record.clickedAt = Number.isFinite(message.clickedAt) &&
        message.clickedAt >= record.attemptedAt && message.clickedAt <= now() ? message.clickedAt : now();
      emit("click-reported", { sinceClaimMs: elapsed(record.attemptedAt) });
      const candidate = record.metadataDetails?.[0];
      if (candidate && await confirmDownload(keyFor(page.tabId), record, candidate)) return { accepted: true };
    } else if (["invalidated", "click-error", "disabled-after-claim", "grant-expired"].includes(message.result)) {
      cancelClose(record);
      record.metadataDetails = [];
      record.attempt = "failed";
      record.download = "unconfirmed";
      record.fallback = true;
      record.error = message.result === "click-error" ? "Automatic click failed." :
        message.result === "disabled-after-claim" ? "Auto Download was turned off before clicking." :
          message.result === "grant-expired" ? "Click grant expired." : "Control changed before clicking.";
    } else return { accepted: false };
    await putRecord(page.tabId, record);
    return { accepted: true };
  }

  async function downloadCreated(item) {
    if (!Number.isInteger(item?.id) || item.byExtensionId) return false;
    const startedAt = Date.parse(item.startTime);
    if (!Number.isFinite(startedAt) || startedAt > now()) return false;
    const records = entries(await storage.get(null));
    if (records.some(([, r]) => r.downloadId === item.id ||
        r.metadataDetails?.some((candidate) => candidate.id === item.id))) return false;

    const page = host.parseFilePageUrl(item.referrer);
    if (item.referrer && !page) return false;
    const referrerHash = page ? await fingerprint(page.url.origin + page.url.pathname) : null;
    const filenameHash = await nameHash(item.filename);
    const matches = [];
    for (const [key, record] of records) {
      if (!record.attemptedAt || startedAt < (record.clickedAt || record.attemptedAt)) continue;
      if (referrerHash && record.fingerprint !== referrerHash) continue;
      if (!referrerHash && item.filename && (!filenameHash || filenameHash !== record.expectedFilenameHash)) continue;
      if (record.download === "waiting" && now() - record.attemptedAt < FFAD_TIMEOUT_MS) {
        matches.push([key, record]);
      } else if (referrerHash && record.downloadId !== null) {
        // A second browser download with the same source makes ownership ambiguous.
        invalidate(undefined, record.downloadId);
        if (!record.closeEligible) continue;
        cancelClose(record);
        await storage.set({ [key]: record });
      }
    }
    if (matches.length !== 1) return false;
    const [key, record] = matches[0];
    const detail = { id: item.id, startedAt, referrerHash, filenameHash, state: item.state,
      unsafe: Boolean(autoClose?.unsafe(item)) };
    if (record.metadataDetails?.[0]?.referrerHash && referrerHash) {
      record.metadataDetails = [];
      record.ambiguous = true;
      cancelClose(record);
      await storage.set({ [key]: record });
      return false;
    }
    if (record.ambiguous || (record.metadataDetails?.[0]?.referrerHash && !referrerHash)) return false;
    if (await confirmDownload(key, record, detail)) return true;
    record.metadataDetails = [detail];
    await storage.set({ [key]: record });
    return false;
  }

  async function downloadChanged(delta) {
    if (!Number.isInteger(delta?.id)) return false;
    const match = entries(await storage.get(null)).find(([, record]) =>
      record.downloadId === delta.id || record.metadataDetails?.[0]?.id === delta.id);
    if (!match) return false;
    const [key, record] = match;
    const state = delta.state?.current;
    const unsafe = autoClose?.unsafe({ state, paused: delta.paused?.current,
      danger: delta.danger?.current, error: delta.error?.current });
    const terminal = ["complete", "interrupted"].includes(state);
    if (!record.metadataDetails?.length && !record.awaitingName && !terminal &&
        !unsafe && delta.exists?.current !== false) return false;
    if (unsafe || delta.exists?.current === false) cancelClose(record);
    const detail = record.metadataDetails?.[0];
    if (detail || record.awaitingName) {
      let metadata;
      if (!delta.filename?.current) {
        try { metadata = await lookupDownload(delta.id); } catch { cancelClose(record); }
        if (metadata && (metadata.id !== delta.id || metadata.byExtensionId || autoClose?.unsafe(metadata))) {
          cancelClose(record);
          metadata = null;
        }
      }
      const hash = await nameHash(delta.filename?.current || metadata?.filename);
      if (detail) {
        if (hash) detail.filenameHash = hash;
        detail.state = state || metadata?.state || detail.state;
        if (await confirmDownload(key, record, detail)) return true;
      } else if (hash && now() - record.attemptedAt < FFAD_TIMEOUT_MS) {
        await scheduleClose(record, hash);
      }
    }
    if (!detail && terminal) {
      record.download = state;
      record.fallback = state === "interrupted";
      record.error = record.fallback ? "Browser download was interrupted." : null;
    }
    await storage.set({ [key]: record });
    await updateAlarm();
    return !detail;
  }

  async function status(tabId) {
    const enabled = await getEnabled();
    const record = Number.isInteger(tabId) ? await getRecord(tabId) : null;
    await expire(tabId, record);
    return { enabled, ...publicState(record) };
  }

  async function tabLoading(tabId) {
    const record = await getRecord(tabId);
    if (!record) return;
    cancelClose(record);
    record.metadataDetails = [];
    if (record.download === "waiting") record.download = "unconfirmed";
    record.detection = "unknown";
    record.valid = 0;
    record.invalid = 0;
    record.reason = null;
    await putRecord(tabId, record);
    await updateAlarm();
  }

  async function tabRemoved(tabId) {
    if (Number.isInteger(tabId)) await storage.remove(keyFor(tabId));
    await updateAlarm();
  }

  async function protectSource(tabId) {
    const record = await getRecord(tabId);
    if (!record) return;
    record.sourcePage = true;
    cancelClose(record);
    await putRecord(tabId, record);
    await updateAlarm();
  }

  async function enabledChanged(enabled) {
    if (!enabled) {
      for (const [key, record] of entries(await storage.get(null))) {
        if (!record.closeEligible) continue;
        cancelClose(record);
        await storage.set({ [key]: record });
      }
    }
    await updateAlarm();
  }

  async function handleMessage(message, sender) {
    if (!message || typeof message.type !== "string") return { error: "invalid-message" };
    if (message.type === "GET_STATUS") return locked(() => status(message.tabId));
    if (message.type === "PAGE_STATUS") return locked(() => reportPage(message, sender));
    if (message.type === "CLAIM_ATTEMPT") return locked(() => claim(sender));
    if (message.type === "ATTEMPT_RESULT") return locked(() => reportAttempt(message, sender));
    if (message.type === "NO_DOWNLOAD") return locked(async () => {
      const page = pageFromSender(sender);
      if (!page) return { accepted: false };
      const record = await getRecord(page.tabId);
      if (!record || record.documentId !== page.documentId) return { accepted: false };
      await expire(page.tabId, record);
      await updateAlarm();
      return { accepted: true };
    });
    return { error: "unknown-message" };
  }

  return Object.freeze({ handleMessage,
    downloadCreated: (item) => locked(() => downloadCreated(item)),
    downloadChanged(delta) {
      if (delta?.paused?.current || delta?.error?.current || delta?.danger?.current ||
          delta?.state?.current === "interrupted" || delta?.exists?.current === false) invalidate(undefined, delta.id);
      return locked(() => downloadChanged(delta));
    },
    tabLoading(tabId) {
      invalidate(tabId);
      return locked(() => tabLoading(tabId));
    },
    tabRemoved(tabId) {
      invalidate(tabId);
      return locked(() => tabRemoved(tabId));
    },
    protectSource(tabId) {
      invalidate(tabId);
      return locked(() => protectSource(tabId));
    },
    enabledChanged(enabled) {
      if (!enabled) invalidate();
      return locked(() => enabledChanged(enabled));
    },
    recover: reconcile, tick: reconcile });
}

globalThis.FFAD = globalThis.FFAD || {};
globalThis.FFAD.createDownloadController = createDownloadController;
