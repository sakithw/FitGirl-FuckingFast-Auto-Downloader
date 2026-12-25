"use strict";

globalThis.FFAD = globalThis.FFAD || {};

// Missing keys inherit defaults without an install-time write racing a user edit.
const ffadDefaults = Object.freeze({ autoEnabled: true, autoCloseTabs: true, autoCloseDelaySeconds: 2 });
async function readSettings(local) {
  const saved = await local.get(ffadDefaults);
  if (!saved || typeof saved !== "object") throw new Error("Settings unavailable");
  const settings = { ...ffadDefaults, ...saved };
  return {
    autoEnabled: settings.autoEnabled === true,
    autoCloseTabs: settings.autoCloseTabs === true,
    autoCloseDelaySeconds: [1, 2, 3, 5].includes(settings.autoCloseDelaySeconds) ?
      settings.autoCloseDelaySeconds : ffadDefaults.autoCloseDelaySeconds
  };
}

globalThis.FFAD.readSettings = readSettings;
