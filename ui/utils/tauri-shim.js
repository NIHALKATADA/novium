(function initTauriShim(root) {
  "use strict";

  const UI_STATE_STORAGE_KEY = "__ach_tauri_ui_state";
  const DISABLE_PLAYTIME_STORAGE_KEY = "__ach_tauri_disable_playtime";
  const loggedUnported = new Set();

  function logUnportedOnce(name) {
    const key = String(name || "unknown");
    if (loggedUnported.has(key)) return;
    loggedUnported.add(key);
    try {
      console.debug("tauri-shim:unported", key);
    } catch {}
  }

  function cloneFallback(value) {
    if (Array.isArray(value)) return [...value];
    if (value && typeof value === "object") return { ...value };
    return value;
  }

  function unportedAsync(name, fallback = { success: false, code: "not-migrated" }) {
    return () => {
      logUnportedOnce(name);
      return Promise.resolve(cloneFallback(fallback));
    };
  }

  function unportedSync(name, fallback = undefined) {
    return () => {
      logUnportedOnce(name);
      return cloneFallback(fallback);
    };
  }

  function getTauriInvoke() {
    if (typeof root?.__TAURI__?.core?.invoke === "function") {
      return root.__TAURI__.core.invoke;
    }
    if (typeof root?.__TAURI_INTERNALS__?.invoke === "function") {
      return root.__TAURI_INTERNALS__.invoke;
    }
    return null;
  }

  function getTauriListen() {
    if (typeof root?.__TAURI__?.event?.listen === "function") {
      return root.__TAURI__.event.listen;
    }
    return null;
  }

  function getTauriEmit() {
    if (typeof root?.__TAURI__?.event?.emit === "function") {
      return root.__TAURI__.event.emit;
    }
    return null;
  }

  function tauriInvoke(cmd, args = {}) {
    const invokeFn = getTauriInvoke();
    if (typeof invokeFn !== "function") {
      return Promise.reject(new Error(`Tauri invoke unavailable for ${cmd}`));
    }
    return invokeFn(cmd, args);
  }

  async function safeInvoke(cmd, args = {}, fallback = null) {
    try {
      return await tauriInvoke(cmd, args);
    } catch (err) {
      try {
        console.debug("tauri-shim:invoke-failed", cmd, err?.message || err);
      } catch {}
      return cloneFallback(fallback);
    }
  }

  function subscribeEvent(channel, callback) {
    if (typeof callback !== "function") return () => {};
    const listenFn = getTauriListen();
    if (typeof listenFn !== "function") {
      logUnportedOnce(`event:${channel}`);
      return () => {};
    }
    let cancelled = false;
    let unlisten = null;
    Promise.resolve()
      .then(() =>
        listenFn(channel, (event) => {
          if (!cancelled) {
            callback(event && typeof event === "object" && "payload" in event ? event.payload : event);
          }
        }),
      )
      .then((fn) => {
        if (cancelled) {
          if (typeof fn === "function") fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (typeof unlisten === "function") {
        try {
          unlisten();
        } catch {}
        unlisten = null;
      }
    };
  }

  function unportedEvent(channel) {
    return (callback) => {
      if (typeof callback !== "function") return () => {};
      return subscribeEvent(channel, callback);
    };
  }

  function stripExtendedDiskPrefix(raw) {
    for (const prefix of ["\\\\?\\", "//?/"]) {
      if (raw.startsWith(prefix)) {
        const rest = raw.slice(prefix.length);
        if (/^[A-Za-z]:[\\/]/.test(rest)) return rest;
      }
    }
    return raw;
  }

  function toMediaUrl(rawPath) {
    const trimmed = String(rawPath ?? "").trim();
    if (!trimmed) return "";

    if (/^(https?:|data:|blob:|achmedia:)/i.test(trimmed)) {
      return trimmed;
    }

    let candidate = trimmed;
    let suffix = "";

    if (/^file:/i.test(trimmed)) {
      if (/^file:\/\/\/\//i.test(trimmed)) {
        return "";
      }
      const match = trimmed.match(/^file:\/\/([^/]*)(\/.*)$/i);
      if (!match) return "";
      const host = String(match[1] || "").trim().toLowerCase();
      if (host && host !== "localhost") {
        return "";
      }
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

    if (/[\x00\r\n\t]/.test(candidate)) {
      return "";
    }

    candidate = stripExtendedDiskPrefix(candidate.trim());
    if (!candidate) return "";

    if (/^(\/\/|\\\\|\/\\|\\\/)/.test(candidate)) {
      return "";
    }

    const normalized = candidate.replace(/\\/g, "/");
    const clean = normalized.startsWith("/") ? normalized.slice(1) : normalized;
    if (!clean || clean.startsWith("/")) {
      return "";
    }

    if (clean.split("/").some((seg) => seg === "..")) {
      return "";
    }

    return `http://achmedia.localhost/${encodeURIComponent(clean)}${suffix}`;
  }

  function readStorageJsonObject(key) {
    try {
      const raw = root.localStorage?.getItem(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeStorageJsonObject(key, value) {
    try {
      root.localStorage?.setItem(key, JSON.stringify(value || {}));
    } catch {}
  }

  function readStorageBool(key) {
    try {
      return root.localStorage?.getItem(key) === "true";
    } catch {
      return false;
    }
  }

  function writeStorageBool(key, value) {
    try {
      root.localStorage?.setItem(key, value ? "true" : "false");
    } catch {}
  }

  let cachedUiState = readStorageJsonObject(UI_STATE_STORAGE_KEY);
  let pendingUiStatePatch = {};
  let cachedDisablePlaytime = readStorageBool(DISABLE_PLAYTIME_STORAGE_KEY);
  let disablePlaytimeOverridden = false;
  let cachedPreferences = null;
  let bootResolved = false;
  let bootPromise = null;

  function ensureBootInit() {
    if (bootPromise) return bootPromise;
    if (typeof getTauriInvoke() !== "function") {
      return Promise.resolve(null);
    }
    bootPromise = tauriInvoke("boot_init", {})
      .then((data) => {
        bootResolved = true;
        if (data && typeof data === "object") {
          const serverUiState =
            data.dashboardUiState &&
            typeof data.dashboardUiState === "object" &&
            !Array.isArray(data.dashboardUiState)
              ? data.dashboardUiState
              : {};
          cachedUiState = { ...serverUiState, ...pendingUiStatePatch };
          writeStorageJsonObject(UI_STATE_STORAGE_KEY, cachedUiState);

          if (!disablePlaytimeOverridden && typeof data.disablePlaytime === "boolean") {
            cachedDisablePlaytime = data.disablePlaytime;
            writeStorageBool(DISABLE_PLAYTIME_STORAGE_KEY, cachedDisablePlaytime);
          }
          if (data.preferences && typeof data.preferences === "object") {
            cachedPreferences = { ...data.preferences };
          }
          try {
            root.dispatchEvent(
              new CustomEvent("tauri-shim:boot-init", {
                detail: {
                  preferences: cachedPreferences,
                  dashboardUiState: cachedUiState,
                  disablePlaytime: cachedDisablePlaytime,
                },
              }),
            );
          } catch {}
        }
        return data;
      })
      .catch((err) => {
        try {
          console.debug("tauri-shim:boot_init-failed", err?.message || err);
        } catch {}
        return null;
      });
    return bootPromise;
  }

  function normalizeBlacklistPayload(raw) {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return {
        appids: Array.isArray(raw.appids) ? raw.appids : [],
        configKeys: Array.isArray(raw.configKeys) ? raw.configKeys : [],
        entries: Array.isArray(raw.entries) ? raw.entries : [],
      };
    }
    const list = Array.isArray(raw) ? raw : [];
    const appids = [];
    const configKeys = [];
    const entries = [];
    const seenAppids = new Set();
    const seenConfigKeys = new Set();

    for (const item of list) {
      if (item == null) continue;
      if (typeof item === "string" || typeof item === "number") {
        const token = String(item).trim();
        if (!token) continue;
        const colonIdx = token.indexOf(":");
        if (colonIdx > 0) {
          const plat = token.slice(0, colonIdx).trim().toLowerCase();
          const appid = token.slice(colonIdx + 1).trim();
          if (!appid) continue;
          const cfgKey = `${appid}::${plat}`;
          if (!seenConfigKeys.has(cfgKey)) {
            seenConfigKeys.add(cfgKey);
            configKeys.push(cfgKey);
          }
          entries.push({ appid, platform: plat, scope: "platform", legacy: false, key: cfgKey });
        } else {
          if (!seenAppids.has(token)) {
            seenAppids.add(token);
            appids.push(token);
          }
          entries.push({ appid: token, platform: null, scope: "global", legacy: true, key: token });
        }
        continue;
      }
      if (typeof item !== "object") continue;
      const appid = String(item.appid ?? item.appId ?? item.steamAppId ?? "").trim();
      const rawPlatform = String(item.platform ?? "").trim().toLowerCase();
      const name = String(item.name ?? item.displayName ?? "").trim();
      if (!appid) {
        if (name) {
          entries.push({
            appid: "",
            platform: rawPlatform || null,
            scope: rawPlatform ? "platform" : "global",
            legacy: !rawPlatform,
            key: String(item.id || `name:${name.toLowerCase()}`),
            name,
          });
        }
        continue;
      }
      if (rawPlatform) {
        const cfgKey = `${appid}::${rawPlatform}`;
        if (!seenConfigKeys.has(cfgKey)) {
          seenConfigKeys.add(cfgKey);
          configKeys.push(cfgKey);
        }
        entries.push({
          appid,
          platform: rawPlatform,
          scope: "platform",
          legacy: false,
          key: cfgKey,
          ...(name ? { name } : {}),
        });
      } else {
        if (!seenAppids.has(appid)) {
          seenAppids.add(appid);
          appids.push(appid);
        }
        entries.push({
          appid,
          platform: null,
          scope: "global",
          legacy: true,
          key: appid,
          ...(name ? { name } : {}),
        });
      }
    }

    return { appids, configKeys, entries };
  }

  function normalizeFoldersPayload(raw) {
    if (Array.isArray(raw)) {
      return { ok: true, folders: raw };
    }
    if (raw && typeof raw === "object") {
      return {
        ok: raw.ok !== false,
        ...raw,
        folders: Array.isArray(raw.folders) ? raw.folders : [],
      };
    }
    return { ok: true, folders: [] };
  }

  // Kick off bootstrap immediately on script load.
  void ensureBootInit();

  const customApi = {
    minimizeWindow: () => {
      void safeInvoke("minimize_window");
    },
    maximizeWindow: () => {
      void safeInvoke("maximize_window");
    },
    closeWindow: () => {
      void safeInvoke("close_window");
    },
  };

  let lastNotificationPayload = null;
  let presetPreviewPaused = false;
  const ipcListeners = new Map();

  let activeAudio = null;
  async function playNotificationAudio(soundName) {
    try {
      let chosen = String(soundName || "").trim();
      if (!chosen || chosen.toLowerCase() === "mute" || chosen.toLowerCase() === "none") return;
      if (chosen.toLowerCase() === "random") {
        const list = await api.getSounds();
        const pool = Array.isArray(list) ? list.filter((s) => s && String(s).toLowerCase() !== "mute") : [];
        if (!pool.length) return;
        chosen = String(pool[Math.floor(Math.random() * pool.length)]);
      }
      const fullPath = await api.getSoundFullPath(chosen);
      const url = fullPath ? toMediaUrl(fullPath) : `./sounds/${encodeURIComponent(chosen)}`;
      if (!url) return;
      try {
        activeAudio?.pause?.();
      } catch {}
      const audio = new Audio(url);
      const rawVol = Number(cachedPreferences?.soundVolume);
      const vol = Number.isFinite(rawVol) ? Math.min(1, Math.max(0, rawVol / 100)) : 1;
      audio.volume = vol;
      activeAudio = audio;
      await audio.play().catch(() => {});
    } catch {}
  }

  let livePreviewHost = null;
  let livePreviewIframe = null;
  let livePreviewReplayTimer = null;
  let livePreviewLastBundle = null;
  let livePreviewLastRequest = null;
  let livePreviewIdentity = "";
  let livePreviewStartedAt = 0;

  function withMediaWidth(rawUrl, maxWidth) {
    const safeUrl = String(rawUrl || "").trim();
    const w = Math.floor(Number(maxWidth) || 0);
    if (!safeUrl || !w || w <= 0 || w > 1280) return safeUrl;
    if (!/^(?:achmedia:|https?:\/\/achmedia\.localhost\/)/i.test(safeUrl)) {
      return safeUrl;
    }
    try {
      const parsed = new URL(safeUrl);
      parsed.searchParams.set("w", String(w));
      return parsed.href;
    } catch {
      return safeUrl;
    }
  }

  function destroyLivePreviewDom() {
    if (livePreviewReplayTimer) {
      clearTimeout(livePreviewReplayTimer);
      livePreviewReplayTimer = null;
    }
    try {
      if (livePreviewIframe) {
        livePreviewIframe.srcdoc = "";
        livePreviewIframe.src = "about:blank";
      }
      livePreviewHost?.remove?.();
    } catch {}
    livePreviewHost = null;
    livePreviewIframe = null;
    livePreviewLastBundle = null;
  }

  function applyLivePreviewScale() {
    if (!livePreviewHost || !livePreviewIframe || !livePreviewLastBundle) return;
    const viewport = document.querySelector("#notificationCustomisationSection .exact-preset-preview-viewport");
    if (!viewport) return;
    const rawW = Math.max(120, Number(livePreviewLastBundle.width) || 440);
    const rawH = Math.max(40, Number(livePreviewLastBundle.height) || 140);
    const availW = Math.max(240, (viewport.clientWidth || 560) - 32);
    const availH = Math.max(120, (viewport.clientHeight || 220) - 20);
    const scale = Math.min(1, availW / rawW, availH / rawH);
    const scaledW = Math.max(1, Math.round(rawW * scale));
    const scaledH = Math.max(1, Math.round(rawH * scale));
    livePreviewHost.style.width = `${scaledW}px`;
    livePreviewHost.style.height = `${scaledH}px`;
    livePreviewIframe.style.width = `${rawW}px`;
    livePreviewIframe.style.height = `${rawH}px`;
    livePreviewIframe.style.transform = `scale(${scale})`;
  }

  function mountLivePreviewIframe(bundle, identity) {
    destroyLivePreviewDom();
    const viewport = document.querySelector("#notificationCustomisationSection .exact-preset-preview-viewport");
    if (!viewport || !bundle?.html) return false;
    const host = document.createElement("div");
    host.className = "exact-preset-preview-frame-host";
    const iframe = document.createElement("iframe");
    iframe.className = "exact-preset-preview-iframe";
    iframe.title = "Notification preset live preview";
    iframe.style.colorScheme = "inherit";
    iframe.style.background = "transparent";
    iframe.setAttribute("allowtransparency", "true");
    host.appendChild(iframe);
    viewport.appendChild(host);
    livePreviewHost = host;
    livePreviewIframe = iframe;
    livePreviewLastBundle = bundle;
    livePreviewIdentity = String(identity || "");
    livePreviewStartedAt = Date.now();
    presetPreviewPaused = false;
    applyLivePreviewScale();

    iframe.addEventListener(
      "load",
      () => {
        if (livePreviewIframe !== iframe) return;
        try {
          if (typeof iframe.contentWindow?.__achievementsDeliverPayload === "function") {
            iframe.contentWindow.__achievementsDeliverPayload("show-notification", bundle.payload);
          } else {
            iframe.contentWindow?.postMessage(
              {
                type: "achievements-preview:payload",
                channel: "show-notification",
                payload: bundle.payload,
              },
              "*",
            );
          }
        } catch {}
      },
      { once: true },
    );
    iframe.srcdoc = bundle.html;
    return true;
  }

  root.addEventListener("message", (event) => {
    if (!livePreviewIframe || event.source !== livePreviewIframe.contentWindow) return;
    if (event?.data?.type === "achievements-preview:ended" && !presetPreviewPaused && livePreviewLastRequest) {
      if (livePreviewReplayTimer) clearTimeout(livePreviewReplayTimer);
      livePreviewReplayTimer = setTimeout(() => {
        if (!presetPreviewPaused && livePreviewIframe && livePreviewLastBundle) {
          mountLivePreviewIframe(livePreviewLastBundle, livePreviewIdentity);
        }
      }, 350);
    }
  });

  const apiTarget = {
    toMediaUrl,
    withMediaWidth,

    // Sync bootstrap & cached state
    isBootInitPending: () => !bootResolved && typeof getTauriInvoke() === "function",
    getDashboardUiState: () => ({ ...(cachedUiState || {}) }),
    saveDashboardUiState: (patch) => {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        return false;
      }
      cachedUiState = { ...(cachedUiState || {}), ...patch };
      pendingUiStatePatch = { ...pendingUiStatePatch, ...patch };
      writeStorageJsonObject(UI_STATE_STORAGE_KEY, cachedUiState);
      void safeInvoke("save_dashboard_ui_state", { patch });
      return true;
    },
    getDisablePlaytimeSync: () => Boolean(cachedDisablePlaytime),
    setDisablePlaytime: (value) => {
      disablePlaytimeOverridden = true;
      cachedDisablePlaytime = Boolean(value);
      writeStorageBool(DISABLE_PLAYTIME_STORAGE_KEY, cachedDisablePlaytime);
    },

    // Preferences & app metadata (M1)
    loadPreferences: async () => {
      if (!bootResolved) {
        const bootData = await ensureBootInit();
        if (bootData?.preferences && typeof bootData.preferences === "object") {
          return { ...bootData.preferences };
        }
      }
      const prefs = await safeInvoke("load_preferences", {}, cachedPreferences || {});
      if (prefs && typeof prefs === "object") {
        cachedPreferences = { ...prefs };
        if (!disablePlaytimeOverridden && typeof prefs.disablePlaytime === "boolean") {
          cachedDisablePlaytime = prefs.disablePlaytime;
          writeStorageBool(DISABLE_PLAYTIME_STORAGE_KEY, cachedDisablePlaytime);
        }
      }
      return prefs;
    },
    savePreferences: async (prefs) => {
      const patch = prefs && typeof prefs === "object" ? prefs : {};
      if (Object.prototype.hasOwnProperty.call(patch, "disablePlaytime")) {
        disablePlaytimeOverridden = true;
        cachedDisablePlaytime = Boolean(patch.disablePlaytime);
        writeStorageBool(DISABLE_PLAYTIME_STORAGE_KEY, cachedDisablePlaytime);
      }
      const updated = await safeInvoke("preferences_update", { patch }, {
        ...(cachedPreferences || {}),
        ...patch,
      });
      if (updated && typeof updated === "object") {
        cachedPreferences = { ...updated };
      }
      return updated;
    },
    updatePreferences: (prefs) => api.savePreferences(prefs),
    getUiTranslation: (lang = null) =>
      safeInvoke("get_ui_translation", { lang: lang || null }, {}),
    getAppVersion: () => safeInvoke("app_get_version", {}, "1.0"),
    trayAction: (action) => {
      void safeInvoke("tray_action", { action: String(action || "") });
    },

    // Themes (M1)
    listAppThemes: () => safeInvoke("themes_list", {}, { folder: "", themes: [] }),
    reloadAppThemes: () => safeInvoke("themes_reload", {}, { folder: "", themes: [] }),
    saveCustomTheme: (draft) =>
      safeInvoke("themes_save_custom", { draft: draft ?? {} }, { ok: false, error: "Could not save theme." }),

    // Configs & blacklist (M1)
    loadConfigs: () => safeInvoke("load_configs", {}, []),
    getConfigByName: async (name) => {
      try {
        return await tauriInvoke("get_config_by_name", { name: String(name || "") });
      } catch (err) {
        return { __failed: true, __error: String(err?.message || err), name };
      }
    },
    getBlacklist: async () => {
      const res = await safeInvoke("blacklist_list", {}, []);
      return normalizeBlacklistPayload(res);
    },
    checkExecutableExists: (exePath) =>
      safeInvoke("check_executable_exists", { exePath: String(exePath || "") }, false),
    selectActiveConfig: (configData) =>
      safeInvoke("config_select_active", { payload: configData ?? {} }, { success: false }),
    clearActiveConfig: async () => {
      await safeInvoke("config_clear_active", {}, null);
      return { success: true };
    },
    getActiveConfigSelection: async () => {
      const res = await safeInvoke("config_get_active_selection", {}, null);
      if (typeof res === "string" && res.trim()) {
        return { configName: res, mode: "active", selectionSource: "" };
      }
      if (res && typeof res === "object") {
        return {
          configName: res.configName ?? null,
          mode: res.mode ?? (res.configName ? "active" : null),
          selectionSource: res.selectionSource || "",
        };
      }
      return { configName: null, mode: null, selectionSource: "" };
    },

    // Achievements (M1)
    loadAchievementData: async (configName, options = {}) => {
      try {
        return await tauriInvoke("load_achievement_data", {
          configName: String(configName || ""),
          options: options ?? null,
        });
      } catch (err) {
        return { achievements: null, error: String(err?.message || err) };
      }
    },
    loadSavedAchievements: async (configName, options = {}) => {
      try {
        return await tauriInvoke("load_saved_achievements", {
          configName: String(configName || ""),
          options: options ?? null,
        });
      } catch (err) {
        return { achievements: {}, error: String(err?.message || err) };
      }
    },

    // Dashboard summary, artwork, and open state (M1)
    loadDashboardSummary: () =>
      safeInvoke("dashboard_summary_bootstrap", {}, { ok: true, entries: {} }),
    bootstrapDashboardSummary: (entries = {}) =>
      safeInvoke(
        "dashboard_summary_bootstrap",
        { entries: entries && typeof entries === "object" ? entries : {} },
        { ok: true, entries: {} },
      ),
    validateDashboardSummary: (names = []) =>
      safeInvoke(
        "dashboard_summary_validate",
        { names: Array.isArray(names) ? names : [] },
        { ok: true, entries: {} },
      ),
    getDashboardArtwork: (configName) =>
      safeInvoke(
        "dashboard_artwork",
        { configName: String(configName || "") },
        { hero: null, header: null, cover: null, logo: null },
      ),
    getDashboardGameDetails: async (configName) => {
      const safeName = String(configName || "").trim();
      if (!safeName) return null;
      const config = await api.getConfigByName(safeName);
      if (!config || config.__failed) return null;
      const [achData, savedData, artwork, totals, lastPlayed] = await Promise.all([
        api.loadAchievementData(safeName, { includeRarity: true }),
        api.loadSavedAchievements(safeName, {}),
        api.getDashboardArtwork(safeName),
        api.getPlaytimeTotalsSnapshot(),
        api.getLastPlayedSnapshot(),
      ]);
      const safeSanitized = safeName
        .replace(/[\/\\:*?"<>|]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/, "");
      const rawTotal =
        totals && typeof totals === "object"
          ? totals[safeName] ?? (safeSanitized ? totals[safeSanitized] : undefined)
          : 0;
      const totalMs =
        typeof rawTotal === "number"
          ? rawTotal
          : Number(rawTotal?.totalMs ?? rawTotal?.total ?? 0) || 0;
      const rawLastPlayed =
        lastPlayed && typeof lastPlayed === "object"
          ? lastPlayed[safeName] ?? (safeSanitized ? lastPlayed[safeSanitized] : 0)
          : 0;
      const updatedAt = Number(rawLastPlayed || 0) || null;
      return {
        config,
        schema: Array.isArray(achData?.achievements) ? achData.achievements : [],
        schemaRoot: achData?.config_path || config.config_path || "",
        snapshot: savedData?.achievements || {},
        playtime: { totalMs, updatedAt },
        artwork,
        metadata: {},
      };
    },
    checkLocalGameImageMeta: (appid, platform, configName = "") =>
      safeInvoke(
        "check_local_game_image_meta",
        {
          appid: appid != null ? String(appid) : null,
          platform: platform != null ? String(platform) : null,
          configName: configName ? String(configName) : null,
        },
        { exists: false, path: null, url: "", mtimeMs: 0 },
      ),
    checkLocalGameImage: async (appid, platform, configName = "") => {
      const meta = await api.checkLocalGameImageMeta(appid, platform, configName);
      return meta?.exists && meta?.path ? meta.path : null;
    },
    checkLocalGameHeaderMeta: (appid, platform, configName = "") =>
      safeInvoke(
        "check_local_game_header_meta",
        {
          appid: appid != null ? String(appid) : null,
          platform: platform != null ? String(platform) : null,
          configName: configName ? String(configName) : null,
        },
        { exists: false, path: null, url: "", mtimeMs: 0 },
      ),
    checkLocalGameHeader: async (appid, platform, configName = "") => {
      const meta = await api.checkLocalGameHeaderMeta(appid, platform, configName);
      return meta?.exists && meta?.path ? meta.path : null;
    },
    setDashboardOpen: (state) =>
      safeInvoke("dashboard_set_open", { open: Boolean(state) }, Boolean(state)),
    isDashboardOpen: () => safeInvoke("dashboard_is_open", {}, false),

    // Media, sounds, presets, collections, playtime (M1)
    resolveIconUrl: (configPath, rel) =>
      safeInvoke(
        "resolve_icon_url",
        {
          configPath: configPath != null ? String(configPath) : null,
          rel: rel != null ? String(rel) : null,
        },
        "",
      ),
    getSounds: () => safeInvoke("get_sound_files", {}, []),
    getSoundFullPath: (fileName) =>
      safeInvoke("get_sound_path", { fileName: String(fileName || "") }, ""),
    loadPresets: () =>
      safeInvoke(
        "load_presets",
        {},
        {
          defaultPresets: [],
          userPresets: [],
          scalable: [],
          nonScalable: [],
          isStructured: true,
        },
      ),
    loadSanPresets: () => safeInvoke("load_san_presets", {}, { folder: "", presets: [] }),
    listCollections: async () => {
      const res = await safeInvoke("collections_list", {}, { collections: [] });
      if (Array.isArray(res)) {
        return { success: true, collections: res };
      }
      if (res && typeof res === "object") {
        return {
          success: res.success !== false,
          ...res,
          collections: Array.isArray(res.collections) ? res.collections : [],
        };
      }
      return { success: true, collections: [] };
    },
    getPlaytimeTotalsSnapshot: () => safeInvoke("playtime_get_totals", {}, {}),
    getLastPlayedSnapshot: () => safeInvoke("playtime_last_played", {}, {}),

    // Boot / display helpers needed cleanly at startup
    getBootStatus: async () => {
      await ensureBootInit();
      return {
        uiReady: true,
        bootDone: true,
        bootManualSeedComplete: true,
        profileRestore: null,
      };
    },
    getBootOnboardingState: () =>
      safeInvoke("boot_onboarding_state", {}, { ok: false, required: false, completed: true }),
    bootRevealMainWindow: () => safeInvoke("boot_reveal_main_window", {}, true),
    getDisplayWorkArea: () =>
      safeInvoke(
        "get_display_workarea",
        {},
        {
          x: 0,
          y: 0,
          width: root.innerWidth || 1200,
          height: root.innerHeight || 760,
        },
      ),
    getWindowPosition: () => safeInvoke("get_window_position", {}, { x: 0, y: 0 }),

    // Generic channel invoke bridge
    invoke: (channel, ...args) => ipcRendererInvoke(channel, ...args),
    on: (channel, callback) => subscribeEvent(channel, callback),
    once: (channel, callback) => {
      if (typeof callback !== "function") return () => {};
      let off = () => {};
      off = subscribeEvent(channel, (data) => {
        off();
        callback(data);
      });
      return off;
    },

    // Library, config, schema, blacklist, pins, manual state (M5/M2 parity)
    saveConfig: (config) =>
      safeInvoke("save_config", { config: config ?? {} }, { success: false, message: "Save failed." }),
    setConfigAchievementLanguage: (payload) =>
      safeInvoke("config_set_achievement_language", { payload: payload ?? {} }, { success: false }),
    regenerateSchema: (payload) =>
      safeInvoke("schema_regenerate", { payload: payload ?? {} }, { success: false, message: "Schema refresh failed." }),
    getActiveGenerationProgress: () =>
      safeInvoke("generation_progress_get_active", {}, null),
    createCollection: (payload) =>
      safeInvoke("collections_create", { payload: payload ?? {} }, { success: false }),
    pickCollectionImage: (title) =>
      safeInvoke("collections_pick_image", { title: title != null ? String(title) : null }, { success: false, canceled: true }),
    updateCollection: (payload) =>
      safeInvoke("collections_update", { payload: payload ?? {} }, { success: false }),
    deleteCollection: (payload) =>
      safeInvoke("collections_delete", { payload: payload ?? {} }, { success: false }),
    chooseCollectionImage: (id, title = null) =>
      safeInvoke("collections_choose_image", { id: id ?? "", title: title != null ? String(title) : null }, { success: false, canceled: true }),
    removeCollectionImage: (payload) =>
      safeInvoke("collections_remove_image", { payload: payload ?? {} }, { success: false }),
    addGamesToCollection: (payload) =>
      safeInvoke("collections_add_games", { payload: payload ?? {} }, { success: false }),
    removeGamesFromCollection: (payload) =>
      safeInvoke("collections_remove_games", { payload: payload ?? {} }, { success: false }),
    saveDashboardSummaryEntries: (entries) =>
      safeInvoke("dashboard_summary_upsert_many", { entries: entries ?? {} }, { ok: false }),
    invalidateDashboardSummaryPlatform: (platform) =>
      safeInvoke("dashboard_summary_invalidate_platform", { platform: String(platform || "") }, { ok: true }),
    selectFolder: () => safeInvoke("select_folder", {}, null),
    selectScreenshotFolder: () => safeInvoke("select_screenshot_folder", {}, null),
    getDefaultScreenshotFolder: () => safeInvoke("get_default_screenshot_folder", {}, ""),
    selectRecordFolder: () => safeInvoke("select_record_folder", {}, null),
    getDefaultRecordFolder: () => safeInvoke("get_default_record_folder", {}, ""),
    deleteConfig: (configName, options = {}) => {
      const payload =
        configName && typeof configName === "object"
          ? configName
          : { configName: String(configName || ""), ...(options || {}) };
      return safeInvoke("delete_config", { payload }, { success: false, error: "Delete failed." });
    },
    blacklistConfig: (payload) =>
      safeInvoke("config_blacklist", { payload: payload ?? {} }, { success: false }),
    addManualBlacklistedAppIds: (payload) =>
      safeInvoke("blacklist_add_manual", { payload: payload ?? {} }, { success: false }),
    resetBlacklist: () =>
      safeInvoke("blacklist_reset", {}, { success: false }),
    isAppIdBlacklisted: (appid, platform = null) =>
      safeInvoke("blacklist_check", { appid: String(appid || ""), platform: platform != null ? String(platform) : null }, false),
    getConfigByAppId: (appid, platform = null) =>
      safeInvoke("config_get_by_appid", { appid: String(appid || ""), platform: platform != null ? String(platform) : null }, null),
    setAchievementManualState: (payload) =>
      safeInvoke("achievement_manual_state", { payload: payload ?? {} }, { success: false, supported: false, restorable: false }),
    setAchievementPins: (payload) =>
      safeInvoke("achievement_pins_set", { payload: payload ?? {} }, { success: false }),
    refreshSelectedConfigRarity: (payload) => {
      const norm = typeof payload === "string" ? { configName: payload } : payload ?? {};
      return safeInvoke("rarity_refresh_selected_config", { payload: norm }, { success: false });
    },
    findSelectedConfigPlatinum: (configName) =>
      safeInvoke("platinum_find_selected_config", { configName: String(configName || "") }, { success: false }),
    loadSanDesignerTemplates: () =>
      safeInvoke("list_san_designer_templates", {}, []),
    saveCustomPreset: (draft) =>
      safeInvoke("save_custom_preset", { draft: draft ?? {} }, { ok: false, error: "Save failed." }),
    getNotificationPresetLayout: async (request) => {
      const bundle = await safeInvoke("prepare_preset_bundle", { request: request ?? {} }, null);
      if (!bundle?.ok) return null;
      return { width: bundle.width, height: bundle.height, durationMs: bundle.durationMs };
    },
    loadNativePresetDraft: async (request = {}) => {
      const res = await safeInvoke(
        "load_native_preset_draft",
        {
          name: String(request?.name || ""),
          category: request?.category != null ? String(request.category) : null,
        },
        { ok: false, error: "Preset could not be loaded." },
      );
      if (!res?.ok) return res;
      const html = String(res.html || "");
      const css = String(res.authoredCss || "");
      const dimHelper = root.AchievementsNativeDimensions;
      return {
        ...res,
        dimensionProfile: dimHelper?.identify ? dimHelper.identify(html, css) : null,
        imageCapabilities: dimHelper?.imageCapabilities ? dimHelper.imageCapabilities(html, css) : null,
      };
    },
    loadNativePresetLogos: () =>
      safeInvoke("list_native_preset_logos", {}, []),
    loadSanPresetDraft: async (id) => {
      const res = await safeInvoke(
        "load_san_preset_draft",
        { id: String(id || "") },
        { ok: false, error: "SAN preset could not be loaded." },
      );
      if (!res?.ok) return res;
      const presetKey = String(res.presetKey || res.customisation?.preset || "default").toLowerCase();
      const sanCaps = root.AchievementsSanCapabilities;
      return {
        ...res,
        capabilities: sanCaps?.getPresetDefinition ? sanCaps.getPresetDefinition(presetKey) : null,
      };
    },
    saveSanCustomPreset: (draft) =>
      safeInvoke("save_san_custom_preset", { draft: draft ?? {} }, { ok: false, error: "Save failed." }),
    chooseSanPresetAsset: (assetField) =>
      safeInvoke("choose_san_preset_asset", { assetField: String(assetField || "") }, { ok: false, canceled: true }),
    renderPresetPreview: async (request = {}) => {
      const bundle = await safeInvoke("prepare_preset_bundle", { request: { ...request, preview: true } }, null);
      if (!bundle?.ok) return { ok: false, error: bundle?.error || "Preview failed." };
      return { ok: true, width: bundle.width, height: bundle.height, durationMs: bundle.durationMs };
    },
    startLivePresetPreview: async (request = {}) => {
      livePreviewLastRequest = request;
      const bundle = await safeInvoke(
        "prepare_preset_bundle",
        { request: { ...request, preview: true } },
        { ok: false, error: "Preview could not be rendered." },
      );
      if (!bundle?.ok) {
        return { ok: false, error: bundle?.error || "Preview could not be rendered." };
      }
      const mounted = mountLivePreviewIframe(bundle, request?.previewIdentity || "");
      if (!mounted) {
        return { ok: false, error: "Preview viewport is unavailable." };
      }
      return {
        ok: true,
        playing: true,
        width: bundle.width,
        height: bundle.height,
        durationMs: bundle.durationMs,
        headerPath: bundle.headerPath || "",
        gameIconPath: bundle.gameIconPath || "",
        visible: true,
        elapsedMs: 0,
      };
    },
    updateLivePresetPreview: async (request = {}) => api.startLivePresetPreview(request),
    resumeLivePresetPreview: async () => {
      presetPreviewPaused = false;
      try {
        livePreviewIframe?.contentWindow?.postMessage({ type: "achievements-preview:resume" }, "*");
      } catch {}
      return { ok: true, playing: true, visible: true };
    },
    refreshPresetPreviewRarity: (data) => {
      lastNotificationPayload = data;
    },
    setPresetPreviewPaused: (paused) => {
      presetPreviewPaused = paused === true;
    },
    updateLivePresetPreviewBounds: () => {
      applyLivePreviewScale();
    },
    replayLivePresetPreview: async () => {
      if (!livePreviewLastRequest) return { ok: false, error: "No active preview." };
      return api.startLivePresetPreview(livePreviewLastRequest);
    },
    snapshotLivePresetPreview: async () => {
      presetPreviewPaused = true;
      if (livePreviewReplayTimer) {
        clearTimeout(livePreviewReplayTimer);
        livePreviewReplayTimer = null;
      }
      try {
        livePreviewIframe?.contentWindow?.postMessage({ type: "achievements-preview:pause" }, "*");
      } catch {}
      return { ok: true, paused: true, elapsedMs: Date.now() - livePreviewStartedAt };
    },
    closeLivePresetPreview: async (request = {}) => {
      if (request?.previewIdentity && livePreviewIdentity && request.previewIdentity !== livePreviewIdentity) {
        return false;
      }
      destroyLivePreviewDom();
      livePreviewIdentity = "";
      livePreviewLastRequest = null;
      lastNotificationPayload = null;
      return true;
    },
    showNotification: (achievement = {}) => {
      void playNotificationAudio(achievement?.sound);
      void safeInvoke("show_notification_popup", { kind: "normal", request: achievement ?? {} }, { ok: false });
    },
    showTestNotification: (options = {}) => {
      void playNotificationAudio(options?.sound);
      void safeInvoke("show_notification_popup", { kind: "normal", request: options ?? {} }, { ok: false });
    },
    showTestRareNotification: (options = {}) => {
      void playNotificationAudio(options?.sound);
      void safeInvoke("show_notification_popup", { kind: "rare", request: options ?? {} }, { ok: false });
    },
    showTestEmulatorNotification: (options = {}) => {
      void playNotificationAudio(options?.sound);
      void safeInvoke("show_notification_popup", { kind: "emulator", request: options ?? {} }, { ok: false });
    },
    showTestPlatinumNotification: (options = {}) => {
      void playNotificationAudio(options?.sound);
      void safeInvoke("show_notification_popup", { kind: "platinum", request: options ?? {} }, { ok: false });
    },
    showTestProgressNotification: (options = {}) => {
      void safeInvoke("show_notification_popup", { kind: "progress", request: options ?? {} }, { ok: false });
    },
    showTestPlaytimeNotification: (options = {}) => {
      void playNotificationAudio(options?.sound);
      void safeInvoke("show_notification_popup", { kind: "playtime", request: options ?? {} }, { ok: false });
    },
    queueAchievementNotification: (payload = {}) => {
      void playNotificationAudio(payload?.sound);
      void safeInvoke("show_notification_popup", { kind: "normal", request: payload ?? {} }, { ok: false });
    },
    queueProgressNotification: (payload = {}) => {
      void safeInvoke("show_notification_popup", { kind: "progress", request: payload ?? {} }, { ok: false });
    },
    getLastNotification: () => lastNotificationPayload,
    notifyMain: (payload) => {
      const emitFn = getTauriEmit();
      if (typeof emitFn === "function") void emitFn("notify-from-child", payload ?? null);
    },
    disableProgress: (value) => {
      void api.savePreferences({ disableProgress: Boolean(value) });
    },
    updateConfig: (config) => {
      if (config && typeof config === "object") void api.saveConfig(config);
    },
    toggleOverlay: (selectedConfig) => {
      void safeInvoke("toggle_overlay", { selectedConfig: selectedConfig != null ? String(selectedConfig) : null }, null);
    },
    previewOverlayOpacity: (value) => {
      void safeInvoke("overlay_preview_opacity", { value }, null);
    },
    previewOverlayBackgroundTransparency: (value) => {
      void safeInvoke("overlay_preview_background_transparency", { value }, null);
    },
    syncAchievementTableViewState: (payload) => {
      void safeInvoke("ach_table_view_state", { payload: payload ?? {} }, null);
    },
    getAchievementTableViewState: () =>
      safeInvoke("ach_table_get_view_state", {}, null),
    openAchievementEnabler: () =>
      safeInvoke("achievement_enabler_open", {}, { success: false }),
    achievementEnablerCommand: async (action, payload) => {
      const res = await safeInvoke(
        "achievement_enabler_command",
        { action: String(action || ""), payload: payload ?? {} },
        { ok: false, error: "Achievement Enabler failed." },
      );
      if (!res?.ok) {
        throw new Error(res?.error || "Achievement Enabler operation failed.");
      }
      return res.value;
    },
    getOverlayControllerRuntimeState: () =>
      safeInvoke(
        "overlay_controller_get_state",
        {},
        {
          supportEnabled: false,
          toggleBinding: ["BACK", "START"],
          controlModeBinding: ["LB", "RB"],
          controlModeActive: false,
          controlModeUserIndex: null,
        },
      ),
    listNotificationDisplays: () => safeInvoke("list_notification_displays", {}, { preferredId: "", activeId: "", displays: [] }),
    listSteamOfficialAccounts: () =>
      safeInvoke("steam_official_list_accounts", {}, { steamRoot: "", loginUsersPath: "", accounts: [] }),
    getEpicOfficialStatus: () =>
      safeInvoke("epic_official_status", {}, { success: false, connected: false, configured: true }),
    connectEpicOfficial: () =>
      safeInvoke("epic_official_connect", {}, { success: false, error: "Epic connection failed." }),
    disconnectEpicOfficial: () =>
      safeInvoke("epic_official_disconnect", {}, { success: false, error: "Epic disconnect failed." }),
    importEpicOfficialLibrary: () =>
      safeInvoke(
        "epic_official_import_library",
        {},
        { success: false, error: "Epic library import failed.", message: "Epic library import failed." },
      ),
    pullEpicCloudSaves: (payload = {}) =>
      safeInvoke("epic_official_pull_cloud_saves", { payload: payload ?? {} }, { ok: false }),
    getSteamCloudStatus: () =>
      safeInvoke("steam_cloud_status", {}, { success: false, connected: false, steamId: "" }),
    connectSteamCloud: () =>
      safeInvoke("steam_cloud_connect", {}, { success: false, error: "Steam Cloud connection failed." }),
    disconnectSteamCloud: () =>
      safeInvoke("steam_cloud_disconnect", {}, { success: false }),
    pullSteamCloudSaves: (payload = {}) =>
      safeInvoke("steam_cloud_pull_saves", { payload: payload ?? {} }, { ok: false }),
    listSteamCloudGames: () =>
      safeInvoke("steam_cloud_list_remote_games", {}, { ok: false, games: [] }),
    pullSelectedSteamCloudSaves: (payload = {}) =>
      safeInvoke("steam_cloud_pull_selected_saves", { payload: payload ?? {} }, { ok: false }),
    getXboxPcStatus: () =>
      safeInvoke("xbox_pc_status", {}, { success: false, connected: false }),
    connectXboxPc: () =>
      safeInvoke("xbox_pc_connect", {}, { success: false, error: "Xbox connection failed." }),
    disconnectXboxPc: () =>
      safeInvoke("xbox_pc_disconnect", {}, { success: false }),
    importXboxPcLibrary: () =>
      safeInvoke("xbox_pc_import_library", {}, { success: false }),
    getRetroAchievementsStatus: () =>
      safeInvoke("retroachievements_status", {}, { success: false, connected: false }),
    connectRetroAchievements: (payload) =>
      safeInvoke("retroachievements_connect", { payload: payload ?? {} }, { success: false }),
    disconnectRetroAchievements: () =>
      safeInvoke("retroachievements_disconnect", {}, { success: false }),
    importRetroAchievementsLibrary: () =>
      safeInvoke("retroachievements_import_library", {}, { success: false }),
    closeNotificationWindow: () => {
      void safeInvoke("close_notification_popup", {}, null);
    },
    notificationRenderReady: () => {},
    notificationScreenshotReady: (details) => {
      void safeInvoke("notification_screenshot_ready", { payload: details ?? {} }, null);
    },
    notificationRecordVisible: (details) => {
      void safeInvoke("notification_record_visible", { payload: details ?? {} }, null);
    },
    getReplayStatus: () =>
      safeInvoke("record_replay_status", {}, { available: false, recording: false }),
    parseStatsBin: (filePath) =>
      safeInvoke("parse_stats_bin", { filePath: String(filePath || "") }, null),
    inspectGameSaveParser: (configName) =>
      safeInvoke("inspect_game_save_parser", { configName: String(configName || "") }, null),
    listSaveParserSpecs: () =>
      safeInvoke("list_save_parser_specs", {}, { specs: [] }),
    saveCustomParserSpec: (spec) =>
      safeInvoke("save_custom_parser_spec", { spec: spec ?? {} }, { ok: false }),
    selectFile: () => safeInvoke("select_file", {}, null),
    selectImageFile: () => safeInvoke("select_image_file", {}, null),
    readLocalImageDataUrl: (filePath) =>
      safeInvoke("read_local_image_data_url", { filePath: String(filePath || "") }, { success: false, error: "Image could not be read." }),
    getX360RecompArtworkUrls: unportedAsync("covers:x360recomp-art", []),
    setX360RecompProfile: (configName, profile) =>
      safeInvoke(
        "x360recomp_set_profile",
        { configName: String(configName || ""), profile: String(profile || "") },
        { success: false, error: "Profile switch failed." },
      ),
    renameAndSaveConfig: (oldName, newConfig) =>
      safeInvoke("rename_and_save_config", { oldName: String(oldName || ""), newConfig: newConfig ?? {} }, { success: false, message: "Rename failed." }),
    selectExecutable: (currentPath) =>
      safeInvoke("select_executable", { currentPath: currentPath != null ? String(currentPath) : null }, null),
    findGameExecutable: (payload) =>
      safeInvoke("find_game_executable", { payload: payload ?? {} }, null),
    findAllGameExecutables: () =>
      safeInvoke("find_all_game_executables", {}, { success: false }),
    cancelExecutableSearch: () =>
      safeInvoke("cancel_executable_search", {}, { success: true }),
    launchExecutable: (exeOrPayload, argsString = null, workingDirectory = null) =>
      safeInvoke(
        "launch_executable",
        {
          exeOrPayload: exeOrPayload ?? null,
          argsString: argsString != null ? String(argsString) : null,
          workingDirectory: workingDirectory != null ? String(workingDirectory) : null,
        },
        { success: false, error: "Launch failed." },
      ),
    requestPlatinumManual: (payload) =>
      safeInvoke("platinum_manual", { payload: payload ?? {} }, { flagged: false }),
    logCoverEvent: (level, label, details) =>
      safeInvoke(
        "log_ui_event",
        {
          level: typeof level === "string" ? level : "info",
          label: typeof label === "string" ? label : "covers",
          details: details ?? null,
        },
        { ok: false },
      ),
    logUiEvent: (level, label, details) =>
      safeInvoke(
        "log_ui_event",
        {
          level: typeof level === "string" ? level : "info",
          label: typeof label === "string" ? label : "ui",
          details: details ?? null,
        },
        { ok: false },
      ),
    logOverlayEvent: (level, label, details) =>
      safeInvoke(
        "log_ui_event",
        {
          level: typeof level === "string" ? level : "info",
          label: typeof label === "string" ? label : "overlay",
          details: details ?? null,
        },
        { ok: false },
      ),
    overlayVisibilityAck: (payload) => {
      const emitFn = getTauriEmit();
      if (typeof emitFn === "function") void emitFn("overlay:visibility-ack", payload ?? null);
    },
    overlayNavigationReady: () => {
      const emitFn = getTauriEmit();
      if (typeof emitFn === "function") void emitFn("overlay:navigation-ready", null);
    },
    overlayNavigationResult: (payload) => {
      const emitFn = getTauriEmit();
      if (typeof emitFn === "function") void emitFn("overlay:navigation-result", payload ?? null);
    },
    ensureGameHeader: (appid, platform = null, configName = null) =>
      safeInvoke(
        "ensure_game_header",
        {
          appid: appid != null ? String(appid) : null,
          platform: platform != null ? String(platform) : null,
          configName: configName != null ? String(configName) : null,
        },
        { success: false },
      ),
    redownloadGameHeader: (payload) =>
      safeInvoke("redownload_game_header", { payload: payload ?? {} }, { success: false }),
    redownloadXboxSavedPortraitCover: unportedAsync("redownloadXboxSavedPortraitCover", { success: false, code: "not-migrated" }),
    saveGameImage: (appid, platform, sourcePath, kind = "cover") =>
      safeInvoke(
        "save_game_image",
        {
          appid: String(appid || ""),
          platform: platform != null ? String(platform) : null,
          sourcePath: String(sourcePath || ""),
          kind: kind != null ? String(kind) : null,
        },
        { success: false },
      ),
    setCustomCoverPath: (payload) =>
      safeInvoke("config_set_custom_cover_path", { payload: payload ?? {} }, { success: false }),
    setCustomHeaderPath: (payload) =>
      safeInvoke("config_set_custom_header_path", { payload: payload ?? {} }, { success: false }),
    setZoom: (zoomFactor) => {
      void safeInvoke("set_window_zoom", { zoomFactor: Number(zoomFactor) || 1 }, null);
    },
    updateOverlayShortcut: (shortcut) => {
      void safeInvoke("update_overlay_shortcut", { shortcut: shortcut != null ? String(shortcut) : null }, null);
    },
    requestCurrentConfig: () =>
      safeInvoke("request_current_config", {}, null),
    setWindowPosition: (pos) => {
      void safeInvoke("set_window_position", { pos: pos ?? {} }, null);
    },
    setOverlayDragRegionHeight: (payload) => {
      void safeInvoke("overlay_drag_region", { payload: payload ?? {} }, null);
    },
    requestOverlayFocus: () => {
      void safeInvoke("overlay_request_focus", {}, null);
    },
    refreshUILanguage: (payload = {}) => {
      const uiLang = typeof payload === "string" ? payload : payload?.uiLanguage;
      if (uiLang) {
        root.currentLang = uiLang;
      }
    },
    setLanguage: (lang) => {
      root.currentLang = lang;
    },
    appNavigationReady: () => {},
    listAchievementMedia: (payload) =>
      safeInvoke("achievement_media_list", { payload: payload ?? {} }, { screenshot: [], record: [] }),
    getGameMediaGallery: (payload) =>
      safeInvoke("achievement_media_gallery", { payload: payload ?? {} }, { screenshot: [], record: [] }),
    getGameArtworkSources: (payload) =>
      safeInvoke("artwork_sources", { payload: payload ?? {} }, { sources: [] }),
    downloadGameArtwork: (payload) =>
      safeInvoke("artwork_download", { payload: payload ?? {} }, { success: false }),
    ensureGameArtwork: (payload) =>
      safeInvoke("artwork_ensure", { payload: payload ?? {} }, { success: false }),
    ensureDashboardArtwork: (configName) =>
      safeInvoke("dashboard_ensure_artwork", { configName: String(configName || "") }, null),
    refreshDashboardGameDetails: (configName) =>
      safeInvoke("dashboard_refresh_game_details", { configName: String(configName || "") }, null),
    openAchievementMedia: (payload) =>
      safeInvoke("open_achievement_media", { payload: payload ?? {} }, { success: false }),
    achievementMediaReady: () => {},
    appNavigationResult: () => {},
    exportProfileBackup: () =>
      safeInvoke("profile_backup_export", {}, { ok: false, error: "Export failed." }),
    chooseProfileBackupRestore: () =>
      safeInvoke("profile_backup_choose_restore", {}, { ok: false, canceled: true }),
    restoreProfileBackup: (token) =>
      safeInvoke("profile_backup_restore", { token: String(token || "") }, { ok: false }),
    getSaveBackupStatus: () =>
      safeInvoke("save_backup_status", {}, { ok: false, installed: false }),
    getSaveBackupSlots: (payload = {}) =>
      safeInvoke("save_backup_game_slots", { payload: payload ?? {} }, { ok: false, slots: [] }),
    renameSaveBackupSlot: (payload = {}) =>
      safeInvoke("save_backup_rename_slot", { payload: payload ?? {} }, { ok: false }),
    deleteSaveBackupSlot: (payload = {}) =>
      safeInvoke("save_backup_delete_slot", { payload: payload ?? {} }, { ok: false }),
    setSaveBackupCloudFilter: (payload = {}) =>
      safeInvoke("save_backup_set_cloud_filter", { payload: payload ?? {} }, { ok: false }),
    runSaveBackup: (payload = {}) =>
      safeInvoke("save_backup_run", { payload: payload ?? {} }, { ok: false }),
    restoreSaveBackup: (payload = {}) =>
      safeInvoke("save_backup_restore", { payload: payload ?? {} }, { ok: false }),
    syncSaveBackupsCloud: (payload = {}) =>
      safeInvoke("save_backup_cloud_sync", { payload: payload ?? {} }, { ok: false }),
    openSaveBackupFolder: () =>
      safeInvoke("save_backup_open_folder", {}, { ok: false }),
    exportSaveBundle: (payload = {}) =>
      safeInvoke("save_bundle_export", { payload: payload ?? {} }, { ok: false }),
    inspectSaveBundleImport: (payload = {}) =>
      safeInvoke("save_bundle_import_inspect", { payload: payload ?? {} }, { ok: false, canceled: true }),
    applySaveBundleImport: (payload = {}) =>
      safeInvoke("save_bundle_import_apply", { payload: payload ?? {} }, { ok: false }),
    installLudusavi: () =>
      safeInvoke("save_backup_install_ludusavi", {}, { ok: false }),
    getMobileSyncStatus: () =>
      safeInvoke(
        "mobile_sync_status",
        {},
        {
          success: false,
          connected: false,
          brokerConfigured: false,
          needsReconnect: false,
          email: null,
          lastSyncAt: null,
          lastSyncOk: null,
          lastSyncMessage: "",
          gamesCount: 0,
        },
      ),
    connectMobileSync: (payload = {}) =>
      safeInvoke(
        "mobile_sync_connect",
        { payload: payload ?? {} },
        { success: false, error: "Google Drive connection failed." },
      ),
    disconnectMobileSync: () =>
      safeInvoke(
        "mobile_sync_disconnect",
        {},
        { success: false, connected: false, error: "Disconnect failed." },
      ),
    syncMobileNow: () =>
      safeInvoke(
        "mobile_sync_sync_now",
        {},
        { success: false, error: "Google Drive sync failed." },
      ),
    getChangelogs: (payload = {}) =>
      safeInvoke("settings_changelogs_list", { payload: payload ?? {} }, { ok: false, releases: [] }),
    listLogSources: () =>
      safeInvoke("settings_logs_list_sources", {}, { ok: false, sources: [] }),
    subscribeLogSource: (sourceId, options = {}) =>
      safeInvoke("settings_logs_subscribe", { sourceId: sourceId != null ? String(sourceId) : null, maxLines: options?.maxLines ?? 1000 }, { ok: false, lines: [] }),
    unsubscribeLogSource: () =>
      safeInvoke("settings_logs_unsubscribe", {}, { ok: true }),
    openLogsFolder: () =>
      safeInvoke("settings_logs_open_folder", {}, { ok: false }),
    bootOverlayHidden: () => {},
    discoverBootOnboardingFolders: (payload = {}) =>
      safeInvoke("boot_onboarding_discover", { payload: payload ?? {} }, { ok: false, candidates: [] }),
    applyBootOnboardingSelection: (payload = {}) =>
      safeInvoke("boot_onboarding_apply", { payload: payload ?? {} }, { ok: false }),
    skipBootOnboarding: () =>
      safeInvoke("boot_onboarding_skip", {}, { ok: false }),
    getSteamDbCover: (payload) =>
      safeInvoke("covers_steamdb", { payload: payload ?? {} }, null),
    getSteamProductAssetUrls: (payload) =>
      safeInvoke("covers_steam_product_assets", { payload: payload ?? {} }, null),
    getSteamGridDbCover: (payload) =>
      safeInvoke("covers_steamgriddb", { payload: payload ?? {} }, null),
    getEpicCatalogImageUrls: (payload) =>
      safeInvoke("covers_epic_catalog_images", { payload: payload ?? {} }, null),
    resolveEpicStoreUrl: async (input = {}) => {
      const src = input && typeof input === "object" ? input : {};
      const payload = {
        ...src,
        epic_app_name: src.epic_app_name ?? src.epicAppName ?? src.appName ?? "",
        epic_catalog_item_id: src.epic_catalog_item_id ?? src.epicCatalogItemId ?? src.catalogItemId ?? "",
        epic_namespace: src.epic_namespace ?? src.epicNamespace ?? src.namespace ?? "",
        epic_product_id: src.epic_product_id ?? src.epicProductId ?? src.appid ?? "",
        epic_store_slug: src.epic_store_slug ?? src.epicStoreSlug ?? src.slug ?? "",
      };
      const res = await safeInvoke("resolve_epic_store_url", { input: payload }, null);
      if (typeof res === "string" && res.trim()) {
        return { ok: true, url: res.trim() };
      }
      if (res && typeof res === "object" && typeof res.url === "string" && res.url.trim()) {
        return { ok: Boolean(res.ok ?? true), url: res.url.trim() };
      }
      return { ok: false, url: "" };
    },
    resolveGogStoreUrl: (payload) =>
      safeInvoke("resolve_gog_store_url", { payload: payload ?? {} }, { ok: false, url: "" }),
    resolvePlayStationStoreUrl: (payload) =>
      safeInvoke("resolve_playstation_store_url", { payload: payload ?? {} }, { ok: false, url: "" }),
    openEaApp: (payload) =>
      safeInvoke("open_ea_app", { payload: payload ?? {} }, { success: false }),
    openExternalUrl: (url) =>
      safeInvoke("open_external_url", { url: String(url || "") }, { success: false }),
    refreshTrayRecentGames: () =>
      safeInvoke("tray_recent_games", {}, []),
    activateRecentTrayGame: (configName, action = "open") =>
      safeInvoke("tray_recent_game", { configName: String(configName || ""), action: String(action || "open") }, { success: false }),
    setStartWithWindows: (enabled) =>
      safeInvoke("startup_set_start_with_windows", { enabled: Boolean(enabled) }, false),
    getStartWithWindows: () =>
      safeInvoke("startup_get_start_with_windows", {}, false),
    setLaunchOnGameStart: (enabled) =>
      safeInvoke("startup_set_launch_on_game_start", { enabled: Boolean(enabled) }, false),
    getLaunchOnGameStart: () =>
      safeInvoke("startup_get_launch_on_game_start", {}, false),
    getTotalPlaytime: (configName) =>
      safeInvoke("playtime_get_total", { configName: String(configName || "") }, { totalMs: 0, updatedAt: 0 }),
    setTotalPlaytime: (configNameOrPayload, totalMs) => {
      const payload =
        configNameOrPayload && typeof configNameOrPayload === "object"
          ? configNameOrPayload
          : { configName: String(configNameOrPayload || ""), totalMs: Number(totalMs || 0) };
      return safeInvoke("playtime_set_total", { payload }, { success: false, ok: false });
    },
    dashboardReady: () => {},
    downloadAppUpdate: () =>
      safeInvoke("app_update_download", {}, { success: false }),
    installAppUpdate: () =>
      safeInvoke("app_update_install", {}, { success: false }),
    getSteamLookupAppId: (appid) =>
      safeInvoke("uplay_steam_appid", { appid: appid ?? null }, null),

    // Event unsubscribers (M2-M6)
    onCollectionsChanged: unportedEvent("collections:changed"),
    onNotification: unportedEvent("show-notification"),
    onNotify: unportedEvent("notify"),
    onNewAchievement: unportedEvent("new-achievement"),
    onRefreshAchievementsTable: unportedEvent("refresh-achievements-table"),
    onLoadOverlayData: unportedEvent("load-overlay-data"),
    onToggleOverlayShortcut: unportedEvent("toggle-overlay-shortcut"),
    onSetLanguage: unportedEvent("set-language"),
    onAchievementEnablerEvent: unportedEvent("achievement-enabler:event"),
    onNotificationDisplaysChanged: unportedEvent("notification-displays:changed"),
    onPlaySound: unportedEvent("play-sound"),
    onProgressUpdate: unportedEvent("show-progress"),
    onExecutableSearchProgress: unportedEvent("executable-finder:progress"),
    onAchievementsMissing: unportedEvent("achievements-missing"),
    onImageUpdate: unportedEvent("update-image"),
    onConfigsChanged: unportedEvent("configs:changed"),
    onSchemaReady: unportedEvent("config:schema-ready"),
    onAutoSelectConfig: unportedEvent("auto-select-config"),
    onAchievementMedia: unportedEvent("achievement-media:show"),
    onAppNavigationOpen: unportedEvent("app-navigation:open"),
    onAppNavigationError: unportedEvent("app-navigation:error"),
    onSettingsLogAppend: unportedEvent("settings:logs:append"),
    onSettingsLogSourcesChanged: unportedEvent("settings:logs:sources-changed"),
    onTrayRecentGames: unportedEvent("tray:recent-games-changed"),
    onLastPlayedUpdate: unportedEvent("playtime:last-played-updated"),
    onDashboardPollPause: unportedEvent("dashboard:poll-pause"),
    onOverlayControllerRuntimeState: unportedEvent("overlay-controller-runtime-state"),
    onAppUpdateAvailable: unportedEvent("app-update:available"),
    onAppUpdateDownloaded: unportedEvent("app-update:downloaded"),
    onPlaytimeUpdate: unportedEvent("playtime:update"),
    onSaveBackupUpdated: unportedEvent("save-backup:updated"),
  };

  const api = new Proxy(apiTarget, {
    get(target, prop, receiver) {
      if (typeof prop === "symbol") {
        return Reflect.get(target, prop, receiver);
      }
      if (prop === "then") {
        return undefined;
      }
      if (prop in target) {
        return Reflect.get(target, prop, receiver);
      }
      if (/^on[A-Z]/.test(prop)) {
        return unportedEvent(prop);
      }
      return unportedAsync(prop, { success: false, code: "not-migrated" });
    },
  });

  function ipcRendererInvoke(channel, ...args) {
    switch (channel) {
      case "folders:list":
      case "folders_list":
        return folders.list();
      case "loadConfigs":
      case "load_configs":
        return api.loadConfigs();
      case "load-preferences":
      case "load_preferences":
        return api.loadPreferences();
      case "preferences:update":
      case "preferences_update":
      case "save-preferences":
        return api.savePreferences(args[0]);
      case "themes:list":
      case "themes_list":
        return api.listAppThemes();
      case "themes:reload":
      case "themes_reload":
        return api.reloadAppThemes();
      case "themes:save-custom":
      case "themes_save_custom":
        return api.saveCustomTheme(args[0]);
      case "blacklist:list":
      case "blacklist_list":
        return api.getBlacklist();
      case "get-config-by-name":
      case "get_config_by_name":
        return api.getConfigByName(args[0]);
      case "checkExecutableExists":
      case "check_executable_exists":
        return api.checkExecutableExists(args[0]);
      case "config:select-active":
      case "config_select_active":
        return api.selectActiveConfig(args[0]);
      case "config:clear-active":
      case "config_clear_active":
        return api.clearActiveConfig(args[0]);
      case "config:get-active-selection":
      case "config_get_active_selection":
        return api.getActiveConfigSelection();
      case "load-achievements":
      case "load_achievement_data":
        return api.loadAchievementData(args[0], args[1]);
      case "load-saved-achievements":
      case "load_saved_achievements":
        return api.loadSavedAchievements(args[0], args[1]);
      case "dashboard:summary":
      case "dashboard:summary:bootstrap":
      case "dashboard_summary_bootstrap":
        return api.bootstrapDashboardSummary(args[0]?.entries ?? args[0]);
      case "dashboard:summary:validate":
      case "dashboard_summary_validate":
        return api.validateDashboardSummary(args[0]?.names ?? args[0]);
      case "dashboard:artwork":
      case "dashboard_artwork":
        return api.getDashboardArtwork(args[0]);
      case "checkLocalGameImageMeta":
      case "check_local_game_image_meta":
        return api.checkLocalGameImageMeta(args[0], args[1], args[2]);
      case "checkLocalGameHeaderMeta":
      case "check_local_game_header_meta":
        return api.checkLocalGameHeaderMeta(args[0], args[1], args[2]);
      case "checkLocalGameImage":
        return api.checkLocalGameImage(args[0], args[1], args[2]);
      case "checkLocalGameHeader":
        return api.checkLocalGameHeader(args[0], args[1], args[2]);
      case "dashboard:set-open":
      case "dashboard_set_open":
        return api.setDashboardOpen(args[0]);
      case "dashboard:is-open":
      case "dashboard_is_open":
        return api.isDashboardOpen();
      case "resolve-icon-url":
      case "resolve_icon_url":
        return api.resolveIconUrl(args[0], args[1]);
      case "get-sound-files":
      case "get_sound_files":
        return api.getSounds();
      case "get-sound-path":
      case "get_sound_path":
        return api.getSoundFullPath(args[0]);
      case "load-presets":
      case "load_presets":
        return api.loadPresets();
      case "load-san-presets":
      case "load_san_presets":
        return api.loadSanPresets();
      case "collections:list":
      case "collections_list":
        return api.listCollections();
      case "playtime:get-totals":
      case "playtime_get_totals":
        return api.getPlaytimeTotalsSnapshot();
      case "playtime:last-played":
      case "playtime_last_played":
        return api.getLastPlayedSnapshot();
      case "app:get-version":
      case "app_get_version":
        return api.getAppVersion();
      case "get-ui-translation":
      case "get_ui_translation":
        return api.getUiTranslation(args[0]);
      case "boot:status":
        return api.getBootStatus();
      case "boot:onboarding:get-state":
        return api.getBootOnboardingState();
      case "presets:list-san-designer-templates":
        return api.loadSanDesignerTemplates();
      case "presets:list-native-logos":
        return api.loadNativePresetLogos();
      case "presets:load-native-draft":
        return api.loadNativePresetDraft(args[0]);
      case "presets:load-san-draft":
        return api.loadSanPresetDraft(args[0]);
      case "presets:save-custom":
        return api.saveCustomPreset(args[0]);
      case "presets:save-san-custom":
        return api.saveSanCustomPreset(args[0]);
      case "presets:choose-san-asset":
        return api.chooseSanPresetAsset(args[0]);
      case "selectFolder":
        return api.selectFolder();
      case "selectScreenshotFolder":
        return api.selectScreenshotFolder();
      case "getDefaultScreenshotFolder":
        return api.getDefaultScreenshotFolder();
      case "selectRecordFolder":
        return api.selectRecordFolder();
      case "getDefaultRecordFolder":
        return api.getDefaultRecordFolder();
      case "select-file":
        return api.selectFile();
      case "select-image-file":
        return api.selectImageFile();
      case "read-local-image-data-url":
        return api.readLocalImageDataUrl(args[0]);
      case "selectExecutable":
        return api.selectExecutable(args[0]);
      case "notification-displays:list":
        return api.listNotificationDisplays();
      case "saveConfig":
        return api.saveConfig(args[0]);
      case "renameAndSaveConfig":
        return api.renameAndSaveConfig(args[0], args[1]);
      case "delete-config":
        return api.deleteConfig(args[0]);
      case "config:blacklist":
        return api.blacklistConfig(args[0]);
      case "blacklist:add-manual":
        return api.addManualBlacklistedAppIds(args[0]);
      case "blacklist:reset":
        return api.resetBlacklist();
      case "blacklist:check":
        return api.isAppIdBlacklisted(args[0], args[1]);
      case "config:get-by-appid":
        return api.getConfigByAppId(args[0], args[1]);
      case "config:set-achievement-language":
        return api.setConfigAchievementLanguage(args[0]);
      case "schema:regenerate":
        return api.regenerateSchema(args[0]);
      case "generation:progress:get-active":
        return api.getActiveGenerationProgress();
      case "achievement:manual-state":
        return api.setAchievementManualState(args[0]);
      case "achievement-pins:set":
        return api.setAchievementPins(args[0]);
      case "platinum:manual":
        return api.requestPlatinumManual(args[0]);
      case "rarity:refresh-selected-config":
        return api.refreshSelectedConfigRarity(args[0]);
      case "platinum:find-selected-config":
        return api.findSelectedConfigPlatinum(args[0]);
      case "launchExecutable":
        return api.launchExecutable(args[0], args[1], args[2]);
      case "executable-finder:one":
        return api.findGameExecutable(args[0]);
      case "executable-finder:all":
        return api.findAllGameExecutables();
      case "executable-finder:cancel":
        return api.cancelExecutableSearch();
      case "folders:add":
        return folders.add(args[0]);
      case "folders:remove":
        return folders.remove(args[0]);
      case "folders:rescan":
        return folders.rescan(args[0]);
      case "folders:block":
        return folders.block(args[0]);
      case "folders:unblock":
        return folders.unblock(args[0]);
      case "generate-auto-configs":
        return autoConfigApi.generateConfigs(args[0]);
      case "artwork:sources":
        return api.getGameArtworkSources(args[0]);
      case "artwork:download":
        return api.downloadGameArtwork(args[0]);
      case "artwork:ensure":
        return api.ensureGameArtwork(args[0]);
      case "config:set-custom-cover-path":
        return api.setCustomCoverPath(args[0]);
      case "config:set-custom-header-path":
        return api.setCustomHeaderPath(args[0]);
      case "ea-app:open":
        return api.openEaApp(args[0]);
      case "gog:store-url":
        return api.resolveGogStoreUrl(args[0]);
      case "playstation:store-url":
        return api.resolvePlayStationStoreUrl(args[0]);
      case "uplay:steam-appid":
        return api.getSteamLookupAppId(args[0]);
      case "collections:create":
        return api.createCollection(args[0]);
      case "collections:update":
        return api.updateCollection(args[0]);
      case "collections:delete":
        return api.deleteCollection(args[0]);
      case "collections:pick-image":
        return api.pickCollectionImage(args[0]);
      case "collections:choose-image":
        return api.chooseCollectionImage(args[0], args[1]);
      case "collections:remove-image":
        return api.removeCollectionImage(args[0]);
      case "collections:add-games":
        return api.addGamesToCollection(args[0]);
      case "collections:remove-games":
        return api.removeGamesFromCollection(args[0]);
      case "dashboard:summary:upsert-many":
        return api.saveDashboardSummaryEntries(args[0]);
      case "dashboard:summary:invalidate-platform":
        return api.invalidateDashboardSummaryPlatform(args[0]);
      case "profile-backup:export":
        return api.exportProfileBackup();
      case "profile-backup:choose-restore":
        return api.chooseProfileBackupRestore();
      case "profile-backup:restore":
        return api.restoreProfileBackup(args[0]);
      case "settings:changelogs:list":
        return api.getChangelogs(args[0]);
      case "settings:logs:list-sources":
        return api.listLogSources();
      case "settings:logs:subscribe":
        return api.subscribeLogSource(args[0], args[1]);
      case "settings:logs:unsubscribe":
        return api.unsubscribeLogSource();
      case "settings:logs:open-folder":
        return api.openLogsFolder();
      case "startup:get-start-with-windows":
        return api.getStartWithWindows();
      case "startup:set-start-with-windows":
        return api.setStartWithWindows(args[0]);
      case "tray:recent-games":
        return api.refreshTrayRecentGames();
      case "tray:recent-game":
        return api.activateRecentTrayGame(args[0], args[1]);
      case "parse-stats-bin":
        return api.parseStatsBin(args[0]);
      case "playtime:get-total":
        return api.getTotalPlaytime(args[0]);
      case "playtime:set-total":
        return api.setTotalPlaytime(args[0], args[1]);
      case "steam-official:list-accounts":
        return api.listSteamOfficialAccounts();
      case "retroachievements:status":
        return api.getRetroAchievementsStatus();
      case "retroachievements:connect":
        return api.connectRetroAchievements(args[0]);
      case "retroachievements:disconnect":
        return api.disconnectRetroAchievements();
      case "retroachievements:import-library":
        return api.importRetroAchievementsLibrary();
      case "xbox-pc:status":
        return api.getXboxPcStatus();
      case "xbox-pc:connect":
        return api.connectXboxPc();
      case "xbox-pc:disconnect":
        return api.disconnectXboxPc();
      case "xbox-pc:import-library":
        return api.importXboxPcLibrary();
      case "achievement-media:list":
        return api.listAchievementMedia(args[0]);
      case "achievement-media:gallery":
        return api.getGameMediaGallery(args[0]);
      case "achievement-media:open":
        return api.openAchievementMedia(args[0]);
      case "record-replay:status":
        return api.getReplayStatus();
      case "achievement-enabler:open":
        return api.openAchievementEnabler();
      case "achievement-enabler:command":
        return api.achievementEnablerCommand(args[0], args[1]);
      case "overlay-controller:get-state":
        return api.getOverlayControllerRuntimeState();
      case "x360recomp:set-profile":
        return api.setX360RecompProfile(args[0]?.configName ?? args[0], args[0]?.profile ?? args[1]);
      case "app:update-download":
        return api.downloadAppUpdate();
      case "app:update-install":
        return api.installAppUpdate();
      case "ui:log":
      case "covers:ui-log":
      case "overlay:log":
        return api.logUiEvent(args[0] ?? "info", args[1] ?? channel, args[2] ?? null);
      case "presets:render-preview":
        return api.renderPresetPreview(args[0]);
      case "presets:live-preview-start":
        return api.startLivePresetPreview(args[0]);
      case "presets:live-preview-update":
        return api.updateLivePresetPreview(args[0]);
      case "presets:live-preview-replay":
        return api.replayLivePresetPreview();
      case "presets:live-preview-snapshot":
        return api.snapshotLivePresetPreview();
      case "presets:live-preview-resume":
        return api.resumeLivePresetPreview();
      case "presets:live-preview-close":
        return api.closeLivePresetPreview(args[0]);
      case "epic-official:status":
        return api.getEpicOfficialStatus();
      case "epic-official:connect":
        return api.connectEpicOfficial();
      case "epic-official:disconnect":
        return api.disconnectEpicOfficial();
      case "epic-official:import-library":
        return api.importEpicOfficialLibrary();
      case "epic:store-url":
        return api.resolveEpicStoreUrl(args[0]);
      case "open-external-url":
        return api.openExternalUrl(args[0]);
      default:
        logUnportedOnce(`ipc:invoke:${channel}`);
        return Promise.resolve(
          String(channel || "").startsWith("folders:")
            ? { success: false, code: "not-migrated", folders: [] }
            : { success: false, code: "not-migrated" },
        );
    }
  }

  const electron = {
    ipcRenderer: {
      on: (channel, func) => {
        if (typeof func !== "function") return () => {};
        const prevOff = ipcListeners.get(channel)?.get(func);
        if (typeof prevOff === "function") prevOff();
        let map = ipcListeners.get(channel);
        if (!map) {
          map = new Map();
          ipcListeners.set(channel, map);
        }
        let rawOff = () => {};
        const wrappedOff = () => {
          rawOff();
          const currentMap = ipcListeners.get(channel);
          if (currentMap?.get(func) === wrappedOff) {
            currentMap.delete(func);
            if (currentMap.size === 0) ipcListeners.delete(channel);
          }
        };
        rawOff = subscribeEvent(channel, func);
        map.set(func, wrappedOff);
        return wrappedOff;
      },
      once: (channel, func) => {
        if (typeof func !== "function") return () => {};
        let off = () => {};
        off = subscribeEvent(channel, (...args) => {
          off();
          func(...args);
        });
        return off;
      },
      removeListener: (channel, func) => {
        const map = ipcListeners.get(channel);
        const off = map?.get(func);
        if (typeof off === "function") {
          off();
        }
      },
      send: (channel, data) => {
        switch (channel) {
          case "minimize-window":
            customApi.minimizeWindow();
            return;
          case "maximize-window":
            customApi.maximizeWindow();
            return;
          case "close-window":
            customApi.closeWindow();
            return;
          case "tray:action":
            api.trayAction(data);
            return;
          case "set-zoom":
            api.setZoom(data);
            return;
          default:
            logUnportedOnce(`ipc:send:${channel}`);
        }
      },
      invoke: ipcRendererInvoke,
    },
  };

  const folders = {
    list: async () => {
      const res = await safeInvoke("folders_list", {}, { ok: true, folders: [] });
      return normalizeFoldersPayload(res);
    },
    add: async (dirPath) => {
      const res = await safeInvoke("folders_add", { dirPath: String(dirPath || "") }, { ok: false, folders: [] });
      return normalizeFoldersPayload(res);
    },
    remove: async (dirPath) => {
      const res = await safeInvoke("folders_remove", { dirPath: String(dirPath || "") }, { ok: false, folders: [] });
      return normalizeFoldersPayload(res);
    },
    rescan: async (payload = null) => {
      const res = await safeInvoke("folders_rescan", { payload }, { ok: false, folders: [] });
      return normalizeFoldersPayload(res);
    },
    block: async (dirPath) => {
      const res = await safeInvoke("folders_block", { dirPath: String(dirPath || "") }, { ok: false, folders: [] });
      return normalizeFoldersPayload(res);
    },
    unblock: async (dirPath) => {
      const res = await safeInvoke("folders_unblock", { dirPath: String(dirPath || "") }, { ok: false, folders: [] });
      return normalizeFoldersPayload(res);
    },
  };

  const autoConfigApi = {
    generateConfigs: (folderPath) =>
      safeInvoke("generate_auto_configs", { folderPath: String(folderPath || "") }, { success: false, message: "Scan failed." }),
  };

  const electronAPI = {
    onNotification: (cb) => {
      if (typeof cb !== "function") return () => {};
      return subscribeEvent("show-notification", (data) => {
        const raw = data?.iconPath || data?.icon || "";
        const normalized = raw ? toMediaUrl(raw) : "";
        cb({
          ...data,
          icon: normalized,
          iconPath: normalized,
        });
      });
    },
  };

  const ui = {
    confirm: unportedAsync("ui:confirm", false),
    refocus: unportedAsync("ui:refocus", false),
  };

  const achgen = {
    onLog: unportedEvent("achgen:log"),
    onStdout: unportedEvent("achgen:stdout"),
    onStderr: unportedEvent("achgen:stderr"),
  };

  root.customApi = customApi;
  root.api = api;
  root.electron = electron;
  root.autoConfigApi = autoConfigApi;
  root.electronAPI = electronAPI;
  root.ui = ui;
  root.achgen = achgen;
  root.folders = folders;
  void ensureBootInit();
})(typeof window !== "undefined" ? window : globalThis);
