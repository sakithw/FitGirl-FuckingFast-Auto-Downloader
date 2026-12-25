"use strict";

function createPopupController(api, root, { requestTimeoutMs = 2000 } = {}) {
  const get = (id) => root.getElementById ? root.getElementById(id) : root.querySelector(`#${id}`);
  const action = get("automation-action");
  const close = get("auto-close");
  const delay = get("close-delay");
  const closeHelp = get("close-help");
  const delayHelp = get("delay-help");
  const savedCloseHelp = closeHelp.textContent;
  const savedDelayHelp = delayHelp.textContent;
  const label = get("action-label");
  const card = get("automation-card");
  const title = get("automation-title");
  const description = get("automation-description");
  const check = get("status-check");
  const pause = get("status-pause");
  const page = get("page-status");
  const instruction = get("page-instruction");
  const activity = get("activity-state");
  const fallback = get("fallback");
  const error = get("error");
  let refreshId = 0;
  let saving = false;
  let settingKnown = false;
  let preferences;
  let countdown;
  const detections = new Set(["unknown", "candidate", "missing", "invalid", "ambiguous",
    "error", "unsupported-page", "unsupported-host"]);
  get("version").textContent = `v${api.runtime.getManifest().version}`;

  function pageContext(tab) {
    if (typeof tab?.url !== "string") return "unknown";
    try {
      const url = new URL(tab.url);
      if (["chrome:", "chrome-extension:", "chrome-search:", "edge:", "about:"].includes(url.protocol)) return "restricted";
      return url.protocol === "https:" && url.hostname === "fuckingfast.co" && url.port === "" &&
        !url.username && !url.password && /^\/[A-Za-z0-9_-]+$/.test(url.pathname) ? "supported" : "unrelated";
    } catch { return "unknown"; }
  }

  async function bounded(work) {
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(work),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("request-timeout")), requestTimeoutMs); })
      ]);
    } finally { clearTimeout(timer); }
  }

  function showError(message) {
    error.hidden = !message;
    error.textContent = message || "";
  }

  function render(state) {
    settingKnown = typeof state.enabled === "boolean";
    const enabled = state.enabled === true;
    card.classList.remove("is-loading", "is-enabled", "is-disabled");
    card.classList.add(enabled ? "is-enabled" : "is-disabled");
    title.textContent = settingKnown ? enabled ? "Automation Enabled" : "Automation Paused" : "Setting unavailable";
    description.textContent = settingKnown ? "Both on by default · 2-second default delay" :
      "Reload the extension to try again.";
    check.toggleAttribute("hidden", !settingKnown || !enabled);
    pause.toggleAttribute("hidden", settingKnown && enabled);
    label.textContent = enabled ? "Disable Auto Download" : "Enable Auto Download";
    action.classList.toggle("is-enabled", enabled);
    action.setAttribute("aria-checked", String(enabled));
    const autoClose = settingKnown && (preferences?.autoCloseTabs ?? true);
    close.setAttribute("aria-checked", String(autoClose));
    delay.value = String(preferences?.autoCloseDelaySeconds ?? 2);
    action.disabled = close.disabled = saving || !settingKnown;
    delay.disabled = saving || !enabled || !autoClose;
    closeHelp.textContent = enabled ? savedCloseHelp : "Turn on Auto Download to close tabs automatically.";
    delayHelp.textContent = !enabled ? "Requires Auto Download." :
      autoClose ? savedDelayHelp : "Turn on Auto Close Tabs to choose a delay.";

    const nonFile = ["restricted", "unrelated"].includes(state.pageContext) ||
      ["unsupported-page", "unsupported-host"].includes(state.detection);
    const detectionLabels = { candidate: "Supported file page", missing: "Download control not found",
      invalid: "Download control needs manual review", ambiguous: "Multiple download controls found",
      error: "Could not inspect this file page." };
    const supported = !nonFile && (state.pageContext === "supported" || Boolean(detectionLabels[state.detection]));
    page.hidden = nonFile || (!supported && !state.statusFailure);
    page.textContent = state.statusFailure ? supported ? "Could not read this file page's status." :
      "Page details are not available." : detectionLabels[state.detection] ||
        (supported ? "Page detection not available yet." : "");
    instruction.textContent = supported ? "" : "Open a file link to begin";

    const downloads = { started: "Download observed", complete: "Download complete",
      interrupted: "Download interrupted", unconfirmed: "Download not confirmed", waiting: "Waiting for download confirmation" };
    const attempts = { claimed: "Automatic click pending", clicked: "Automatic click attempted", failed: "Manual action required" };
    activity.textContent = downloads[state.download] || attempts[state.attempt] || "";
    clearTimeout(countdown);
    if (state.closeCancelled) activity.textContent += " · Automatic closing cancelled";
    if (enabled && autoClose && state.closeDueAt && ["started", "complete"].includes(state.download)) {
      const update = () => {
        const remaining = Math.ceil((state.closeDueAt - Date.now()) / 1000);
        activity.textContent = remaining > 0 ?
          `Closing tab in ${remaining} second${remaining === 1 ? "" : "s"}` : downloads[state.download];
        if (remaining > 0) countdown = setTimeout(update, 250);
      };
      update();
    }
    activity.hidden = !activity.textContent;
    fallback.hidden = !state.fallback;
    showError(state.error);
  }

  async function refresh() {
    const id = ++refreshId;
    const [saved, tabs] = await Promise.allSettled([
      bounded(() => globalThis.FFAD.readSettings(api.storage.local)),
      bounded(() => api.tabs.query({ active: true, currentWindow: true }))
    ]);
    if (id !== refreshId) return;
    const settingAvailable = saved.status === "fulfilled" && saved.value && typeof saved.value === "object";
    preferences = settingAvailable ? saved.value : undefined;
    const enabled = preferences?.autoEnabled;
    // Resolve the setting before asking the worker so an unanswered page check
    // cannot keep the primary control stuck in its loading state.
    render({ enabled, detection: "unknown" });
    const tab = tabs.status === "fulfilled" ? tabs.value?.[0] : null;
    const context = pageContext(tab);
    let state = { detection: "unknown" };
    if (!["restricted", "unrelated"].includes(context) && Number.isInteger(tab?.id)) {
      try {
        const response = await bounded(() => api.runtime.sendMessage({ type: "GET_STATUS", tabId: tab.id }));
        // A valid status may include a real page/download error. An error-only
        // protocol response has no detection state and is handled separately.
        state = response && typeof response === "object" && detections.has(response.detection) ?
          response : { detection: "unknown", statusFailure: "invalid-response" };
      } catch { state.statusFailure = "request-failed"; }
    } else if (tabs.status === "rejected") {
      state.statusFailure = "tab-query-failed";
    }
    if (id !== refreshId) return;
    render({ ...state, enabled, pageContext: context });
    if (!settingAvailable) showError("Could not read Auto Download setting. Reload the extension.");
  }

  async function changeSetting(key, value) {
    if (saving || !settingKnown) return;
    saving = true;
    action.disabled = close.disabled = delay.disabled = true;
    showError("");
    try {
      await bounded(() => api.storage.local.set({ [key]: value }));
    } catch {
      saving = false;
      await refresh();
      showError("Could not save your preference.");
      return;
    }
    saving = false;
    await refresh();
  }

  action.addEventListener("click", () => changeSetting("autoEnabled", action.getAttribute("aria-checked") !== "true"));
  close.addEventListener("click", () => changeSetting("autoCloseTabs", close.getAttribute("aria-checked") !== "true"));
  delay.addEventListener("change", () => {
    if (!delay.disabled && delay.selectedIndex >= 0) changeSetting("autoCloseDelaySeconds", Number(delay.value));
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === "session" || (area === "local" &&
        (changes.autoEnabled || changes.autoCloseTabs || changes.autoCloseDelaySeconds))) refresh();
  });
  return Object.freeze({ refresh, render });
}

if (typeof chrome !== "undefined" && chrome.runtime?.getManifest && document.getElementById("version")) {
  createPopupController(chrome, document).refresh();
}

globalThis.FFAD = globalThis.FFAD || {};
globalThis.FFAD.createPopupController = createPopupController;
