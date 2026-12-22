      // Lazy feature-module loader: loads external classic scripts once, in order.
      window.__uiModuleLoads = window.__uiModuleLoads || new Map();
      window.loadUiModule = function loadUiModule(sources) {
        const list = Array.isArray(sources) ? sources : [sources];
        const loadOne = (source) => {
          const url = String(source || "");
          if (!url) {
            return Promise.reject(new Error("loadUiModule: missing module path"));
          }
          const loads = window.__uiModuleLoads;
          if (loads.has(url)) return loads.get(url);
          const promise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = url;
            script.async = false;
            script.dataset.lazyModule = url;
            script.onload = () => resolve();
            script.onerror = () => {
              loads.delete(url);
              script.remove();
              reject(new Error(`Failed to load module: ${url}`));
            };
            document.head.appendChild(script);
          });
          loads.set(url, promise);
          return promise;
        };
        return list.reduce(
          (chain, url) => chain.then(() => loadOne(url)),
          Promise.resolve(),
        );
      };

      window.loadNotificationCustomisationEditor =
        function loadNotificationCustomisationEditor() {
          if (typeof window.renderNotificationCustomisationEditor === "function") {
            return Promise.resolve(window.renderNotificationCustomisationEditor);
          }
          const loads = window.__uiModuleLoads;
          const key = "feature:notification-customisation-editor";
          if (loads.has(key)) return loads.get(key);
          const promise = window
            .loadUiModule([
              "utils/san-preset-capabilities.js",
              "utils/san-customisation-editor.js",
              "utils/notification-customisation-editor.js",
              "utils/notification-preset-dimensions.js",
              "utils/notification-customisation-panel.js",
            ])
            .then(() => {
              if (typeof window.renderNotificationCustomisationEditor !== "function") {
                throw new Error(
                  "Notification customisation editor did not register.",
                );
              }
              return window.renderNotificationCustomisationEditor;
            })
            .catch((error) => {
              loads.delete(key);
              throw error;
            });
          loads.set(key, promise);
          return promise;
        };

      window.__coverNameCache = window.__coverNameCache || {};
      function rememberCoverName(appid, displayName) {
        if (!appid || !displayName) return;
        const key = String(appid);
        window.__coverNameCache[key] = String(displayName).trim();
      }
      function rememberCoverNamesFromList(list) {
        if (!Array.isArray(list)) return;
        list.forEach((cfg) => {
          if (cfg?.appid && (cfg.displayName || cfg.name)) {
            rememberCoverName(cfg.appid, cfg.displayName || cfg.name);
          }
        });
      }
      function getCoverSearchTerm(appid) {
        if (!appid) return "";
        const key = String(appid);
        return window.__coverNameCache[key] || "";
      }

      function getImageUpdateAppId(payload) {
        const raw = payload && typeof payload === "object"
          ? payload.appid : payload;
        if (typeof raw !== "string" && typeof raw !== "number") return "";
        const id = String(raw).trim();
        return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id) ? id : "";
      }

      window.__preferencesCache = window.__preferencesCache || null;
      window.__preferencesLoadPromise = null;
      const normalizeAppTheme = (value) => {
        if (window.AppTheme?.normalizeAppTheme) {
          return window.AppTheme.normalizeAppTheme(value);
        }
        return "dracula";
      };
      function applyAppTheme(value) {
        const theme = window.AppTheme?.applyAppThemeToDocument
          ? window.AppTheme.applyAppThemeToDocument(value)
          : normalizeAppTheme(value);
        try {
          localStorage.setItem("appTheme", theme);
        } catch {}
        const select = document.getElementById("appThemeSelect");
        if (select) select.value = theme;
        return theme;
      }
      function applyHardwareAccelerationPreference(value) {
        if (window.AppTheme?.applyHardwareAccelerationPreferenceToDocument) {
          return window.AppTheme.applyHardwareAccelerationPreferenceToDocument(
            value,
          );
        }
        const disabled = value !== false;
        document.documentElement.dataset.hardwareAcceleration = disabled
          ? "off"
          : "on";
        return disabled ? "off" : "on";
      }
      const APP_THEME_LABEL_KEYS = {
        dracula: "option.appTheme.dracula",
        dark: "option.appTheme.dark",
        light: "option.appTheme.light",
        oled: "option.appTheme.oled",
        metro: "option.appTheme.metro",
        "metro-dark": "option.appTheme.metroDark",
        aero: "option.appTheme.aero",
        "aero-dark": "option.appTheme.aeroDark",
      };
      const APP_THEME_FALLBACK_LABELS = {
        dracula: "Dracula",
        dark: "Dark",
        light: "Light",
        oled: "OLED",
        metro: "Metro",
        "metro-dark": "Metro Dark",
        aero: "Aero",
        "aero-dark": "Aero Dark",
      };
      window.__appThemeRegistryPayload = null;
      function registerAppThemePayload(payload) {
        const themes = Array.isArray(payload?.themes) ? payload.themes : [];
        if (window.AppTheme?.registerAppThemes) {
          window.AppTheme.registerAppThemes(themes);
        }
        window.__appThemeRegistryPayload = {
          ...(payload || {}),
          themes,
        };
        return window.__appThemeRegistryPayload;
      }
      function getRegisteredAppThemes() {
        const themes = Array.isArray(window.__appThemeRegistryPayload?.themes)
          ? [...window.__appThemeRegistryPayload.themes]
          : [];
        if (!themes.length && window.AppTheme?.APP_THEME_VALUES) {
          return window.AppTheme.APP_THEME_VALUES.map((id) => ({
            id,
            base: id,
            name: APP_THEME_FALLBACK_LABELS[id] || id,
          }));
        }
        const order = new Map(
          (window.AppTheme?.APP_THEME_VALUES || []).map((id, index) => [
            id,
            index,
          ]),
        );
        themes.sort((a, b) => {
          const ao = order.has(a.id) ? order.get(a.id) : 1000;
          const bo = order.has(b.id) ? order.get(b.id) : 1000;
          if (ao !== bo) return ao - bo;
          return String(a.name || a.id).localeCompare(String(b.name || b.id));
        });
        return themes;
      }
      function getAppThemeDisplayName(theme) {
        const id = String(theme?.id || "")
          .trim()
          .toLowerCase();
        const key = APP_THEME_LABEL_KEYS[id];
        const fallback =
          String(theme?.name || "").trim() ||
          APP_THEME_FALLBACK_LABELS[id] ||
          id ||
          "Theme";
        return key ? tUi(key, fallback) : fallback;
      }
      function populateAppThemeSelect(selectedTheme) {
        const select = document.getElementById("appThemeSelect");
        if (!select) return;
        const selected = normalizeAppTheme(selectedTheme || select.value);
        const themes = getRegisteredAppThemes();
        select.innerHTML = "";
        for (const theme of themes) {
          const id = normalizeAppTheme(theme.id);
          const option = document.createElement("option");
          option.value = id;
          option.textContent = getAppThemeDisplayName(theme);
          select.appendChild(option);
        }
        if (
          selected &&
          !Array.from(select.options).some(
            (option) => option.value === selected,
          )
        ) {
          const option = document.createElement("option");
          option.value = selected;
          option.textContent = selected;
          select.appendChild(option);
        }
        select.value = selected || "dracula";
      }
      async function loadAppThemeRegistry({ reload = false } = {}) {
        try {
          const loader = reload
            ? window.api?.reloadAppThemes
            : window.api?.listAppThemes;
          if (typeof loader === "function") {
            const payload = await loader();
            registerAppThemePayload(payload);
          }
        } catch {}
        populateAppThemeSelect(getCachedPreferences()?.appTheme || "dracula");
        return window.__appThemeRegistryPayload;
      }
      function refreshAppThemeText() {
        const title = document.getElementById("settings-appThemeTitle");
        const label = document.getElementById("label.appThemeSelect");
        const hint = document.getElementById(
          "settings-appThemePerformanceHint",
        );
        const dracula = document.getElementById("option.appTheme.dracula");
        const dark = document.getElementById("option.appTheme.dark");
        const light = document.getElementById("option.appTheme.light");
        const oled = document.getElementById("option.appTheme.oled");
        const metro = document.getElementById("option.appTheme.metro");
        const metroDark = document.getElementById("option.appTheme.metroDark");
        const aero = document.getElementById("option.appTheme.aero");
        const aeroDark = document.getElementById("option.appTheme.aeroDark");
        if (title)
          title.textContent = tUi("settings-appThemeTitle", "App Theme");
        if (label)
          label.textContent = tUi("label.appThemeSelect", "App Theme:");
        if (hint) {
          hint.textContent = tUi(
            "settings-appThemePerformanceHint",
            "If Aero, Aero Dark, or other visual themes feel slow, turn off the Disable Hardware Acceleration option in Advanced > Rendering and restart the app.",
          );
        }
        if (dracula)
          dracula.textContent = tUi("option.appTheme.dracula", "Dracula");
        if (dark) dark.textContent = tUi("option.appTheme.dark", "Dark");
        if (light) light.textContent = tUi("option.appTheme.light", "Light");
        if (oled) oled.textContent = tUi("option.appTheme.oled", "OLED");
        if (metro) metro.textContent = tUi("option.appTheme.metro", "Metro");
        if (metroDark)
          metroDark.textContent = tUi(
            "option.appTheme.metroDark",
            "Metro Dark",
          );
        if (aero) aero.textContent = tUi("option.appTheme.aero", "Aero");
        if (aeroDark)
          aeroDark.textContent = tUi("option.appTheme.aeroDark", "Aero Dark");
        populateAppThemeSelect(getCachedPreferences()?.appTheme || "dracula");
      }
      const tUiFmt = (key, params = {}, fallback) => {
        let text = tUi(key, fallback);
        if (!params || typeof params !== "object") return text;
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll(`{${k}}`, v);
        }
        return text;
      };
      const blacklistLabelCache = new Map();

      function deepEqual(a, b) {
        if (a === b) return true;
        if (Array.isArray(a) && Array.isArray(b)) {
          if (a.length !== b.length) return false;
          for (let i = 0; i < a.length; i += 1) {
            if (!deepEqual(a[i], b[i])) return false;
          }
          return true;
        }
        if (
          a &&
          b &&
          typeof a === "object" &&
          typeof b === "object" &&
          a.constructor === Object &&
          b.constructor === Object
        ) {
          const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
          for (const k of keys) {
            if (!deepEqual(a[k], b[k])) return false;
          }
          return true;
        }
        return false;
      }

      async function loadPreferencesCached() {
        if (window.__preferencesLoadPromise) {
          return window.__preferencesLoadPromise;
        }
        window.__preferencesLoadPromise = (async () => {
          try {
            const prefs = await window.api.loadPreferences();
            window.__preferencesCache = { ...(prefs || {}) };
            window.DashboardExperience?.hydrate(prefs);
            applyCreateManualConfigVisibility(prefs?.showCreateManualConfig);
            applyDashboard3dEffects(prefs?.dashboard3dEffects);
            hydrateOverlayOpacity(prefs?.overlayOpacity);
            hydrateOverlayBackgroundTransparency(prefs?.overlayBackgroundTransparency);
            window.__syncFinishedGameBadges?.();
            return window.__preferencesCache;
          } catch (err) {
            console.error(
              tUi("log.preferencesLoadFailed", "Failed to load preferences:"),
              err,
            );
            return window.__preferencesCache || {};
          } finally {
            window.__preferencesLoadPromise = null;
          }
        })();
        return window.__preferencesLoadPromise;
      }

      function getCachedPreferences() {
        return window.__preferencesCache || {};
      }

      let dashboard3dControls;
      function hydrateOverlayOpacity(value) {
        const slider = document.getElementById("settings-overlayOpacitySlider");
        if (!slider || slider.dataset.opacityDirty === "1") return;
        const opacity = window.OverlayOpacity.normalize(value);
        slider.value = String(opacity);
        slider.dataset.preferencesHydrated = "1";
        document.getElementById("settings-overlayOpacityValue").textContent = `${opacity}%`;
      }
      function hydrateOverlayBackgroundTransparency(value) {
        const slider = document.getElementById("settings-overlayBackgroundTransparencySlider");
        if (!slider || slider.dataset.opacityDirty === "1") return;
        const transparency = window.OverlayOpacity.normalizeTransparency(value);
        slider.value = String(transparency); slider.dataset.preferencesHydrated = "1";
        document.getElementById("settings-overlayBackgroundTransparencyValue").textContent = `${transparency}%`;
      }
      function applyDashboard3dEffects(value) {
        const preferences = { ...getCachedPreferences(), dashboard3dEffects: value === true };
        dashboard3dControls ||= window.Dashboard3DControls.create({
          container: document.getElementById("settings-dashboard3dControls"),
          getPreferences: getCachedPreferences,
          save: async patch => {
            await window.api.savePreferences(patch);
            await loadPreferencesCached();
          },
          preview: patch => window.AchievementsDashboard3D?.configure({ ...getCachedPreferences(), ...patch }),
        });
        dashboard3dControls.hydrate(preferences);
        window.AchievementsDashboard3D?.configure({ ...preferences, ...dashboard3dControls.read() });
        const checkbox = document.getElementById("settings-dashboard3dEffectsCheckbox");
        if (checkbox) checkbox.checked = value === true;
      }

      let appliedSettingsCompactMode;
      function applyCreateManualConfigVisibility(value) {
        const visible = value === true;
        document.documentElement.dataset.showCreateManualConfig = String(visible);
        const checkbox = document.getElementById("settings-showCreateManualConfigCheckbox");
        if (checkbox) checkbox.checked = visible;
      }

      function applySettingsCompactMode(value) {
        const compact = value !== false;
        const checkbox = document.getElementById("settings-compactModeCheckbox");
        if (checkbox) checkbox.checked = compact;
        if (appliedSettingsCompactMode === compact) return;
        appliedSettingsCompactMode = compact;
        const menu = document.getElementById("settingsMenu");
        if (!menu) return;
        menu.dataset.compactMode = String(compact);
        const activeSection = document.activeElement?.closest("details.settings-disclosure");
        // Only Settings option sections; Documentation and editor subgroups
        // retain their own navigation and disclosure behavior.
        menu.querySelectorAll("details.settings-disclosure").forEach((section) => {
          section.open = !compact;
        });
        if (compact && activeSection) {
          activeSection.querySelector(":scope > summary")?.focus({ preventScroll: true });
        }
        menu.dispatchEvent(new Event("settings-compact-mode-changed"));
      }

      async function refreshPreferencesCache() {
        try {
          await loadPreferencesCached();
        } catch (err) {
          console.warn(
            tUi(
              "log.preferencesCacheRefreshFailed",
              "Failed to refresh preferences cache:",
            ),
            err,
          );
        }
      }
      async function maybeRequestPlatinum(
        configMeta,
        achievementsList,
        savedAchievementsObj,
      ) {
        if (!configMeta) return { triggered: false };
        if (configMeta.native_platinum === true) return { triggered: false };
        if (configMeta.platinum === true) return { triggered: false }; // already flagged, skip
        const realAchievements = Array.isArray(achievementsList) ? achievementsList.filter(entry => entry.synthetic_platinum !== true) : [];
        const total = Array.isArray(achievementsList)
          ? realAchievements.length
          : 0;
        if (!total) return { triggered: false };
        const saved = savedAchievementsObj?.achievements || {};
        const earned = realAchievements.filter(entry => saved[entry.name]?.earned).length;
        if (earned !== total) return { triggered: false };
        const hasManualEarned = Object.values(saved).some(
          (x) => x?.earned && x?.manual === true,
        );
        if (hasManualEarned) return { triggered: false };

        window.__platinumManualPending =
          window.__platinumManualPending || new Set();
        const key =
          configMeta.name ||
          configMeta.configName ||
          configMeta.appid ||
          configMeta.appId ||
          "";
        if (!key || window.__platinumManualPending.has(key))
          return { triggered: false };
        window.__platinumManualPending.add(key);

        const payload = {
          configName: configMeta.name || configMeta.configName || "",
          appid: configMeta.appid || configMeta.appId || null,
          savePath: configMeta.save_path || configMeta.savePath || null,
          configPath: configMeta.config_path || configMeta.configPath || null,
          suppressNotify: false,
        };

        try {
          let invoked = false;
          if (window.api?.requestPlatinumManual) {
            invoked = true;
            await window.api.requestPlatinumManual(payload);
          } else if (window.electron?.ipcRenderer?.invoke) {
            invoked = true;
            await window.electron.ipcRenderer.invoke(
              "platinum:manual",
              payload,
            );
          }
          return { triggered: invoked };
        } catch (err) {
          console.warn(
            tUi(
              "log.manualPlatinumTriggerFailed",
              "Failed to trigger manual platinum:",
            ),
            err,
          );
          return { triggered: false };
        } finally {
          window.__platinumManualPending.delete(key);
        }
      }

      if (!window.__savePrefsPatched && window.api?.savePreferences) {
        window.__savePrefsPatched = true;
        const originalSavePreferences = window.api.savePreferences;
        window.api.savePreferences = async (prefs) => {
          const current = getCachedPreferences();
          const pending = { ...(prefs || {}) };
          Object.keys(pending).forEach((key) => {
            if (deepEqual(pending[key], current[key])) {
              delete pending[key];
            }
          });
          if (!Object.keys(pending).length) return current;
          const result = await originalSavePreferences(pending);
          try {
            const merged =
              result && typeof result === "object"
                ? { ...result }
                : {
                    ...current,
                    ...pending,
                  };
            delete merged.steamApiKeyMasked;
            window.__preferencesCache = merged;
            if (Object.prototype.hasOwnProperty.call(pending, "overlayOpacity")) hydrateOverlayOpacity(merged.overlayOpacity);
            if (Object.prototype.hasOwnProperty.call(pending, "overlayBackgroundTransparency")) hydrateOverlayBackgroundTransparency(merged.overlayBackgroundTransparency);
            if (Object.keys(window.DashboardExperienceSettings.defaults)
                .some(key => Object.prototype.hasOwnProperty.call(pending, key))) {
              window.DashboardExperience?.hydrate(merged);
            }
            if (["dashboard3dEffects", ...Object.keys(window.Dashboard3DSettings.defaults)]
                .some(key => Object.prototype.hasOwnProperty.call(pending, key))) {
              applyDashboard3dEffects(merged.dashboard3dEffects);
            }
            if (Object.prototype.hasOwnProperty.call(pending, "showCreateManualConfig")) {
              applyCreateManualConfigVisibility(merged.showCreateManualConfig);
            }
            if (Object.prototype.hasOwnProperty.call(pending, "settingsCompactMode")) {
              applySettingsCompactMode(pending.settingsCompactMode);
            }
            if (Object.prototype.hasOwnProperty.call(pending, "appTheme")) {
              applyAppTheme(pending.appTheme);
            }
            if (
              Object.prototype.hasOwnProperty.call(
                pending,
                "disableHardwareAcceleration",
              )
            ) {
              applyHardwareAccelerationPreference(
                pending.disableHardwareAcceleration,
              );
            }
          } catch (err) {
            console.warn(
              tUi(
                "log.preferencesCacheUpdateFailed",
                "Failed to update preferences cache:",
              ),
              err,
            );
          }
          return result;
        };
      }

      if (!window.__appThemeEventBound && window.api?.on) {
        window.__appThemeEventBound = true;
        window.api.on("tray:theme-changed", (data) => {
          if (data && Object.prototype.hasOwnProperty.call(data, "appTheme")) {
            if (Array.isArray(data.themes)) {
              registerAppThemePayload({
                folder: data.themesFolder,
                themes: data.themes,
              });
              populateAppThemeSelect(data.appTheme);
            }
            window.__preferencesCache = { ...(getCachedPreferences() || {}), appTheme: data.appTheme };
            applyAppTheme(data.appTheme);
          }
        });
      }

      function patchApiWithCacheRefresh(target, method) {
        if (!target || typeof target[method] !== "function") return;
        const flag = `__prefsCacheWrapped_${method}`;
        if (target[flag]) return;
        const original = target[method];
        target[method] = async (...args) => {
          const result = await original(...args);
          await refreshPreferencesCache();
          return result;
        };
        target[flag] = true;
      }

      patchApiWithCacheRefresh(window.api, "blacklistConfig");
      patchApiWithCacheRefresh(window.api, "resetBlacklist");
      patchApiWithCacheRefresh(window.api, "getBlacklist");
      if (window.folders) {
        ["add", "remove", "block", "unblock", "rescan"].forEach((method) =>
          patchApiWithCacheRefresh(window.folders, method),
        );
      }

      //Start with Windows
      async function handleStartWithWindowsToggle(enabled) {
        const checkbox = document.getElementById(
          "settings-startWindowsCheckbox",
        );
        try {
          await window.api.setStartWithWindows(enabled);
          await window.api.savePreferences({ startWithWindows: enabled });
        } catch (err) {
          if (checkbox) checkbox.checked = !enabled;
          alert(
            tUi(
              "alert.autoStartUpdateFailed",
              "Failed to update auto-start setting. Please run as administrator.",
            ),
          );
        }
      }
