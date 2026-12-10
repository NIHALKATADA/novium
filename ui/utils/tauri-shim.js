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

  function destroyLivePreviewDom() {
    if (livePreviewReplayTimer) {
      clearTimeout(livePreviewReplayTimer);
      livePreviewReplayTimer = null;
    }
    try {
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

    root.__achievementsPendingPreviewPayload = {
      channel: "show-notification",
      payload: bundle.payload,
    };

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
    getAppVersion: () => safeInvoke("app_get_version", {}, "1.0.0"),
    trayAction: (action) => {
      void safeInvoke("tray_action", { action: String(action || "") });
    },

    // Themes (M1)
    listAppThemes: () => safeInvoke("themes_list", {}, { folder: "", themes: [] }),
    reloadAppThemes: () => safeInvoke("themes_reload", {}, { folder: "", themes: [] }),
    saveCustomTheme: unportedAsync("themes:save-custom", { success: false, code: "not-migrated" }),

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
    getBootOnboardingState: () => Promise.resolve({ required: false, completed: true }),
    getDisplayWorkArea: () =>
      Promise.resolve({
        x: 0,
        y: 0,
        width: root.innerWidth || 1200,
        height: root.innerHeight || 760,
      }),
    getWindowPosition: () => Promise.resolve({ x: 0, y: 0 }),

    // Generic channel invoke bridge
    invoke: (channel, ...args) => ipcRendererInvoke(channel, ...args),
    on: (channel, callback) => subscribeEvent(channel, callback),
    once: (channel, callback) => {
      if (typeof callback !== "function") return;
      let off = () => {};
      off = subscribeEvent(channel, (data) => {
        off();
        callback(data);
      });
    },

    // M2-M6 unported config / schema / collections / artwork / platform / preset stubs
    saveConfig: unportedAsync("saveConfig", { success: false, code: "not-migrated" }),
    setConfigAchievementLanguage: unportedAsync("config:set-achievement-language", { success: false, code: "not-migrated" }),
    regenerateSchema: unportedAsync("schema:regenerate", { success: false, code: "not-migrated" }),
    getActiveGenerationProgress: unportedAsync("generation:progress:get-active", null),
    createCollection: unportedAsync("collections:create", { success: false, code: "not-migrated" }),
    pickCollectionImage: unportedAsync("collections:pick-image", null),
    updateCollection: unportedAsync("collections:update", { success: false, code: "not-migrated" }),
    deleteCollection: unportedAsync("collections:delete", { success: false, code: "not-migrated" }),
    chooseCollectionImage: unportedAsync("collections:choose-image", { success: false, code: "not-migrated" }),
    removeCollectionImage: unportedAsync("collections:remove-image", { success: false, code: "not-migrated" }),
    addGamesToCollection: unportedAsync("collections:add-games", { success: false, code: "not-migrated" }),
    removeGamesFromCollection: unportedAsync("collections:remove-games", { success: false, code: "not-migrated" }),
    saveDashboardSummaryEntries: unportedAsync("dashboard:summary:upsert-many", { ok: true }),
    invalidateDashboardSummaryPlatform: unportedAsync("dashboard:summary:invalidate-platform", { ok: true }),
    selectFolder: unportedAsync("selectFolder", null),
    selectScreenshotFolder: unportedAsync("selectScreenshotFolder", null),
    getDefaultScreenshotFolder: unportedAsync("getDefaultScreenshotFolder", ""),
    selectRecordFolder: unportedAsync("selectRecordFolder", null),
    getDefaultRecordFolder: unportedAsync("getDefaultRecordFolder", ""),
    deleteConfig: unportedAsync("delete-config", { success: false, code: "not-migrated" }),
    blacklistConfig: unportedAsync("config:blacklist", { success: false, code: "not-migrated" }),
    addManualBlacklistedAppIds: unportedAsync("blacklist:add-manual", { success: false, code: "not-migrated" }),
    resetBlacklist: unportedAsync("blacklist:reset", { success: false, code: "not-migrated" }),
    isAppIdBlacklisted: unportedAsync("blacklist:check", false),
    getConfigByAppId: unportedAsync("config:get-by-appid", null),
    setAchievementManualState: unportedAsync("achievement:manual-state", { success: false, supported: false, restorable: false, code: "not-migrated" }),
    setAchievementPins: unportedAsync("achievement-pins:set", { success: false, code: "not-migrated" }),
    refreshSelectedConfigRarity: unportedAsync("rarity:refresh-selected-config", { success: false, code: "not-migrated" }),
    findSelectedConfigPlatinum: unportedAsync("platinum:find-selected-config", { success: false, code: "not-migrated" }),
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
    chooseSanPresetAsset: () => Promise.resolve(null),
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
    notifyMain: unportedSync("notify-from-child"),
    disableProgress: unportedSync("set-disable-progress"),
    updateConfig: unportedSync("update-config"),
    toggleOverlay: unportedSync("toggle-overlay"),
    previewOverlayOpacity: unportedSync("overlay:preview-opacity"),
    previewOverlayBackgroundTransparency: unportedSync("overlay:preview-background-transparency"),
    syncAchievementTableViewState: unportedSync("ach-table:view-state"),
    getAchievementTableViewState: unportedAsync("ach-table:get-view-state", null),
    openAchievementEnabler: unportedAsync("achievement-enabler:open", { success: false, code: "not-migrated" }),
    achievementEnablerCommand: unportedAsync("achievement-enabler:command", null),
    listNotificationDisplays: () => safeInvoke("list_notification_displays", {}, []),
    listSteamOfficialAccounts: unportedAsync("steam-official:list-accounts", []),
    getEpicOfficialStatus: unportedAsync("epic-official:status", { connected: false }),
    connectEpicOfficial: unportedAsync("epic-official:connect", { success: false, code: "not-migrated" }),
    disconnectEpicOfficial: unportedAsync("epic-official:disconnect", { success: false, code: "not-migrated" }),
    importEpicOfficialLibrary: unportedAsync("epic-official:import-library", { success: false, code: "not-migrated" }),
    getXboxPcStatus: unportedAsync("xbox-pc:status", { connected: false }),
    connectXboxPc: unportedAsync("xbox-pc:connect", { success: false, code: "not-migrated" }),
    disconnectXboxPc: unportedAsync("xbox-pc:disconnect", { success: false, code: "not-migrated" }),
    importXboxPcLibrary: unportedAsync("xbox-pc:import-library", { success: false, code: "not-migrated" }),
    getRetroAchievementsStatus: unportedAsync("retroachievements:status", { connected: false }),
    connectRetroAchievements: unportedAsync("retroachievements:connect", { success: false, code: "not-migrated" }),
    disconnectRetroAchievements: unportedAsync("retroachievements:disconnect", { success: false, code: "not-migrated" }),
    importRetroAchievementsLibrary: unportedAsync("retroachievements:import-library", { success: false, code: "not-migrated" }),
    closeNotificationWindow: unportedSync("close-notification-window"),
    notificationRenderReady: unportedSync("notification-render-ready"),
    notificationScreenshotReady: unportedSync("notification-screenshot-ready"),
    notificationRecordVisible: unportedSync("notification-record-visible"),
    getReplayStatus: unportedAsync("record-replay:status", { available: false, recording: false }),
    parseStatsBin: unportedAsync("parse-stats-bin", null),
    selectFile: unportedAsync("select-file", null),
    selectImageFile: unportedAsync("select-image-file", null),
    readLocalImageDataUrl: unportedAsync("read-local-image-data-url", { success: false, code: "not-migrated" }),
    getX360RecompArtworkUrls: unportedAsync("covers:x360recomp-art", []),
    setX360RecompProfile: unportedAsync("x360recomp:set-profile", { success: false, code: "not-migrated" }),
    renameAndSaveConfig: unportedAsync("renameAndSaveConfig", { success: false, code: "not-migrated" }),
    selectExecutable: unportedAsync("selectExecutable", null),
    findGameExecutable: unportedAsync("executable-finder:one", null),
    findAllGameExecutables: unportedAsync("executable-finder:all", { success: false, code: "not-migrated" }),
    cancelExecutableSearch: unportedAsync("executable-finder:cancel", { success: false, code: "not-migrated" }),
    launchExecutable: unportedAsync("launchExecutable", { success: false, code: "not-migrated" }),
    requestPlatinumManual: unportedAsync("platinum:manual", { success: false, code: "not-migrated" }),
    logCoverEvent: unportedAsync("covers:ui-log", { ok: true }),
    logUiEvent: unportedAsync("ui:log", { ok: true }),
    logOverlayEvent: unportedAsync("overlay:log", { ok: true }),
    overlayVisibilityAck: unportedSync("overlay:visibility-ack"),
    overlayNavigationReady: unportedSync("overlay:navigation-ready"),
    overlayNavigationResult: unportedSync("overlay:navigation-result"),
    ensureGameHeader: unportedAsync("ensureGameHeader", { success: false, code: "not-migrated" }),
    redownloadGameHeader: unportedAsync("redownloadGameHeader", { success: false, code: "not-migrated" }),
    redownloadXboxSavedPortraitCover: unportedAsync("redownloadXboxSavedPortraitCover", { success: false, code: "not-migrated" }),
    saveGameImage: unportedAsync("saveGameImage", { success: false, code: "not-migrated" }),
    setCustomCoverPath: unportedAsync("config:set-custom-cover-path", { success: false, code: "not-migrated" }),
    setCustomHeaderPath: unportedAsync("config:set-custom-header-path", { success: false, code: "not-migrated" }),
    setZoom: unportedSync("set-zoom"),
    updateOverlayShortcut: unportedSync("update-overlay-shortcut"),
    requestCurrentConfig: unportedSync("request-current-config"),
    setWindowPosition: unportedSync("window:set-position"),
    setOverlayDragRegionHeight: unportedSync("overlay:drag-region"),
    requestOverlayFocus: unportedSync("overlay:request-focus"),
    refreshUILanguage: unportedSync("refresh-ui-after-language-change"),
    setLanguage: (lang) => {
      root.currentLang = lang;
    },
    appNavigationReady: unportedSync("app-navigation:ready"),
    listAchievementMedia: unportedAsync("achievement-media:list", { screenshot: [], record: [] }),
    getGameMediaGallery: unportedAsync("achievement-media:gallery", { screenshot: [], record: [] }),
    getGameArtworkSources: unportedAsync("artwork:sources", { success: false, sources: [] }),
    downloadGameArtwork: unportedAsync("artwork:download", { success: false, code: "not-migrated" }),
    ensureGameArtwork: unportedAsync("artwork:ensure", { success: false, code: "not-migrated" }),
    ensureDashboardArtwork: unportedAsync("dashboard:ensure-artwork", null),
    refreshDashboardGameDetails: unportedAsync("dashboard:refresh-game-details", null),
    openAchievementMedia: unportedAsync("achievement-media:open", { success: false, code: "not-migrated" }),
    achievementMediaReady: unportedSync("achievement-media:ready"),
    appNavigationResult: unportedSync("app-navigation:result"),
    exportProfileBackup: unportedAsync("profile-backup:export", { success: false, code: "not-migrated" }),
    chooseProfileBackupRestore: unportedAsync("profile-backup:choose-restore", { success: false, code: "not-migrated" }),
    restoreProfileBackup: unportedAsync("profile-backup:restore", { success: false, code: "not-migrated" }),
    getChangelogs: unportedAsync("settings:changelogs:list", []),
    listLogSources: unportedAsync("settings:logs:list-sources", []),
    subscribeLogSource: unportedAsync("settings:logs:subscribe", { success: false, code: "not-migrated" }),
    unsubscribeLogSource: unportedAsync("settings:logs:unsubscribe", { success: true }),
    openLogsFolder: unportedAsync("settings:logs:open-folder", { success: false, code: "not-migrated" }),
    bootOverlayHidden: unportedSync("boot:overlay-hidden"),
    discoverBootOnboardingFolders: unportedAsync("boot:onboarding:discover-folders", []),
    applyBootOnboardingSelection: unportedAsync("boot:onboarding:apply-selection", { success: false, code: "not-migrated" }),
    skipBootOnboarding: unportedAsync("boot:onboarding:skip-all", { success: true }),
    getSteamDbCover: unportedAsync("covers:steamdb", null),
    getSteamProductAssetUrls: unportedAsync("covers:steam-product-assets", null),
    getSteamGridDbCover: unportedAsync("covers:steamgriddb", null),
    getEpicCatalogImageUrls: unportedAsync("covers:epic-catalog-images", null),
    resolveEpicStoreUrl: unportedAsync("epic:store-url", null),
    resolveGogStoreUrl: unportedAsync("gog:store-url", null),
    resolvePlayStationStoreUrl: unportedAsync("playstation:store-url", null),
    openEaApp: unportedAsync("ea-app:open", { success: false, code: "not-migrated" }),
    openExternalUrl: unportedAsync("open-external-url", { success: false, code: "not-migrated" }),
    refreshTrayRecentGames: unportedAsync("tray:recent-games", []),
    activateRecentTrayGame: unportedAsync("tray:recent-game", { success: false, code: "not-migrated" }),
    setStartWithWindows: unportedAsync("startup:set-start-with-windows", { success: false, code: "not-migrated" }),
    getStartWithWindows: unportedAsync("startup:get-start-with-windows", false),
    getTotalPlaytime: unportedAsync("playtime:get-total", 0),
    setTotalPlaytime: unportedAsync("playtime:set-total", { success: false, code: "not-migrated" }),
    dashboardReady: unportedSync("dashboard:ready"),
    downloadAppUpdate: unportedAsync("app:update-download", { success: false, code: "not-migrated" }),
    installAppUpdate: unportedAsync("app:update-install", { success: false, code: "not-migrated" }),
    getSteamLookupAppId: unportedAsync("uplay:steam-appid", null),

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
        const off = subscribeEvent(channel, func);
        if (!ipcListeners.has(channel)) ipcListeners.set(channel, new Map());
        ipcListeners.get(channel).set(func, off);
        return off;
      },
      once: (channel, func) => {
        if (typeof func !== "function") return;
        let off = () => {};
        off = subscribeEvent(channel, (...args) => {
          off();
          func(...args);
        });
      },
      removeListener: (channel, func) => {
        const map = ipcListeners.get(channel);
        const off = map?.get(func);
        if (typeof off === "function") {
          off();
          map.delete(func);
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
          default:
            logUnportedOnce(`ipc:send:${channel}`);
        }
      },
      invoke: ipcRendererInvoke,
    },
  };

  const folders = {
    list: async () => {
      const res = await safeInvoke("folders_list", {}, []);
      return normalizeFoldersPayload(res);
    },
    add: unportedAsync("folders:add", { success: false, code: "not-migrated" }),
    remove: unportedAsync("folders:remove", { success: false, code: "not-migrated" }),
    rescan: unportedAsync("folders:rescan", { success: false, code: "not-migrated" }),
    block: unportedAsync("folders:block", { success: false, code: "not-migrated" }),
    unblock: unportedAsync("folders:unblock", { success: false, code: "not-migrated" }),
  };

  const autoConfigApi = {
    generateConfigs: unportedAsync("generate-auto-configs", {
      success: false,
      code: "not-migrated",
    }),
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
