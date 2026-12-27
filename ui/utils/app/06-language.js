
      const languageSelect = document.getElementById("languageSelect");
      const appLanguageSelect = document.getElementById("appLanguageSelect");
      const globalAchievementLanguageSelect = document.getElementById(
        "globalAchievementLanguageSelect",
      );
      const configAchievementLanguageControl = document.getElementById(
        "configAchievementLanguageControl",
      );
      const appThemeSelect = document.getElementById("appThemeSelect");
      let uiLanguage = "english";
      let achievementLanguageManual = false;
      let syncingAchievementLanguage = false;
      let globalAchievementLanguage = "english";
      const ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE = "__global__";

      const normalizeLangValue = (value) => {
        const raw = String(value || "").trim();
        if (!raw) return "english";
        return raw === "LATAM" ? "latam" : raw.toLowerCase();
      };

      const syncAppLanguageOptions = () => {
        if (!languageSelect) return;
        const sourceOptions = Array.from(languageSelect.options || []).filter(
          (option) => option.value !== ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE,
        );
        if (appLanguageSelect) {
          appLanguageSelect.replaceChildren(
            ...sourceOptions.map((option) => option.cloneNode(true)),
          );
        }
        if (globalAchievementLanguageSelect) {
          globalAchievementLanguageSelect.replaceChildren(
            ...sourceOptions.map((option) => option.cloneNode(true)),
          );
        }
      };

      function setConfigAchievementLanguageVisibility(visible) {
        configAchievementLanguageControl?.classList.toggle("hidden", !visible);
      }

      function getGlobalAchievementLanguage() {
        return normalizeLangValue(globalAchievementLanguage || "english");
      }

      function getAchievementLanguageOverride(config) {
        const candidate = normalizeLangValue(config?.language || "");
        if (
          !config?.language ||
          candidate === ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE
        ) {
          return "";
        }
        return Array.from(languageSelect?.options || []).some(
          (option) =>
            option.value !== ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE &&
            normalizeLangValue(option.value) === candidate,
        )
          ? candidate
          : "";
      }

      function refreshGlobalAchievementLanguageOption(show) {
        if (!languageSelect) return null;
        let option = languageSelect.querySelector(
          `option[value="${ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE}"]`,
        );
        if (!show) {
          option?.remove();
          return null;
        }
        if (!option) {
          option = document.createElement("option");
          option.value = ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE;
          languageSelect.insertBefore(option, languageSelect.firstChild);
        }
        const globalLang = getGlobalAchievementLanguage();
        const globalLanguageOption = Array.from(languageSelect.options).find(
          (entry) => normalizeLangValue(entry.value) === globalLang,
        );
        const fallbackLabel = tUi(
          "option.languageSelect.__global__",
          "Use Global Default",
        );
        const languageLabel = String(
          globalLanguageOption?.textContent || globalLang,
        ).trim();
        option.textContent = `${fallbackLabel} (${languageLabel})`;
        return option;
      }

      function getCurrentAchievementLanguage() {
        const selectedValue = languageSelect?.value || "";
        if (
          !selectedValue ||
          selectedValue === ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE
        ) {
          return getGlobalAchievementLanguage();
        }
        return normalizeLangValue(selectedValue);
      }

      function resolveAchievementLanguageForConfigData(config) {
        return (
          getAchievementLanguageOverride(config) ||
          getGlobalAchievementLanguage()
        );
      }

      function syncRecompProfileControl(configName, config) {
        const container = document.getElementById("x360RecompProfileControl");
        const select = document.getElementById("x360RecompProfileSelect");
        const sourceStatus = document.getElementById("x360RecompProgressStatus");
        const visible = config?.platform === "x360recomp";
        // Pending directories discover a profile; they are not player choices.
        // Keep genuine named profiles (including re:Blue's default profile).
        const profiles = visible && config.x360_recomp_progress_confirmed !== false ? Object.keys(config.x360_recomp_profiles || {}).filter((profile) =>
          !["pending", "tsv-directory"].includes(config.x360_recomp_progress?.[profile]?.format)) : [];
        const hasProfileChoice = profiles.length > 1;
        container?.classList.toggle("hidden", !hasProfileChoice);
        const descriptor = config?.x360_recomp_progress?.[config?.x360_recomp_profile || "default"];
        const pending = visible && (config.x360_recomp_progress_confirmed === false || descriptor?.format === "pending" || !descriptor && config?.x360_recomp_progress_pending === true);
        sourceStatus?.classList.toggle("hidden", !pending);
        if (sourceStatus && pending) {
          const unavailable = (descriptor?.reason || config.x360_recomp_progress_reason) === "port-does-not-persist";
          const key = unavailable ? "main.generation.progress.unlockSourceUnavailable" : "main.generation.progress.waitingUnlockSource";
          sourceStatus.setAttribute("data-i18n", key);
          sourceStatus.textContent = tUi(key, unavailable
            ? "Config ready; this port does not save achievement unlocks." : "Config ready; waiting for an unlock source.");
        }
        if (!select) return;
        select.replaceChildren();
        select.disabled = !hasProfileChoice;
        select.dataset.configName = hasProfileChoice ? configName : "";
        if (!visible) return;
        for (const profile of profiles) {
          const option = document.createElement("option"); option.value = option.textContent = profile; select.append(option);
        }
        select.value = profiles.includes(config.x360_recomp_profile) ? config.x360_recomp_profile : profiles[0] || "";
      }
      document.getElementById("x360RecompProfileSelect")?.addEventListener("change", async (event) => {
        const select = event.currentTarget, name = select.dataset.configName;
        if (!name) return;
        select.disabled = true;
        try { await window.api.setX360RecompProfile(name, select.value); }
        catch (error) { console.error("Recomp profile update failed", error); }
        finally {
          try {
            const config = await window.api.getConfigByName(name);
            if (document.getElementById("configList")?.value === name) syncRecompProfileControl(name, config);
          } catch (error) { console.error("Recomp profile refresh failed", error); }
          finally { select.disabled = !select.dataset.configName; }
        }
      });

      async function syncAchievementLanguageForConfig(
        configName,
        config = null,
      ) {
        const safeName = String(configName || "").trim();
        if (!safeName) {
          syncRecompProfileControl("", null);
          setConfigAchievementLanguageVisibility(false);
          refreshGlobalAchievementLanguageOption(false);
          syncingAchievementLanguage = true;
          if (languageSelect) {
            languageSelect.value = getGlobalAchievementLanguage();
          }
          syncingAchievementLanguage = false;
          return getGlobalAchievementLanguage();
        }

        let resolvedConfig = config;
        if (!resolvedConfig && window.api?.getConfigByName) {
          resolvedConfig = await window.api.getConfigByName(safeName);
        }
        if (document.getElementById("configList")?.value !== safeName) {
          return getCurrentAchievementLanguage();
        }
        syncRecompProfileControl(safeName, resolvedConfig);
        const override = getAchievementLanguageOverride(resolvedConfig);
        setConfigAchievementLanguageVisibility(true);
        refreshGlobalAchievementLanguageOption(true);
        syncingAchievementLanguage = true;
        if (languageSelect) {
          languageSelect.value = override || ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE;
        }
        syncingAchievementLanguage = false;
        return override || getGlobalAchievementLanguage();
      }

      const SCHEMA_LANG_PREF_KEY = "schemaLanguages";

      function getSchemaLanguageCatalogFromLanguageSelect() {
        if (!languageSelect) return [];
        return Array.from(languageSelect.options || [])
          .filter((opt) => opt?.value !== ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE)
          .map((opt) => ({
            value: normalizeLangValue(opt?.value || ""),
            label: String(opt?.textContent || opt?.value || "").trim(),
          }))
          .filter((entry) => entry.value && entry.label);
      }

      function normalizeSchemaLanguageSelection(selection, catalog = null) {
        const source = Array.isArray(selection) ? selection : [];
        const items = Array.isArray(catalog)
          ? catalog
          : getSchemaLanguageCatalogFromLanguageSelect();
        const allowed = new Set(items.map((entry) => entry.value));
        const out = [];
        const seen = new Set();
        for (const lang of source) {
          const token = normalizeLangValue(lang);
          if (!token || !allowed.has(token) || seen.has(token)) continue;
          seen.add(token);
          out.push(token);
        }
        return out;
      }

      function getSchemaLanguageRequiredFallback(items = null) {
        const catalog = Array.isArray(items)
          ? items
          : getSchemaLanguageCatalogFromLanguageSelect();
        if (!catalog.length) return [];
        const english = catalog.find((entry) => entry.value === "english");
        if (english?.value) return [english.value];
        return [catalog[0].value];
      }

      function getSchemaLanguageSelectionFromPrefs(
        prefs = getCachedPreferences(),
        catalog = null,
      ) {
        const items = Array.isArray(catalog)
          ? catalog
          : getSchemaLanguageCatalogFromLanguageSelect();
        const selected = normalizeSchemaLanguageSelection(
          prefs?.[SCHEMA_LANG_PREF_KEY],
          items,
        );
        if (selected.length) return selected;
        if (
          prefs &&
          Object.prototype.hasOwnProperty.call(prefs, SCHEMA_LANG_PREF_KEY)
        ) {
          return getSchemaLanguageRequiredFallback(items);
        }
        return items.map((entry) => entry.value);
      }

      function getSchemaLanguageSelectionFromUi(catalog = null) {
        const listEl = document.getElementById("settings-schemaLanguagesList");
        const items = Array.isArray(catalog)
          ? catalog
          : getSchemaLanguageCatalogFromLanguageSelect();
        if (!listEl) {
          return getSchemaLanguageSelectionFromPrefs(
            getCachedPreferences(),
            items,
          );
        }
        const selected = Array.from(
          listEl.querySelectorAll(
            'input[type="checkbox"][data-schema-lang]:checked',
          ),
        )
          .map((input) => normalizeLangValue(input?.value || ""))
          .filter(Boolean);
        const normalized = normalizeSchemaLanguageSelection(selected, items);
        if (normalized.length) return normalized;
        return getSchemaLanguageRequiredFallback(items);
      }

      function applySchemaLanguageSelectionToUi(
        selectedLanguages = [],
        catalog = null,
      ) {
        const listEl = document.getElementById("settings-schemaLanguagesList");
        if (!listEl) return [];
        const items = Array.isArray(catalog)
          ? catalog
          : getSchemaLanguageCatalogFromLanguageSelect();
        const normalized = normalizeSchemaLanguageSelection(
          selectedLanguages,
          items,
        );
        const fallback = getSchemaLanguageRequiredFallback(items);
        const effective = normalized.length ? normalized : fallback;
        const selectedSet = new Set(effective);
        for (const input of listEl.querySelectorAll(
          'input[type="checkbox"][data-schema-lang]',
        )) {
          const key = normalizeLangValue(input?.value || "");
          input.checked = selectedSet.has(key);
        }
        return effective;
      }

      function renderSchemaLanguageSelection(prefs = getCachedPreferences()) {
        const listEl = document.getElementById("settings-schemaLanguagesList");
        if (!listEl) return;
        const items = getSchemaLanguageCatalogFromLanguageSelect();
        if (!items.length) {
          if (listEl.children.length) listEl.innerHTML = "";
          delete listEl.dataset.dsCatalogSig;
          return;
        }
        const selectedSet = new Set(
          getSchemaLanguageSelectionFromPrefs(prefs, items),
        );
        const catalogSig = items.map((entry) => `${entry.value}:${entry.label}`).join("\u001f");
        if (listEl.dataset.dsCatalogSig === catalogSig && listEl.children.length === items.length) {
          for (const cb of listEl.querySelectorAll('input[type="checkbox"][data-schema-lang]')) {
            const shouldCheck = selectedSet.has(cb.value);
            if (cb.checked !== shouldCheck) cb.checked = shouldCheck;
          }
          return;
        }
        const frag = document.createDocumentFragment();
        for (const entry of items) {
          const row = document.createElement("label");
          row.className = "checkbox-control";
          row.style.marginBottom = "6px";
          row.style.display = "flex";
          row.style.alignItems = "center";
          row.style.gap = "8px";

          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.value = entry.value;
          cb.checked = selectedSet.has(entry.value);
          cb.setAttribute("data-schema-lang", entry.value);

          const text = document.createElement("span");
          text.textContent = entry.label;

          row.append(cb, text);
          frag.appendChild(row);
        }
        listEl.replaceChildren(frag);
        listEl.dataset.dsCatalogSig = catalogSig;
      }

      async function saveSchemaLanguageSelectionFromUi() {
        const selected = getSchemaLanguageSelectionFromUi();
        await window.api.savePreferences({
          [SCHEMA_LANG_PREF_KEY]: selected,
        });
        await loadPreferencesCached().catch(() => {});
      }

      function bindSchemaLanguageSelectionEvents() {
        const listEl = document.getElementById("settings-schemaLanguagesList");
        if (!listEl || listEl.dataset.bound === "1") return;
        listEl.addEventListener("change", async (event) => {
          const target = event.target;
          if (!(target instanceof HTMLInputElement)) return;
          if (target.type !== "checkbox") return;
          if (!target.hasAttribute("data-schema-lang")) return;
          const selected = getSchemaLanguageSelectionFromUi();
          if (!selected.length) {
            target.checked = true;
            return;
          }
          await saveSchemaLanguageSelectionFromUi();
        });
        listEl.dataset.bound = "1";

        const selectAllBtn = document.getElementById(
          "settings-schemaLanguagesSelectAllBtn",
        );
        if (selectAllBtn && selectAllBtn.dataset.bound !== "1") {
          selectAllBtn.addEventListener("click", async () => {
            const items = getSchemaLanguageCatalogFromLanguageSelect();
            applySchemaLanguageSelectionToUi(
              items.map((entry) => entry.value),
              items,
            );
            await saveSchemaLanguageSelectionFromUi();
          });
          selectAllBtn.dataset.bound = "1";
        }

        const deselectAllBtn = document.getElementById(
          "settings-schemaLanguagesDeselectAllBtn",
        );
        if (deselectAllBtn && deselectAllBtn.dataset.bound !== "1") {
          deselectAllBtn.addEventListener("click", async () => {
            const items = getSchemaLanguageCatalogFromLanguageSelect();
            applySchemaLanguageSelectionToUi([], items);
            await saveSchemaLanguageSelectionFromUi();
          });
          deselectAllBtn.dataset.bound = "1";
        }
      }

      let cachedAppVersion = "";

      async function openSettingsExternalUrl(url) {
        if (!url) return;
        try {
          if (window.api?.openExternalUrl) {
            const result = await window.api.openExternalUrl(url);
            if (!result?.success) {
              throw new Error(result?.error || "open-external-failed");
            }
          } else {
            window.open(url, "_blank", "noopener");
          }
        } catch (err) {
          console.error("settings external link open failed:", err);
          showNotification(
            tUi(
              "settings.externalLinkOpenFailed",
              "Could not open external link.",
            ),
            "#f44336",
          );
        }
      }

      function bindSettingsProjectLinks() {
        const enablerBtn = document.getElementById("settingsAchievementEnabler");
        if (enablerBtn && enablerBtn.dataset.bound !== "1") {
          enablerBtn.dataset.bound = "1";
          enablerBtn.addEventListener("click", async () => {
            try {
              if (!window.AchievementEnablerPanel) {
                await window.loadUiModule("utils/achievement-enabler/panel.js");
              }
              await window.AchievementEnablerPanel.open();
            } catch (error) {
              showNotification(`${tUi("enabler.error", "Error")}: ${error.message}`, "#d9534f");
            }
          });
        }
      }

      function refreshSettingsVersionText() {
        const el = document.getElementById("settingsVersion");
        if (!el) return;
        if (!cachedAppVersion) {
          el.textContent = "";
          return;
        }
        const label = tUi("settings.versionLabel", "Version");
        el.textContent = `${label} ${cachedAppVersion}`;
        el.title = `${label} ${cachedAppVersion}`;
        el.setAttribute("aria-label", `${label} ${cachedAppVersion}`);
      }

      async function loadAppVersionLabel() {
        try {
          const version = await window.api?.getAppVersion?.();
          const raw = typeof version === "string" ? version.trim() : "";
          cachedAppVersion = raw.replace(/^(\d+\.\d+)\.0$/, "$1");
        } catch {
          cachedAppVersion = "";
        }
        refreshSettingsVersionText();
      }

      async function applyUiLanguage(lang) {
        const prevLang = uiLanguage;
        const previousAchievementLanguageValue = languageSelect?.value || "";
        uiLanguage = normalizeLangValue(lang);
        if (
          window.i18nUi &&
          typeof window.i18nUi.setUiLanguage === "function"
        ) {
          await window.i18nUi.setUiLanguage(uiLanguage);
          window.DashboardExperience?.localize();
          window.AchievementEnablerPanel?.refreshAppearance();
          window.AchievementMediaViewer?.refresh();
          window.__refreshNotificationTimingLabels?.();
        }
        setOptionsPanelExpanded(
          !document.getElementById("configColumns")?.hidden,
        );
        const activeConfigName = document.getElementById("configList")?.value;
        if (activeConfigName) {
          updateBlacklistButtonState(
            lastSelectedConfigMeta ||
              configMetaIndex.get(activeConfigName) ||
              null,
          );
        }
        refreshCustomisationEditorsText();
        refreshTrophyModeThresholdControls();
        syncAppLanguageOptions();
        refreshGlobalAchievementLanguageOption(
          !!document.getElementById("configList")?.value,
        );
        if (
          languageSelect &&
          Array.from(languageSelect.options || []).some(
            (option) => option.value === previousAchievementLanguageValue,
          )
        ) {
          languageSelect.value = previousAchievementLanguageValue;
        }
        await syncSteamOfficialAccountDropdown(getCachedPreferences());
        await syncXboxPcStatus();
        await syncRetroAchievementsStatus();
        if (appLanguageSelect) appLanguageSelect.value = uiLanguage;
        if (globalAchievementLanguageSelect) {
          globalAchievementLanguageSelect.value =
            getGlobalAchievementLanguage();
        }
        refreshAppThemeText();
        renderSchemaLanguageSelection(getCachedPreferences());
        bindSchemaLanguageSelectionEvents();
        bindSettingsProjectLinks();
        refreshSettingsLogsText();
        refreshSettingsStatsText();
        window.refreshDashboardCollectionLabels?.();
        if (typeof updateSortIconsUI === "function") {
          updateSortIconsUI();
        }
        if (typeof updateAchievementsToolbarUi === "function") {
          updateAchievementsToolbarUi();
        }
        if (typeof window.refreshFoldersList === "function") {
          window.refreshFoldersList();
        }
        if (typeof window.refreshBlacklistList === "function") {
          window.refreshBlacklistList();
        }
        if (typeof window.refreshShortcutLabel === "function") {
          window.refreshShortcutLabel();
        }
        if (
          typeof window.refreshOverlayControllerShortcutLabel === "function"
        ) {
          window.refreshOverlayControllerShortcutLabel();
        }
        if (
          typeof window.refreshOverlayControllerControlModeShortcutLabel ===
          "function"
        ) {
          window.refreshOverlayControllerControlModeShortcutLabel();
        }
        if (typeof window.refreshInteractShortcutLabel === "function") {
          window.refreshInteractShortcutLabel();
        }
        if (typeof window.refreshInteractShortcutInfo === "function") {
          window.refreshInteractShortcutInfo();
        }
        if (typeof window.refreshBootLoadingText === "function") {
          window.refreshBootLoadingText();
        }
        refreshSettingsVersionText();
        if (window.__dashboardOpen && typeof buildDashboard === "function") {
          await buildDashboard();
        }
        if (window.api?.refreshUILanguage && uiLanguage !== prevLang) {
          const configName = document.getElementById("configList")?.value;
          window.api.refreshUILanguage({
            uiLanguage,
            configName: configName || null,
          });
        }
      }

      async function applyAchievementLanguage(lang, opts = {}) {
        const configName = document.getElementById("configList")?.value || "";
        const forceGlobal = opts.scope === "global" || !configName;

        if (!forceGlobal) {
          const useGlobal = lang === ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE;
          const normalized = useGlobal ? "" : normalizeLangValue(lang);
          const result = await window.api.setConfigAchievementLanguage(
            configName,
            useGlobal ? null : normalized,
          );
          if (!result?.success) {
            showNotification(
              result?.error ||
                tUi(
                  "alert.configLoadFailed",
                  "Something went wrong updating the config.",
                ),
              "#f44336",
            );
            const currentConfig = await window.api.getConfigByName(configName);
            await syncAchievementLanguageForConfig(configName, currentConfig);
            return;
          }
          if (document.getElementById("configList")?.value !== configName) {
            return;
          }

          const cachedMeta = configMetaIndex.get(configName);
          if (cachedMeta) {
            if (useGlobal) delete cachedMeta.language;
            else cachedMeta.language = normalized;
          }
          if (lastSelectedConfigMeta) {
            if (useGlobal) delete lastSelectedConfigMeta.language;
            else lastSelectedConfigMeta.language = normalized;
          }

          refreshGlobalAchievementLanguageOption(true);
          syncingAchievementLanguage = true;
          if (languageSelect) {
            languageSelect.value = useGlobal
              ? ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE
              : normalized;
          }
          syncingAchievementLanguage = false;
          const effectiveLanguage = normalizeLangValue(
            result.effectiveLanguage ||
              (useGlobal ? getGlobalAchievementLanguage() : normalized),
          );
          window.api.refreshUILanguage({
            language: effectiveLanguage,
            languageScope: "config",
            configName,
            uiLanguage,
          });
          await buildMainAchievementsTable(configName, effectiveLanguage);
          return;
        }

        const normalized = normalizeLangValue(lang);
        const payload = { language: normalized };
        if (opts.manual === true) {
          payload.achievementLanguageManual = true;
          achievementLanguageManual = true;
        }
        globalAchievementLanguage = normalized;
        await window.api.savePreferences(payload);
        syncingAchievementLanguage = true;
        if (globalAchievementLanguageSelect) {
          globalAchievementLanguageSelect.value = normalized;
        }
        syncingAchievementLanguage = false;

        let effectiveLanguage = normalized;
        if (configName) {
          const currentConfig = await window.api.getConfigByName(configName);
          effectiveLanguage = await syncAchievementLanguageForConfig(
            configName,
            currentConfig,
          );
        } else {
          refreshGlobalAchievementLanguageOption(false);
          syncingAchievementLanguage = true;
          if (languageSelect) languageSelect.value = normalized;
          syncingAchievementLanguage = false;
        }
        window.api.refreshUILanguage({
          language: normalized,
          languageScope: "global",
          configName,
          uiLanguage,
        });
        if (configName) {
          await buildMainAchievementsTable(configName, effectiveLanguage);
        }
        localStorage.setItem("preferredLanguage", normalized);
      }

      if (appLanguageSelect) {
        appLanguageSelect.addEventListener("change", async (e) => {
          const selectedLang = normalizeLangValue(e.target.value);
          await window.api.savePreferences({ uiLanguage: selectedLang });
          await applyUiLanguage(selectedLang);
          if (!achievementLanguageManual) {
            await applyAchievementLanguage(selectedLang, {
              manual: false,
              scope: "global",
            });
          }
        });
      }

      if (appThemeSelect) {
        appThemeSelect.addEventListener("change", async (e) => {
          const selectedTheme = applyAppTheme(e.target.value);
          await window.api.savePreferences({ appTheme: selectedTheme });
        });
      }

      if (languageSelect) {
        languageSelect.addEventListener("change", async (e) => {
          if (syncingAchievementLanguage) return;
          if (!document.getElementById("configList")?.value) {
            await syncAchievementLanguageForConfig(null);
            return;
          }
          const selectedLang = normalizeLangValue(e.target.value);
          await applyAchievementLanguage(selectedLang, {
            manual: true,
            scope: "config",
          });
        });
      }

      if (globalAchievementLanguageSelect) {
        globalAchievementLanguageSelect.addEventListener(
          "change",
          async (e) => {
            if (syncingAchievementLanguage) return;
            const selectedLang = normalizeLangValue(e.target.value);
            await applyAchievementLanguage(selectedLang, {
              manual: true,
              scope: "global",
            });
          },
        );
      }
      function getLocalizedText(obj, lang = "english") {
        if (!obj) return "";
        if (typeof obj === "string") return obj;
        return obj[lang] || obj["english"] || "";
      }
