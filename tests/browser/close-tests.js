export async function runCloseTests({ test, assert, fixture }) {
  const { createDownloadController, createAutoClose, readSettings } = globalThis.FFAD;

  function harness() {
    let time = Date.parse("2026-01-01T00:00:00Z");
    const now = () => time;
    const session = {};
    const saved = {};
    const removed = [];
    const items = new Map();
    const tab = (id) => ({ id, windowId: 7, pinned: false, status: "complete" });
    const open = new Map([[0, tab(0)]]);
    const storage = {
      async get(key) { return structuredClone(key === null ? session : { [key]: session[key] }); },
      async set(values) { Object.assign(session, structuredClone(values)); },
      async remove(key) { delete session[key]; }
    };
    const tabs = {
      async get(id) { return open.get(id); },
      async query({ windowId }) { return [...open.values()].filter((t) => t.windowId === windowId); },
      async sendMessage(id, message, options) {
        return { eligible: message.type === "CHECK_CLOSE" && options.documentId === "doc-" + id &&
          message.clickedAt === session["ffad:tab:" + id]?.clickedAt };
      },
      async remove(id) { removed.push(id); open.delete(id); }
    };
    const getSettings = () => readSettings({ get: async () => saved });
    const lookupDownload = async (id) => items.get(id);
    const create = () => createDownloadController({
      storage, now, lookupDownload, getEnabled: async () => (await getSettings()).autoEnabled,
      autoClose: createAutoClose({ tabs, now, lookupDownload, getSettings }),
      fingerprint: async (value) => value
    });
    let controller = create();
    const url = (id) => "https://fuckingfast.co/part-" + id;
    const sender = (id, file = id) => ({ tab: open.get(id), url: url(file), frameId: 0, documentId: "doc-" + id });
    const clicked = (id, file = id) => controller.handleMessage(
      { type: "ATTEMPT_RESULT", result: "clicked", clickedAt: time }, sender(id, file));
    async function begin(id = 1, { file = id, name = "part.rar", early = false } = {}) {
      open.set(id, tab(id));
      await controller.handleMessage({ type: "PAGE_STATUS", status: "candidate", valid: 1,
        expectedFilename: name }, sender(id, file));
      const grant = await controller.handleMessage({ type: "CLAIM_ATTEMPT" }, sender(id, file));
      if (grant.allowed && !early) await clicked(id, file);
      return grant.allowed;
    }
    async function created(id = 1, extra = {}) {
      const item = { id: id + 100, referrer: url(id), filename: "part.rar", bytesReceived: 1024,
        state: "in_progress", paused: false, danger: "safe", startTime: new Date(time).toISOString(), ...extra };
      items.set(item.id, item);
      return controller.downloadCreated(item);
    }
    async function advance(ms = 2000) { time += ms; await controller.tick(); }
    return { saved, session, items, open, tabs, removed, begin, clicked, created, advance, now,
      restart() { controller = create(); return controller.recover(); },
      get controller() { return controller; } };
  }

  for (const count of [1, 5, 10, 20]) {
    test(count + " independent file tabs close once in reverse confirmation order", async () => {
      const h = harness();
      const ids = Array.from({ length: count }, (_, i) => i + 1);
      await Promise.all(ids.map((id) => h.begin(id)));
      for (const id of ids.slice().reverse()) assert(await h.created(id), "Exact referrer was missed");
      await h.advance(1999);
      assert(!h.removed.length, "A tab closed early");
      await Promise.all([h.advance(1), h.controller.tick()]);
      assert(h.removed.length === count && ids.every((id) => h.removed.includes(id)), "Missing or duplicate close");
      assert(h.open.has(0) && !Object.keys(h.session).length, "Source closed or stale state retained");
    });
  }

  test("20 tabs with two unconfirmed downloads keep both failures and source", async () => {
    const h = harness();
    for (let id = 1; id <= 20; id++) {
      await h.begin(id);
      if (id <= 18) await h.created(id);
    }
    await h.advance();
    assert(h.removed.length === 18 && h.open.has(19) && h.open.has(20) && h.open.has(0), "Wrong tabs closed");
  });

  for (const [name, change] of Object.entries({
    "failed transfer": { error: "NETWORK_FAILED" },
    "user cancellation": { error: "USER_CANCELED" },
    "interrupted transfer": { state: "interrupted" },
    "paused transfer": { paused: true },
    "blocked transfer": { error: "FILE_BLOCKED" },
    "security warning": { danger: "uncommon" },
    "no transferred bytes": { bytesReceived: 0 },
    "missing safety state": { danger: undefined },
    "changed download ID": { id: 102 },
    "different referrer": { referrer: "https://example.invalid/" },
    "changed filename": { filename: "other.rar" }
  })) {
    test(name + " discovered by final download lookup keeps tab open", async () => {
      const h = harness();
      await h.begin(); await h.created();
      Object.assign(h.items.get(101), change);
      await h.advance();
      assert(!h.removed.length && h.session["ffad:tab:1"].closeCancelled, "Unsafe download closed a tab");
    });
  }

  for (const [name, change] of Object.entries({
    "pinned tab": (h) => { h.open.get(1).pinned = true; },
    "original page with child": (h) => { h.open.get(0).openerTabId = 1; },
    "last tab in window": (h) => { h.open.get(0).windowId = 8; },
    "document replaced": (h) => { h.tabs.sendMessage = async () => ({ eligible: false }); },
    "navigation": (h) => h.controller.tabLoading(1),
    "manual closure": (h) => h.controller.tabRemoved(1),
    "missing API": (h) => { delete h.tabs.query; },
    "permission error": (h) => { h.tabs.remove = async () => { throw new Error("denied"); }; },
    "download erased": (h) => h.controller.downloadChanged({ id: 101, exists: { current: false } }),
    "pause during countdown": (h) => h.controller.downloadChanged({ id: 101, paused: { current: true } }),
    "cancel during countdown": (h) => h.controller.downloadChanged({ id: 101, state: { current: "interrupted" } }),
    "automatic download disabled": (h) => { h.saved.autoEnabled = false; },
    "automatic close disabled": (h) => { h.saved.autoCloseTabs = false; },
    "second event for same source": (h) => h.created(1, { id: 300 }),
    "reload": (h) => h.controller.handleMessage({ type: "PAGE_STATUS", status: "candidate", valid: 1 },
      { tab: h.open.get(1), frameId: 0, url: "https://fuckingfast.co/part-1", documentId: "new" })
  })) {
    test(name + " prevents pending close and retries", async () => {
      const h = harness();
      await h.begin(); await h.created();
      assert(h.session["ffad:tab:1"].closeDueAt, "Close never scheduled");
      await change(h);
      await h.advance(); await h.restart();
      assert(!h.removed.length && !h.session["ffad:tab:1"]?.closeDueAt, "Unsafe close or stale operation");
    });
  }

  test("Auto Close off preserves download tracking", async () => {
    const h = harness();
    h.saved.autoCloseTabs = false;
    await h.begin(); await h.created(); await h.advance();
    assert(!h.removed.length && h.session["ffad:tab:1"].download === "started", "OFF changed tracking");
  });

  test("manual download without an enabled claim cannot close a tab", async () => {
    const h = harness();
    h.saved.autoEnabled = false;
    assert(!(await h.begin()), "Disabled automation granted a claim");
    await h.created(); await h.advance();
    assert(!h.removed.length, "Manual download closed a tab");
  });

  test("same file in two tabs is ambiguous even with the correct filename", async () => {
    const h = harness();
    await h.begin(); await h.begin(2, { file: 1 }); await h.created(); await h.advance();
    assert(!h.removed.length, "Ambiguous owner was selected");
  });

  test("missing referrer can update status but never close a tab", async () => {
    const h = harness();
    await h.begin(); await h.created(1, { referrer: "" }); await h.advance();
    assert(!h.removed.length && h.session["ffad:tab:1"].download === "started", "Filename authorized closure");
  });

  test("an empty early event cannot confirm by timing alone", async () => {
    const h = harness();
    await h.begin(1, { early: true }); await h.created(1, { referrer: "", filename: "" });
    await h.clicked(1); await h.advance();
    assert(!h.removed.length && h.session["ffad:tab:1"].download === "waiting", "Empty event became evidence");
  });

  test("early exact event, delayed filename, completion and worker restart preserve the delay", async () => {
    const h = harness();
    h.saved.autoCloseDelaySeconds = 5;
    await h.begin(1, { early: true }); await h.created(1, { filename: "" }); await h.clicked(1);
    await h.advance(2500);
    assert(!h.removed.length, "Missing filename authorized closure");
    Object.assign(h.items.get(101), { filename: "part.rar", state: "complete" });
    await h.controller.downloadChanged({ id: 101, state: { current: "complete" } });
    await h.restart(); await h.advance(4999);
    assert(!h.removed.length, "Restart shortened the delay");
    await h.advance(1);
    assert(h.removed.join() === "1", "Completed download lost after restart");
  });

  test("disabled then re-enabled during countdown never revives cancelled closes", async () => {
    const h = harness();
    await h.begin(); await h.created(); await h.controller.enabledChanged(false);
    await h.controller.enabledChanged(true); await h.advance();
    assert(!h.removed.length, "Re-enabled a cancelled operation");
  });

  test("stale close expires on late worker wake", async () => {
    const h = harness();
    await h.begin(); await h.created(); await h.advance(30000); await h.restart();
    assert(!h.removed.length && !h.session["ffad:tab:1"].closeDueAt, "Stale close ran");
  });

  test("simultaneous closures preserve the last tab even with overlapping window queries", async () => {
    const h = harness();
    h.open.delete(0);
    await h.begin(); await h.begin(2); await h.created(); await h.created(2); await h.advance();
    assert(h.open.size === 1, "Entire window was closed");
  });

  test("visible challenge vetoes an otherwise valid control", async () => {
    const root = await fixture("observed-valid");
    document.body.append(root);
    try {
      const challenge = document.createElement("div");
      challenge.className = "g-recaptcha";
      challenge.textContent = "Challenge";
      root.append(challenge);
      assert(globalThis.FFAD.fuckingFast.detectDownloadControl(root, "https://fuckingfast.co/abc123").reason ===
        "needs-attention", "Challenge was ignored");
    } finally { root.remove(); }
  });
}
