(function initPresetPreviewBridge(root) {
  "use strict";

  if (root.__achievementsBridgeInstalled) return;
  root.__achievementsBridgeInstalled = true;

  function stripExtendedPrefix(raw) {
    let text = String(raw || "");
    if (text.startsWith("\\\\?\\UNC\\")) return "\\\\" + text.slice(8);
    if (text.startsWith("\\\\?\\")) return text.slice(4);
    if (text.startsWith("\\\\.\\")) return text.slice(4);
    return text;
  }

  function toMediaUrl(rawPath) {
    let trimmed = String(rawPath ?? "").trim();
    if (!trimmed) return "";
    // Preset templates sometimes blindly prepend file:/// to an already-resolved HTTP/achmedia URL.
    const wrappedHttpMatch = trimmed.match(/^file:\/\/\/+((?:https?:|data:|blob:|achmedia:).*)$/i);
    if (wrappedHttpMatch) {
      trimmed = wrappedHttpMatch[1];
    }
    if (/^(https?:|data:|blob:|achmedia:|assets\/|presets\/|sounds\/|\.\/|\/)/i.test(trimmed)) {
      return trimmed;
    }

    let candidate = trimmed;
    let suffix = "";
    if (/^file:/i.test(trimmed)) {
      if (/^file:\/\/\/\//i.test(trimmed)) return trimmed;
      const match = trimmed.match(/^file:\/\/([^/]*)(\/.*)$/i);
      if (!match) return trimmed;
      const host = String(match[1] || "").trim().toLowerCase();
      if (host && host !== "localhost") return trimmed;
      let rawUriPath = match[2];
      const suffixMatch = rawUriPath.match(/[?#].*$/);
      if (suffixMatch) {
        suffix = suffixMatch[0];
        rawUriPath = rawUriPath.slice(0, suffixMatch.index);
      }
      try {
        candidate = decodeURIComponent(rawUriPath);
      } catch {
        candidate = rawUriPath;
      }
    }

    candidate = stripExtendedPrefix(candidate.trim());
    if (!candidate) return "";

    // Relative workspace UI paths inside preset/san html should resolve against origin
    if (!/^[A-Za-z]:[\\/]/.test(candidate) && !candidate.startsWith("/") && !candidate.startsWith("\\")) {
      return candidate;
    }

    const normalized = candidate.replace(/\\/g, "/");
    const clean = normalized.startsWith("/") ? normalized.slice(1) : normalized;
    if (!clean || clean.startsWith("/") || clean.split("/").some((seg) => seg === "..")) {
      return "";
    }
    return `http://achmedia.localhost/${encodeURIComponent(clean)}${suffix}`;
  }

  function rewriteCssFileUrls(cssValue) {
    const raw = String(cssValue ?? "");
    if (!/file:/i.test(raw)) return raw;
    return raw
      .replace(/url\(\s*"(file:\/\/[^"]+)"\s*\)/gi, (_, matched) => `url("${toMediaUrl(matched) || matched}")`)
      .replace(/url\(\s*'(file:\/\/[^']+)'\s*\)/gi, (_, matched) => `url('${toMediaUrl(matched) || matched}')`)
      .replace(/file:\/\/\/?[^)"'\s]+/gi, (matched) => toMediaUrl(matched) || matched);
  }

  // Transparently upgrade file:/// assignments inside stock & custom preset templates
  // so <img src="file:///..."> and style="--var: url(file:///...)" work under Tauri's HTTP origin.
  try {
    const imgDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    if (imgDesc && typeof imgDesc.set === "function") {
      Object.defineProperty(HTMLImageElement.prototype, "src", {
        configurable: true,
        enumerable: imgDesc.enumerable,
        get: imgDesc.get,
        set(value) {
          const text = String(value ?? "");
          const next = /^file:/i.test(text) ? toMediaUrl(text) || text : value;
          return imgDesc.set.call(this, next);
        },
      });
    }
    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function patchedSetAttribute(name, value) {
      if ((name === "src" || name === "poster") && typeof value === "string" && /^file:/i.test(value)) {
        value = toMediaUrl(value) || value;
      }
      return origSetAttr.call(this, name, value);
    };
    const origSetProp = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function patchedSetProperty(prop, value, priority) {
      if (typeof value === "string" && /file:/i.test(value)) {
        value = rewriteCssFileUrls(value);
      }
      return origSetProp.call(this, prop, value, priority);
    };
  } catch {}

  function getTauriInvoke() {
    if (typeof root.__TAURI_INTERNALS__?.invoke === "function") {
      return root.__TAURI_INTERNALS__.invoke.bind(root.__TAURI_INTERNALS__);
    }
    try {
      if (root.parent && root.parent !== root && typeof root.parent.__TAURI_INTERNALS__?.invoke === "function") {
        return root.parent.__TAURI_INTERNALS__.invoke.bind(root.parent.__TAURI_INTERNALS__);
      }
    } catch {}
    return null;
  }

  async function safeInvoke(cmd, args = {}, fallback = null) {
    const inv = getTauriInvoke();
    if (!inv) return fallback;
    try {
      return await inv(cmd, args);
    } catch {
      return fallback;
    }
  }

  let lastPayload = null;
  let previewPaused = false;
  let popupWorkArea = null;
  const listeners = new Map();

  function applyWindowBoundsOverrides(bounds) {
    if (!bounds || typeof bounds !== "object") return;
    const bx = Number(bounds.x);
    const by = Number(bounds.y);
    const bw = Number(bounds.width);
    const bh = Number(bounds.height);
    const defineMetric = (key, val) => {
      if (!Number.isFinite(val)) return;
      try {
        Object.defineProperty(root, key, { configurable: true, get: () => val });
      } catch {}
    };
    defineMetric("screenX", bx);
    defineMetric("screenLeft", bx);
    defineMetric("screenY", by);
    defineMetric("screenTop", by);
    defineMetric("outerWidth", bw);
    defineMetric("outerHeight", bh);
  }

  function emit(channel, payload) {
    lastPayload = payload;
    if (payload && typeof payload === "object") {
      if (payload.__workArea) popupWorkArea = payload.__workArea;
      if (payload.__windowBounds) applyWindowBoundsOverrides(payload.__windowBounds);
      const dur = Number(payload.durationMs);
      if (Number.isFinite(dur) && dur > 0) {
        try {
          const meta = root.document?.querySelector?.('meta[name="duration"]');
          if (meta) meta.content = String(Math.round(dur));
        } catch {}
      }
    }
    const set = listeners.get(channel);
    if (!set) return;
    for (const cb of [...set]) {
      try {
        cb(payload);
      } catch (err) {
        console.error(`[preset-bridge] listener ${channel} failed:`, err);
      }
    }
  }

  function onChannel(channel, cb) {
    if (typeof cb !== "function") return () => {};
    let set = listeners.get(channel);
    if (!set) {
      set = new Set();
      listeners.set(channel, set);
    }
    set.add(cb);
    if (lastPayload && (channel === "show-notification" || channel === "show-progress" || channel === "show-playtime")) {
      queueMicrotask(() => {
        try {
          cb(lastPayload);
        } catch {}
      });
    }
    return () => set.delete(cb);
  }

  const isPopupMode = () => {
    try {
      return root.parent === root;
    } catch {
      return true;
    }
  };

  function closePopupOrNotify() {
    if (isPopupMode()) {
      void safeInvoke("close_notification_popup", {});
    } else {
      try {
        root.parent.postMessage({ type: "achievements-preview:ended" }, "*");
      } catch {}
    }
  }

  const bridgeApi = {
    toMediaUrl,
    resolveIconUrl: (configPath, rel) =>
      safeInvoke(
        "resolve_icon_url",
        {
          configPath: configPath != null ? String(configPath) : null,
          rel: rel != null ? String(rel) : null,
        },
        "assets/icon.png",
      ),
    getDisplayWorkArea: () =>
      Promise.resolve(
        popupWorkArea || {
          x: 0,
          y: 0,
          width: root.screen?.availWidth || root.innerWidth || 1920,
          height: root.screen?.availHeight || root.innerHeight || 1080,
        },
      ),
    onNotification: (cb) => onChannel("show-notification", cb),
    onProgressUpdate: (cb) => onChannel("show-progress", cb),
    getLastNotification: () => lastPayload,
    notificationRenderReady: () => {
      if (!isPopupMode()) {
        try {
          root.parent.postMessage({ type: "achievements-preview:ready" }, "*");
        } catch {}
      }
    },
    notificationScreenshotReady: () => {},
    notificationRecordVisible: () => {},
    closeNotificationWindow: closePopupOrNotify,
    setPresetPreviewPaused: (paused) => {
      previewPaused = paused === true;
      void previewPaused;
    },
  };

  root.api = { ...(root.api || {}), ...bridgeApi };
  root.electronAPI = { ...(root.electronAPI || {}), ...bridgeApi };
  root.ipcRenderer = {
    on: (channel, cb) => onChannel(channel, cb),
    send: (channel) => {
      if (channel === "close-playtime-window" || channel === "close-notification-window") {
        closePopupOrNotify();
      }
    },
  };

  root.__achievementsDeliverPayload = (channel, payload) => {
    emit(channel || "show-notification", payload);
  };

  root.addEventListener("message", (event) => {
    const msg = event?.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "achievements-preview:payload") {
      emit(msg.channel || "show-notification", msg.payload);
    } else if (msg.type === "achievements-preview:pause") {
      root.__achievementsPreviewClock?.pause?.();
    } else if (msg.type === "achievements-preview:resume") {
      root.__achievementsPreviewClock?.resume?.();
    } else if (msg.type === "achievements-preview:update-san") {
      root.__achievementsSanApplyPreview?.(msg.payload);
    } else if (msg.type === "achievements-preview:update-native") {
      root.__achievementsDesignerApplyPreview?.(msg.options, msg.payload);
    }
  });

  // Deliver synchronously if parent staged an initial payload for this iframe.
  try {
    const pending = root.parent && root.parent !== root ? root.parent.__achievementsPendingPreviewPayload : null;
    if (pending && pending.payload) {
      lastPayload = pending.payload;
    }
  } catch {}

  // When running as a standalone Tauri popup WebviewWindow, read initial payload or pull from backend.
  if (isPopupMode()) {
    const initial = root.__achievementsPopupInitialData;
    if (initial && initial.payload) {
      root.addEventListener("DOMContentLoaded", () => {
        emit(initial.channel || "show-notification", initial.payload);
      });
    } else if (typeof root.__TAURI_INTERNALS__?.invoke === "function") {
      root.addEventListener("DOMContentLoaded", () => {
        void safeInvoke("get_notification_popup_payload", {}, null).then((res) => {
          if (!res || !res.payload) return;
          emit(res.channel || "show-notification", res.payload);
        });
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
