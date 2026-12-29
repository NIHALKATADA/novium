      function openNotificationCustomisationEditor() {
        const invoke = (render) => Promise.resolve().then(() => render());
        if (typeof window.renderNotificationCustomisationEditor === "function") {
          return invoke(window.renderNotificationCustomisationEditor);
        }
        return window
          .loadNotificationCustomisationEditor()
          .then((render) => invoke(render))
          .catch((error) => {
            console.error(
              "Notification customisation editor load failed:",
              error,
            );
            showNotification(
              tUi(
                "settings.notificationCustomisation.loadFailed",
                "Could not load the notification customisation editor.",
              ),
              "#f44336",
            );
          });
      }

      // Theme customisation editor is mounted lazily when the Customisation tab opens.

      // Tab switching
      document.querySelectorAll(".settings-tab").forEach((tab) => {
        tab.addEventListener("click", () => {
          clearSettingsSearch({ skipTitleReset: true });
          // Remove active class from all tabs
          document.querySelectorAll(".settings-tab").forEach((t) => {
            t.classList.remove("active");
            if (t.getAttribute("role") === "tab") {
              t.setAttribute("aria-selected", "false");
            }
          });
          document.querySelectorAll(".tab-content").forEach((c) => {
            c.classList.remove("active");
            c.setAttribute("hidden", "");
          });

          // Add active class to clicked tab and corresponding content
          tab.classList.add("active");
          if (tab.getAttribute("role") === "tab") {
            tab.setAttribute("aria-selected", "true");
          }
          const tabId = tab.getAttribute("data-tab");
          const paneTitleEl = document.getElementById("settingsPaneTitle");
          if (paneTitleEl) {
            paneTitleEl.textContent = String(tab.textContent || "").trim();
          }
          if (tabId === "platformGuide") ensureShortcutsTabContent();
          if (tabId !== "logs") deactivateSettingsLogs();
          const tabContent = document.getElementById(tabId + "Tab");
          if (tabContent) {
            tabContent.classList.add("active");
            tabContent.removeAttribute("hidden");
          }
          if (tabId === "customisation") {
            void renderThemeCustomisationEditor();
            void openNotificationCustomisationEditor();
          } else if (tabId === "notification") {
            void openNotificationCustomisationEditor();
          }

          // Enter section mode after switching tabs
          window.settingsEnterSectionMode();

          if (tabId === "advanced") {
            setTimeout(() => {
              void syncEpicOfficialAccountStatus();
            }, 0);
          } else if (tabId === "logs") {
            void activateSettingsLogs();
          } else if (tabId === "backupRestore") {
            void refreshSaveBackupSettingsPanel();
            void refreshMobileSyncSettingsPanel();
          }
        });
      });

      // Achievement test button in settings
      document
        .getElementById("settings-testAchievementBtn")
        .addEventListener("click", async function () {
          await notificationTimingLoads.get("main");
          const preset =
            document.getElementById("settings-presetDropdown").value ||
            "default";
          const position = document.getElementById(
            "settings-positionDropdown",
          ).value;
          const sound = document.getElementById("settings-soundSelect").value;
          const useSanPreset =
            document.getElementById("settings-useSanPresetCheckbox")
              ?.checked === true;
          const sanPreset =
            document.getElementById("settings-sanPresetDropdown")?.value || "";
          const scale = parseFloat(
            document.getElementById("settings-scaleSlider").value,
          );

          stopUiAudioPlayback();
          window.api.showTestNotification({
            ...readNotificationPlacementControls("main"),
            preset,
            position,
            sound,
            useSanPreset,
            sanPreset,
            scale,
            notificationDuration: Number(document.getElementById("settings-durationSlider")?.value || 0),
            testPreset: true,
            previewState: "normal",
            showRarityPercentage: false,
          });
        });

      document
        .getElementById("settings-testPlaytimeNotificationBtn")
        .addEventListener("click", async function () {
          await notificationTimingLoads.get("playtime");
          window.api.showTestPlaytimeNotification(readNotificationPlacementControls("playtime"));
        });

      document
        .getElementById("settings-testProgressNotificationBtn")
        .addEventListener("click", async function () {
          await notificationTimingLoads.get("progress");
          const position =
            document.getElementById("settings-progressPositionDropdown")
              ?.value || "bottom-left";
          window.api.showTestProgressNotification({
            position,
            progressPreset: document.getElementById("settings-progressPresetDropdown")?.value || "",
            notificationMethod: document.getElementById("settings-progressNotificationMethodDropdown")?.value || "animated",
            scale: Number(document.getElementById("settings-progressScaleSlider")?.value) || 1,
            notificationDuration: Number(document.getElementById("settings-progressDurationSlider")?.value) || 0,
            ...readNotificationPlacementControls("progress"),
          });
        });

      document
        .getElementById("settings-testRareNotificationBtn")
        .addEventListener("click", async function () {
          await notificationTimingLoads.get("rare");
          const preset =
            document.getElementById("settings-rarePresetDropdown")?.value ||
            "default";
          const position =
            document.getElementById("settings-rarePositionDropdown")?.value ||
            "center-bottom";
          const sound =
            document.getElementById("settings-rareSoundSelect")?.value ||
            "mute";
          const useSanPreset =
            document.getElementById("settings-useSanPresetCheckbox")
              ?.checked === true;
          const sanPreset =
            document.getElementById("settings-rareSanPresetDropdown")?.value ||
            "";
          const scale = parseFloat(
            document.getElementById("settings-rareScaleSlider")?.value || 1,
          );

          stopUiAudioPlayback();
          window.api.showTestRareNotification({
            ...readNotificationPlacementControls("rare"),
            preset,
            position,
            sound,
            useSanPreset,
            sanPreset,
            scale,
            notificationDuration: Number(document.getElementById("settings-rareDurationSlider")?.value || 0),
          });
        });

      document
        .getElementById("settings-testPlatinumNotificationBtn")
        .addEventListener("click", async function () {
          await notificationTimingLoads.get("platinum");
          const preset =
            document.getElementById("settings-platinumPresetDropdown")?.value ||
            "default";
          const position =
            document.getElementById("settings-platinumPositionDropdown")
              ?.value || "center-bottom";
          const sound =
            document.getElementById("settings-platinumSoundSelect")?.value ||
            "mute";
          const useSanPreset =
            document.getElementById("settings-useSanPresetCheckbox")
              ?.checked === true;
          const sanPreset =
            document.getElementById("settings-platinumSanPresetDropdown")
              ?.value || "";
          const scale = parseFloat(
            document.getElementById("settings-platinumScaleSlider")?.value || 1,
          );

          stopUiAudioPlayback();
          window.api.showTestPlatinumNotification({
            ...readNotificationPlacementControls("platinum"),
            preset,
            position,
            sound,
            useSanPreset,
            sanPreset,
            scale,
            notificationDuration: Number(document.getElementById("settings-platinumDurationSlider")?.value || 0),
          });
        });

      function registerEmulatorNotificationSettings(setting) {
        const positionSelect = document.getElementById(setting.positionId);
        const presetSelect = document.getElementById(setting.presetId);
        const soundSelect = document.getElementById(setting.soundId);
        const sanPresetSelect = document.getElementById(setting.sanPresetId);
        const testButton = document.getElementById(setting.testButtonId);

        positionSelect?.addEventListener("change", (e) => {
          window.api.savePreferences({
            [getEmulatorPrefKey(setting, "Position")]: e.target.value,
          });
        });
        presetSelect?.addEventListener("change", (e) => {
          window.api.savePreferences({
            [getEmulatorPrefKey(setting, "Preset")]: e.target.value,
          });
        });
        soundSelect?.addEventListener("change", (e) => {
          window.api.savePreferences({
            [getEmulatorPrefKey(setting, "Sound")]: e.target.value,
          });
          playPreviewSound(e.target.value, setting.soundId);
        });
        sanPresetSelect?.addEventListener("change", (e) => {
          window.api.savePreferences({
            [getEmulatorPrefKey(setting, "SanPreset")]: e.target.value,
          });
        });
        testButton?.addEventListener("click", async () => {
          await notificationTimingLoads.get(setting.prefix);
          const useSanPreset =
            document.getElementById("settings-useSanPresetCheckbox")
              ?.checked === true;
          const scale = parseFloat(
            document.getElementById(`settings-${setting.prefix}ScaleSlider`)?.value || 1,
          );
          stopUiAudioPlayback();
          window.api.showTestEmulatorNotification({
            ...readNotificationPlacementControls(setting.prefix),
            platform: setting.platform,
            preset: presetSelect?.value || "default",
            position: positionSelect?.value || "center-bottom",
            sound: soundSelect?.value || "mute",
            useSanPreset,
            sanPreset: sanPresetSelect?.value || "",
            scale,
            notificationDuration: Number(document.getElementById(`settings-${setting.prefix}DurationSlider`)?.value || 0),
          });
        });
      }

      EMULATOR_NOTIFICATION_SETTINGS.forEach(
        registerEmulatorNotificationSettings,
      );

      const settingsSoundVolumeSlider = document.getElementById(
        "settings-soundVolumeSlider",
      );
      const settingsSoundVolumeValue = document.getElementById(
        "settings-soundVolumeValue",
      );
      const settingsSoundVolumeValueDisplay = document.getElementById(
        "settings-soundVolumeValueDisplay",
      );

      function updateSettingsScaleLabel() {
        updateNotificationTimingLabels(NOTIFICATION_TIMING_PROFILES.find((profile) => profile.key === "main"));
      }

      function updateNotificationTimingLabels(profile) {
        for (const field of ["scale", "duration"]) {
          const slider = notificationTimingControl(profile, field);
          if (!slider) continue;
          const value = Number(slider.value);
          const label = field === "scale" ? `${Math.round(value * 100)}%`
            : value > 0 ? `${value.toFixed(1)}s` : tUi("settings-durationValue", "Auto");
          for (const suffix of ["Value", "ValueDisplay"]) {
            const output = notificationTimingControl(profile, field, suffix);
            if (output) output.textContent = label;
          }
          const fill = (value - Number(slider.min)) / (Number(slider.max) - Number(slider.min)) * 100;
          slider.style.removeProperty("background");
          slider.style.setProperty("--ds-range-pct", `${Math.max(0, Math.min(100, fill)).toFixed(2)}%`);
        }
      }

      function syncNotificationTimingProfile(profile, prefs = getCachedPreferences(), resetToPreset = false) {
        const revision = (notificationTimingRevisions.get(profile.key) || 0) + 1;
        notificationTimingRevisions.set(profile.key, revision);
        const editRevisions = Object.fromEntries(["scale", "duration"].map((field) =>
          [field, notificationTimingEdits.get(`${profile.key}:${field}`) || 0]));
        const load = (async () => {
          const keys = { scale: `${profile.key}NotificationScale`, duration: `${profile.key}NotificationDuration` };
          const stored = {};
          for (const field of ["scale", "duration"]) {
            stored[field] = prefs[keys[field]] ?? (profile.key === "main" ? prefs[field === "scale" ? "notificationScale" : "notificationDuration"] : undefined);
          }
          const needsDefaults = resetToPreset || stored.scale == null || stored.duration == null;
          let layout = null;
          if (needsDefaults && profile.presetId) {
            const presetKey = profile.key === "main" ? "preset" : `${profile.key}Preset`;
            const sanKey = profile.key === "main" ? "sanPreset" : `${profile.key}SanPreset`;
            try {
              let progressStyle = null;
              if (profile.key === "progress") {
                if (!window.AchievementsProgress) {
                  await window.loadUiModule("utils/notification-progress.js");
                }
                progressStyle = window.AchievementsProgress.parseProgressPreset(
                  resetToPreset ? document.getElementById(profile.presetId)?.value : prefs.progressPreset,
                );
              }
              layout = progressStyle?.type === "default" ? null : await window.api.getNotificationPresetLayout(progressStyle ? {
                preset: progressStyle.preset || "default", useSanPreset: progressStyle.type === "san", sanPreset: progressStyle.sanPreset || "",
              } : {
                preset: resetToPreset ? document.getElementById(profile.presetId)?.value : prefs[presetKey] || prefs.preset || "default",
                useSanPreset: resetToPreset ? document.getElementById("settings-useSanPresetCheckbox")?.checked : prefs.useSanPreset === true,
                sanPreset: resetToPreset ? document.getElementById(profile.sanPresetId)?.value : prefs[sanKey] || "",
              });
            } catch (error) {
              console.error("Failed to load notification profile timing:", profile.key, error);
              return; // A transient load error must not persist invented preset defaults.
            }
          }
          if (notificationTimingRevisions.get(profile.key) !== revision) return;
          const patch = {};
          for (const field of ["scale", "duration"]) {
            const slider = notificationTimingControl(profile, field);
            if (!slider) continue;
            // Keep edits made while this preset's defaults were being loaded.
            if ((notificationTimingEdits.get(`${profile.key}:${field}`) || 0) !== editRevisions[field]) continue;
            const fallback = field === "scale" ? 1 : 0;
            const value = Number(resetToPreset ? layout?.[field] ?? fallback : stored[field] ?? layout?.[field] ?? fallback);
            const safeValue = Number.isFinite(value) && (field === "scale" ? value > 0 : value >= 0) ? value : fallback;
            slider.max = String(Math.max(field === "scale" ? 3.5 : 60, safeValue));
            slider.value = String(safeValue);
            slider.dataset.timingReady = "1";
            if (resetToPreset || prefs[keys[field]] == null) patch[keys[field]] = Number(slider.value);
          }
          updateNotificationTimingLabels(profile);
          if (profile.key === "main") {
            const hidden = document.getElementById("scaleSlider");
            hidden.max = notificationTimingControl(profile, "scale").max;
            hidden.value = notificationTimingControl(profile, "scale").value;
            updateScaleLabel();
          }
          refreshNativeWindowsNotificationControls();
          if (Object.keys(patch).length) await window.api.savePreferences(patch);
        })();
        notificationTimingLoads.set(profile.key, load);
        return load;
      }

      async function hydrateNotificationTimingPreferences(prefs = getCachedPreferences()) {
        await Promise.all(NOTIFICATION_TIMING_PROFILES.map((profile) => syncNotificationTimingProfile(profile, prefs)));
      }
      for (const profile of NOTIFICATION_TIMING_PROFILES) {
        for (const id of [profile.presetId, profile.sanPresetId].filter(Boolean)) {
          document.getElementById(id)?.addEventListener("change", () => {
            void syncNotificationTimingProfile(profile, getCachedPreferences(), true);
          });
        }
        for (const field of ["scale", "duration"]) {
          notificationTimingControl(profile, field)?.addEventListener("input", (event) => {
            const editKey = `${profile.key}:${field}`;
            notificationTimingEdits.set(editKey, (notificationTimingEdits.get(editKey) || 0) + 1);
            event.target.dataset.timingReady = "1";
            if (profile.key === "main" && field === "scale") {
              const hidden = document.getElementById("scaleSlider");
              hidden.max = event.target.max;
              hidden.value = event.target.value;
              updateScaleLabel();
            }
            updateNotificationTimingLabels(profile);
            window.api.savePreferences({ [`${profile.key}Notification${field[0].toUpperCase()}${field.slice(1)}`]: Number(event.target.value) });
          });
        }
      }
      document.getElementById("settings-useSanPresetCheckbox")?.addEventListener("change", () => {
        for (const profile of NOTIFICATION_TIMING_PROFILES.filter((item) => item.presetId && item.key !== "progress")) {
          void syncNotificationTimingProfile(profile, getCachedPreferences(), true);
        }
      });

      window.__refreshNotificationTimingLabels = () => {
        NOTIFICATION_TIMING_PROFILES.forEach(updateNotificationTimingLabels);
        notificationPlacementControls.refresh();
        void notificationMonitorControls.refresh();
      };

      function updateSettingsPlaytimeScaleLabel() {
        updateNotificationTimingLabels(NOTIFICATION_TIMING_PROFILES.find((profile) => profile.key === "playtime"));
      }

      function updateSettingsDurationLabel() {
        updateNotificationTimingLabels(NOTIFICATION_TIMING_PROFILES.find((profile) => profile.key === "main"));
      }

      function updateSettingsSoundVolumeLabel() {
        const value = parseInt(settingsSoundVolumeSlider.value, 10);
        const percent = Number.isFinite(value) ? value : 100;
        settingsSoundVolumeValue.textContent = `${percent}%`;
        settingsSoundVolumeValueDisplay.textContent = `${percent}%`;
        const percentage = Math.max(0, Math.min(100, Math.round((percent / 200) * 100)));
        settingsSoundVolumeSlider.style.removeProperty("background");
        settingsSoundVolumeSlider.style.setProperty("--ds-range-pct", `${percentage}%`);
      }

      updateSettingsDurationLabel();
      updateSettingsSoundVolumeLabel();
      updateSettingsPlaytimeScaleLabel();

      function renderSteamApiKeyStatus(masked) {
        const inputEl = document.getElementById("settings-steamApiKeyInput");
        if (!inputEl) return;

        if (masked) {
          inputEl.value = masked;
          inputEl.dataset.dsSaved = "1";
          inputEl.placeholder = tUi(
            "placeholder.settings-steamApiKeyInputSaved",
            "Enter your Steam Web API key",
          );
        } else {
          inputEl.value = "";
          inputEl.dataset.dsSaved = "0";
          inputEl.placeholder = tUi(
            "placeholder.settings-steamApiKeyInput",
            "No key saved. Enter your Steam Web API key",
          );
        }
      }

      function renderSteamApiKeyStatusFromPrefs(prefs) {
        renderSteamApiKeyStatus(prefs?.steamApiKeyMasked || "");
      }

      async function refreshSteamApiKeyStatus() {
        try {
          await loadPreferencesCached();
          renderSteamApiKeyStatusFromPrefs(getCachedPreferences());
        } catch (err) {
          console.error(
            tUi("log.steamApiKeyStatusError", "Steam API key status error:"),
            err,
          );
        }
      }

      settingsSoundVolumeSlider.addEventListener("input", () => {
        updateSettingsSoundVolumeLabel();
        window.api.savePreferences({
          soundVolume: settingsSoundVolumeSlider.value,
        });
        stopUiAudioPlayback();
      });

      settingsSoundVolumeSlider.addEventListener("change", () => {
        const sourceSelectId = activePreviewSelectId || "settings-soundSelect";
        const selectedSound =
          document.getElementById(sourceSelectId)?.value ||
          document.getElementById("settings-soundSelect")?.value;
        playPreviewSound(selectedSound, sourceSelectId);
      });

      // Save Settings without config
      document
        .getElementById("settings-disableProgressCheckbox")
        .addEventListener("change", async (e) => {
          const isChecked = e.target.checked;
          window.api.disableProgress(isChecked);
          await window.api.savePreferences({ disableProgress: isChecked });
        });

      document
        .getElementById("settings-disablePlaytimeCheckbox")
        .addEventListener("change", async (e) => {
          const on = e.target.checked;
          window.api.setDisablePlaytime(on);
          await window.api.savePreferences({ disablePlaytime: on });
        });

      document
        .getElementById("settings-disablePlatinumCheckbox")
        .addEventListener("change", async (e) => {
          await window.api.savePreferences({
            disablePlatinum: e.target.checked,
          });
        });

      document
        .getElementById("settings-showNotificationRarityPercentageCheckbox")
        .addEventListener("change", async (e) => {
          await window.api.savePreferences({
            showNotificationRarityPercentage: e.target.checked,
          });
        });

      document
        .getElementById("settings-enableTrophyModeCheckbox")
        .addEventListener("change", async (e) => {
          const trophyModeEnabled = e.target.checked === true;
          refreshTrophyModeNotificationControls(trophyModeEnabled);
          await window.api.savePreferences({ trophyModeEnabled });
          await refreshPreferencesCache();
          const activeConfig = String(
            document.getElementById("configList")?.value || "",
          ).trim();
          if (activeConfig) {
            await buildMainAchievementsTable(
              activeConfig,
              getCurrentAchievementLanguage(),
              { skipPlatinumCheck: true },
            ).catch(() => {});
          }
        });

      let trophyThresholdSaveQueue = Promise.resolve();
      let trophyThresholdRevision = 0;
      const readTrophyModeThresholdControls = () => TrophyMode.normalizeTrophyModeThresholds({
        trophyModeGoldThreshold: document.getElementById("settings-trophyModeGoldThreshold").value,
        trophyModeSilverThreshold: document.getElementById("settings-trophyModeSilverThreshold").value,
      });
      for (const id of ["settings-trophyModeGoldThreshold", "settings-trophyModeSilverThreshold"]) {
        const slider = document.getElementById(id);
        slider.addEventListener("input", () => {
          trophyThresholdRevision++;
          refreshTrophyModeThresholdControls(readTrophyModeThresholdControls());
        });
        slider.addEventListener("change", () => {
          const thresholds = readTrophyModeThresholdControls();
          const revision = ++trophyThresholdRevision;
          trophyThresholdSaveQueue = trophyThresholdSaveQueue.then(async () => {
            await window.api.savePreferences(thresholds);
            await refreshPreferencesCache();
            if (revision !== trophyThresholdRevision) return;
            refreshTrophyModeThresholdControls();
            const activeConfig = document.getElementById("configList")?.value;
            if (activeConfig) await buildMainAchievementsTable(
              activeConfig, getCurrentAchievementLanguage(), { skipPlatinumCheck: true },
            );
          }).catch(async (error) => {
            console.error("Trophy Mode threshold update failed", error);
            if (revision === trophyThresholdRevision) {
              await refreshPreferencesCache();
              refreshTrophyModeThresholdControls();
            }
          });
        });
      }

      document
        .getElementById("settings-positionDropdown")
        .addEventListener("change", (e) =>
          window.api.savePreferences({ position: e.target.value }),
        );

      document
        .getElementById("settings-rarePositionDropdown")
        .addEventListener("change", (e) => {
          const hidden = document.getElementById("rarePositionValue");
          if (hidden) hidden.value = e.target.value;
          window.api.savePreferences({ rarePosition: e.target.value });
        });

      document
        .getElementById("settings-platinumPositionDropdown")
        .addEventListener("change", (e) => {
          const hidden = document.getElementById("platinumPositionValue");
          if (hidden) hidden.value = e.target.value;
          window.api.savePreferences({ platinumPosition: e.target.value });
        });

      document
        .getElementById("settings-progressPositionDropdown")
        .addEventListener("change", (e) =>
          window.api.savePreferences({ progressPosition: e.target.value }),
        );

      document
        .getElementById("settings-progressNotificationMethodDropdown")
        .addEventListener("change", async (e) => {
          const progressNotificationMethod =
            normalizeProgressNotificationMethod(e.target.value);
          applyProgressNotificationMethodPreferences({
            progressNotificationMethod,
          });
          await window.api.savePreferences({ progressNotificationMethod });
        });

      document.getElementById("settings-progressPresetDropdown")?.addEventListener("change", async (event) => {
        await window.api.savePreferences({ progressPreset: event.target.value });
      });

      document
        .getElementById("settings-presetDropdown")
        .addEventListener("change", (e) =>
          window.api.savePreferences({ preset: e.target.value }),
        );

      document
        .getElementById("settings-rarePresetDropdown")
        .addEventListener("change", (e) => {
          const hidden = document.getElementById("rarePresetValue");
          if (hidden) hidden.value = e.target.value;
          window.api.savePreferences({ rarePreset: e.target.value });
        });

      document
        .getElementById("settings-platinumPresetDropdown")
        .addEventListener("change", (e) => {
          const hidden = document.getElementById("platinumPresetValue");
          if (hidden) hidden.value = e.target.value;
          window.api.savePreferences({ platinumPreset: e.target.value });
        });

      document
        .getElementById("settings-soundSelect")
        .addEventListener("change", (e) => {
          window.api.savePreferences({ sound: e.target.value });
          playPreviewSound(e.target.value, "settings-soundSelect");
        });

      document
        .getElementById("settings-useSanPresetCheckbox")
        ?.addEventListener("change", (e) => {
          window.api.savePreferences({
            useSanPreset: e.target.checked === true,
          });
        });

      document
        .getElementById("settings-sanPresetDropdown")
        ?.addEventListener("change", (e) => {
          window.api.savePreferences({ sanPreset: e.target.value });
        });

      document
        .getElementById("settings-rareSanPresetDropdown")
        ?.addEventListener("change", (e) => {
          window.api.savePreferences({ rareSanPreset: e.target.value });
        });

      document
        .getElementById("settings-platinumSanPresetDropdown")
        ?.addEventListener("change", (e) => {
          window.api.savePreferences({ platinumSanPreset: e.target.value });
        });

      document
        .getElementById("settings-rareSoundSelect")
        .addEventListener("change", (e) => {
          const hidden = document.getElementById("rareSoundValue");
          if (hidden) hidden.value = e.target.value;
          window.api.savePreferences({ rareSound: e.target.value });
          playPreviewSound(e.target.value, "settings-rareSoundSelect");
        });

      document
        .getElementById("settings-platinumSoundSelect")
        .addEventListener("change", (e) => {
          const hidden = document.getElementById("platinumSoundValue");
          if (hidden) hidden.value = e.target.value;
          window.api.savePreferences({ platinumSound: e.target.value });
          playPreviewSound(e.target.value, "settings-platinumSoundSelect");
        });

      // Function to sync values between main UI and settings menu
      function syncSettingsToModal(options = {}) {
        const prefs = getCachedPreferences() || {};
        window.OnScreenKeyboard?.hydrate(prefs);
        populateProgressPresetControl(prefs);
        applySettingsCompactMode(prefs.settingsCompactMode);
        applyCreateManualConfigVisibility(prefs.showCreateManualConfig);
        const minimizeToTrayOnPlayCheckbox = document.getElementById("settings-minimizeToTrayOnPlayCheckbox");
        if (minimizeToTrayOnPlayCheckbox) minimizeToTrayOnPlayCheckbox.checked = prefs.minimizeToTrayOnPlay === true;
        if (!options.skipAppTheme) applyAppTheme(prefs.appTheme);
        applyHardwareAccelerationPreference(prefs?.disableHardwareAcceleration);
        if (globalAchievementLanguageSelect) {
          globalAchievementLanguageSelect.value =
            getGlobalAchievementLanguage();
        }
        const syncSelectHtmlIfChanged = (target, sourceHtml) => {
          if (!target) return false;
          if (target.dataset.dsSyncedHtml === sourceHtml && target.options.length > 0) {
            return false;
          }
          target.innerHTML = sourceHtml;
          target.dataset.dsSyncedHtml = sourceHtml;
          return true;
        };

        // Copy preset options
        const mainPresetDropdown = document.getElementById("presetDropdown");
        const settingsPresetDropdown = document.getElementById(
          "settings-presetDropdown",
        );

        if (mainPresetDropdown && settingsPresetDropdown) {
          const selectMatchingOption = (select, wanted) => {
            if (!select || wanted == null || wanted === "") return false;
            const target = String(wanted);
            const targetLower = target.toLowerCase();
            const match =
              Array.from(select.options).find((opt) => opt.value === target) ||
              Array.from(select.options).find(
                (opt) => opt.value.toLowerCase() === targetLower,
              );
            if (!match) return false;
            if (select.value !== match.value) select.value = match.value;
            return true;
          };
          const mainPresetHtml = mainPresetDropdown.innerHTML;
          syncSelectHtmlIfChanged(settingsPresetDropdown, mainPresetHtml);
          const selectedPreset = prefs.preset || mainPresetDropdown.value;
          selectMatchingOption(settingsPresetDropdown, selectedPreset);
          const rarePresetDropdown = document.getElementById(
            "settings-rarePresetDropdown",
          );
          if (rarePresetDropdown) {
            syncSelectHtmlIfChanged(rarePresetDropdown, mainPresetHtml);
            if (
              !selectMatchingOption(
                rarePresetDropdown,
                prefs.rarePreset || rarePresetDropdown.value || "default",
              )
            ) {
              selectMatchingOption(rarePresetDropdown, "default");
            }
          }
          const platinumPresetDropdown = document.getElementById(
            "settings-platinumPresetDropdown",
          );
          if (platinumPresetDropdown) {
            syncSelectHtmlIfChanged(platinumPresetDropdown, mainPresetHtml);
            if (
              !selectMatchingOption(
                platinumPresetDropdown,
                prefs.platinumPreset || platinumPresetDropdown.value || "default",
              )
            ) {
              selectMatchingOption(platinumPresetDropdown, "default");
            }
          }
          for (const setting of EMULATOR_NOTIFICATION_SETTINGS) {
            const presetDropdown = document.getElementById(setting.presetId);
            if (!presetDropdown) continue;
            syncSelectHtmlIfChanged(presetDropdown, mainPresetHtml);
            if (
              !selectMatchingOption(
                presetDropdown,
                prefs[getEmulatorPrefKey(setting, "Preset")] ||
                  presetDropdown.value ||
                  "default",
              )
            ) {
              selectMatchingOption(presetDropdown, "default");
            }
          }
          refreshNativeWindowsNotificationControls();
        }

        // Copy sound options
        const mainSoundSelect = document.getElementById("soundSelect");
        const settingsSoundSelect = document.getElementById(
          "settings-soundSelect",
        );

        if (mainSoundSelect && settingsSoundSelect) {
          const mainSoundHtml = mainSoundSelect.innerHTML;
          syncSelectHtmlIfChanged(settingsSoundSelect, mainSoundHtml);
          const selectedSound = prefs.sound || mainSoundSelect.value;
          if (
            selectedSound &&
            Array.from(settingsSoundSelect.options).some(
              (option) => option.value === selectedSound,
            ) &&
            settingsSoundSelect.value !== selectedSound
          ) {
            settingsSoundSelect.value = selectedSound;
          }
          const rareSoundSelect = document.getElementById(
            "settings-rareSoundSelect",
          );
          if (rareSoundSelect) {
            syncSelectHtmlIfChanged(rareSoundSelect, mainSoundHtml);
            const nextRareSound =
              prefs.rareSound || rareSoundSelect.value || "mute";
            if (rareSoundSelect.value !== nextRareSound) {
              rareSoundSelect.value = nextRareSound;
            }
          }
          const platinumSoundSelect = document.getElementById(
            "settings-platinumSoundSelect",
          );
          if (platinumSoundSelect) {
            syncSelectHtmlIfChanged(platinumSoundSelect, mainSoundHtml);
            const nextPlatSound =
              prefs.platinumSound || platinumSoundSelect.value || "mute";
            if (platinumSoundSelect.value !== nextPlatSound) {
              platinumSoundSelect.value = nextPlatSound;
            }
          }
          for (const setting of EMULATOR_NOTIFICATION_SETTINGS) {
            const soundSelect = document.getElementById(setting.soundId);
            if (!soundSelect) continue;
            syncSelectHtmlIfChanged(soundSelect, mainSoundHtml);
            const nextEmuSound =
              prefs[getEmulatorPrefKey(setting, "Sound")] ||
              soundSelect.value ||
              "mute";
            if (soundSelect.value !== nextEmuSound) {
              soundSelect.value = nextEmuSound;
            }
          }
        }
        if (options.skipSanPresetLoad !== true) {
          void populateSanPresetControls(prefs);
        } else {
          void hydrateNotificationTimingPreferences(prefs);
        }
        applyNotificationTogglePreferences(prefs);
        applyNotificationClickRedirectPreferences(prefs);

        // Sync position dropdown
        const mainPositionDropdown =
          document.getElementById("positionDropdown");
        const settingsPositionDropdown = document.getElementById(
          "settings-positionDropdown",
        );

        if (mainPositionDropdown && settingsPositionDropdown) {
          settingsPositionDropdown.value = mainPositionDropdown.value;
        }
        const settingsRarePositionDropdown = document.getElementById(
          "settings-rarePositionDropdown",
        );
        if (settingsRarePositionDropdown) {
          settingsRarePositionDropdown.value =
            prefs.rarePosition ||
            settingsRarePositionDropdown.value ||
            "center-bottom";
        }
        const settingsPlatinumPositionDropdown = document.getElementById(
          "settings-platinumPositionDropdown",
        );
        if (settingsPlatinumPositionDropdown && mainPositionDropdown) {
          if (!settingsPlatinumPositionDropdown.value) {
            settingsPlatinumPositionDropdown.value = mainPositionDropdown.value;
          }
        }
        for (const setting of EMULATOR_NOTIFICATION_SETTINGS) {
          const positionDropdown = document.getElementById(setting.positionId);
          if (!positionDropdown) continue;
          positionDropdown.value =
            prefs[getEmulatorPrefKey(setting, "Position")] ||
            positionDropdown.value ||
            "center-bottom";
        }
        const settingsProgressPositionDropdown = document.getElementById(
          "settings-progressPositionDropdown",
        );
        if (settingsProgressPositionDropdown) {
          settingsProgressPositionDropdown.value =
            prefs.progressPosition ||
            settingsProgressPositionDropdown.value ||
            "bottom-left";
        }
        applyProgressNotificationMethodPreferences(prefs);

        // Sync scale slider
        const mainScaleSlider = document.getElementById("scaleSlider");
        const settingsScaleSlider = document.getElementById(
          "settings-scaleSlider",
        );

        if (mainScaleSlider && settingsScaleSlider) {
          settingsScaleSlider.value = mainScaleSlider.value;
          updateSettingsScaleLabel();
        }

        const settingsPlaytimeScaleSlider = document.getElementById(
          "settings-playtimeScaleSlider",
        );
        if (settingsPlaytimeScaleSlider) {
          settingsPlaytimeScaleSlider.value =
            prefs.playtimeNotificationScale ??
            settingsPlaytimeScaleSlider.value ??
            1;
          updateSettingsPlaytimeScaleLabel();
        }

        const settingsDurationSlider = document.getElementById(
          "settings-durationSlider",
        );
        if (settingsDurationSlider) {
          settingsDurationSlider.value = prefs.mainNotificationDuration ?? prefs.notificationDuration ?? 0;
          updateSettingsDurationLabel();
        }
        const settingsSoundVolumeSlider = document.getElementById(
          "settings-soundVolumeSlider",
        );
        if (settingsSoundVolumeSlider) {
          settingsSoundVolumeSlider.value = prefs.soundVolume ?? 100;
          updateSettingsSoundVolumeLabel();
        }

        // Sync disable progress checkbox
        const mainDisableProgressCheckbox = document.getElementById(
          "disableProgressCheckbox",
        );
        const settingsDisableProgressCheckbox = document.getElementById(
          "settings-disableProgressCheckbox",
        );

        if (mainDisableProgressCheckbox && settingsDisableProgressCheckbox) {
          settingsDisableProgressCheckbox.checked =
            mainDisableProgressCheckbox.checked;
        }
        const settingsDisablePlatinumCheckbox = document.getElementById(
          "settings-disablePlatinumCheckbox",
        );
        if (settingsDisablePlatinumCheckbox) {
          // no main checkbox; leave as stored
        }
        const steamApiKeyInput = document.getElementById(
          "settings-steamApiKeyInput",
        );
        if (steamApiKeyInput) {
          steamApiKeyInput.value = "";
        }
        renderSchemaLanguageSelection(prefs);
        bindSchemaLanguageSelectionEvents();
        refreshSteamApiKeyStatus();
        notificationPlacementControls.hydrate(prefs);
        void notificationMonitorControls.refresh();
      }

      function syncSettingsFromModal() {
        // Copy values from settings menu to main UI
        const mainPresetDropdown = document.getElementById("presetDropdown");
        const settingsPresetDropdown = document.getElementById(
          "settings-presetDropdown",
        );

        if (
          mainPresetDropdown &&
          settingsPresetDropdown &&
          settingsPresetDropdown.value
        ) {
          mainPresetDropdown.value = settingsPresetDropdown.value;
        }

        // Copy sound options
        const mainSoundSelect = document.getElementById("soundSelect");
        const settingsSoundSelect = document.getElementById(
          "settings-soundSelect",
        );

        if (
          mainSoundSelect &&
          settingsSoundSelect &&
          settingsSoundSelect.value
        ) {
          mainSoundSelect.value = settingsSoundSelect.value;
        }

        // Sync position dropdown
        const mainPositionDropdown =
          document.getElementById("positionDropdown");
        const settingsPositionDropdown = document.getElementById(
          "settings-positionDropdown",
        );

        if (mainPositionDropdown && settingsPositionDropdown) {
          mainPositionDropdown.value = settingsPositionDropdown.value;
        }

        // Sync scale slider
        const mainScaleSlider = document.getElementById("scaleSlider");
        const settingsScaleSlider = document.getElementById(
          "settings-scaleSlider",
        );

        if (mainScaleSlider && settingsScaleSlider?.dataset.timingReady === "1") {
          mainScaleSlider.max = settingsScaleSlider.max;
          mainScaleSlider.value = settingsScaleSlider.value;
          const event = new Event("input");
          mainScaleSlider.dispatchEvent(event);
        }

        // Sync disable progress checkbox
        const mainDisableProgressCheckbox = document.getElementById(
          "disableProgressCheckbox",
        );
        const settingsDisableProgressCheckbox = document.getElementById(
          "settings-disableProgressCheckbox",
        );

        if (mainDisableProgressCheckbox && settingsDisableProgressCheckbox) {
          mainDisableProgressCheckbox.checked =
            settingsDisableProgressCheckbox.checked;
        }
        const settingsDisablePlatinumCheckbox = document.getElementById(
          "settings-disablePlatinumCheckbox",
        );
        if (settingsDisablePlatinumCheckbox) {
          settingsDisablePlatinumCheckbox.dispatchEvent(new Event("change"));
        }
        if (typeof updateMainConfig === "function") {
          try {
            updateMainConfig();
          } catch (err) {
            console.warn(
              "Failed to update config after syncing settings:",
              err,
            );
          }
        }
      }

      function collectSettingsPreferences() {
        const byId = (id) => document.getElementById(id);
        const checkbox = (id) => !!byId(id)?.checked;
        const getVal = (id) => byId(id)?.value || "";
        const zoomValue = parseFloat(getVal("app-zoom-dropdown"));
        const settingsScale = parseFloat(getVal("settings-scaleSlider"));
        const settingsPlaytimeScale = parseFloat(
          getVal("settings-playtimeScaleSlider"),
        );
        const settingsDuration = parseFloat(getVal("settings-durationSlider"));
        const settingsSoundVolume = parseInt(
          getVal("settings-soundVolumeSlider"),
          10,
        );
        const overlayLabel = (byId("overlay-shortcut-btn")?.textContent || "")
          .trim()
          .replace(/\s+/g, " ");
        const base = { ...getCachedPreferences() };
        delete base.steamApiKeyMasked;

        const pick = (value, fallback) => {
          return value !== undefined && value !== null && value !== ""
            ? value
            : fallback;
        };

        const snapshot = {
          ...base,
          preset: pick(
            getVal("settings-presetDropdown") || getVal("presetDropdown"),
            base.preset || "default",
          ),
          position: pick(
            getVal("settings-positionDropdown") || getVal("positionDropdown"),
            base.position || "center-bottom",
          ),
          sound: pick(
            getVal("settings-soundSelect") || getVal("soundSelect"),
            base.sound || "mute",
          ),
          useSanPreset: checkbox("settings-useSanPresetCheckbox"),
          sanPreset: getVal("settings-sanPresetDropdown") || "",
          mainNotificationScale: Number.isFinite(settingsScale)
                ? settingsScale
                : base.mainNotificationScale ?? base.notificationScale ?? 1,
          playtimeNotificationScale: Number.isFinite(settingsPlaytimeScale)
            ? settingsPlaytimeScale
            : base.playtimeNotificationScale || 1,
          mainNotificationDuration: Number.isFinite(settingsDuration)
            ? settingsDuration
            : base.mainNotificationDuration ?? base.notificationDuration ?? 0,
          soundVolume: Number.isFinite(settingsSoundVolume)
            ? settingsSoundVolume
            : (base.soundVolume ?? 100),
          disableProgress: checkbox("settings-disableProgressCheckbox"),
          disablePlaytime: checkbox("settings-disablePlaytimeCheckbox"),
          disablePlatinum: checkbox("settings-disablePlatinumCheckbox"),
          showNotificationRarityPercentage: checkbox(
            "settings-showNotificationRarityPercentageCheckbox",
          ),
          trophyModeEnabled:
            byId("settings-enableTrophyModeCheckbox")?.dataset
              ?.preferencesHydrated === "1"
              ? checkbox("settings-enableTrophyModeCheckbox")
              : base.trophyModeEnabled === true,
          ...TrophyMode.normalizeTrophyModeThresholds(
            byId("settings-trophyModeGoldThreshold")?.dataset.preferencesHydrated === "1"
              ? readTrophyModeThresholdControls() : base,
          ),
          lumaPlayWatcherEnabled: checkbox(
            "settings-enableLumaPlayWatcherCheckbox",
          ),
          disableProcessNameWatcher: checkbox(
            "settings-disableProcessNameWatcherCheckbox",
          ),
          ignoreLeadingArticlesSort: checkbox(
            "settings-ignoreLeadingArticlesSortCheckbox",
          ),
          hideZeroCompletionGames: checkbox(
            "settings-hideZeroCompletionGamesCheckbox",
          ),
          dashboard3dEffects: checkbox("settings-dashboard3dEffectsCheckbox"),
          overlayOpacity: window.OverlayOpacity.normalize(byId("settings-overlayOpacitySlider")?.dataset.preferencesHydrated === "1"
            ? getVal("settings-overlayOpacitySlider") : base.overlayOpacity),
          overlayBackgroundTransparency: window.OverlayOpacity.normalizeTransparency(byId("settings-overlayBackgroundTransparencySlider")?.dataset.preferencesHydrated === "1"
            ? getVal("settings-overlayBackgroundTransparencySlider") : base.overlayBackgroundTransparency),
          ...(dashboard3dControls?.read() || window.Dashboard3DSettings.normalize(base)),
          ...(window.DashboardExperience?.readPreferences() || window.DashboardExperienceSettings.normalize(base)),
          notificationClickRedirectEnabled:
            byId("settings-notificationClickRedirectCheckbox")?.dataset
              ?.preferencesHydrated === "1"
              ? checkbox("settings-notificationClickRedirectCheckbox")
              : base.notificationClickRedirectEnabled === true,
          notificationClickRedirectTarget:
            byId("settings-notificationClickRedirectTargetSelect")?.dataset
              ?.preferencesHydrated === "1"
              ? pick(
                  getVal("settings-notificationClickRedirectTargetSelect"),
                  base.notificationClickRedirectTarget || "overlay",
                )
              : base.notificationClickRedirectTarget || "overlay",
          overlayControllerSupportEnabled: checkbox(
            "settings-overlayControllerSupportCheckbox",
          ),
          overlayControllerBackend: pick(
            getVal("settings-overlayControllerBackendSelect"),
            base.overlayControllerBackend || "auto",
          ),
          overlayControllerToggleBinding:
            getOverlayControllerToggleBindingFromPrefs(base),
          overlayControllerControlModeBinding:
            getOverlayControllerControlModeBindingFromPrefs(base),
          schemaLanguages: getSchemaLanguageSelectionFromUi(),
          appTheme: normalizeAppTheme(
            getVal("appThemeSelect") || base.appTheme,
          ),
          startMaximized: checkbox("settings-startMaximizedCheckbox"),
          startInTray: checkbox("settings-startInTrayCheckbox"),
          closeToTray: checkbox("settings-closeToTrayCheckbox"),
          minimizeToTrayOnPlay: checkbox("settings-minimizeToTrayOnPlayCheckbox"),
          showDashboardOnStart: checkbox(
            "settings-showDashboardOnStartCheckbox",
          ),
          disableUpdate: checkbox("settings-disableUpdateCheckbox"),
          disableHardwareAcceleration: checkbox(
            "settings-disableHardwareAccelerationCheckbox",
          ),
          settingsCompactMode: checkbox("settings-compactModeCheckbox"),
          onScreenKeyboardEnabled: checkbox("settings-onScreenKeyboardCheckbox"),
          showCreateManualConfig: checkbox("settings-showCreateManualConfigCheckbox"),
          enableHdrScreenshots: checkbox(
            "settings-enableHdrScreenshotsCheckbox",
          ),
          enableHdrRecords: checkbox("settings-enableHdrRecordsCheckbox"),
          screenshotFolder: pick(
            getVal("settings-screenshotFolder").trim(),
            base.screenshotFolder || "",
          ),
          disableAchievementScreenshot: checkbox(
            "settings-disableScreenshotCheckbox",
          ),
          recordsFolder: pick(
            getVal("settings-recordFolder").trim(),
            base.recordsFolder || "",
          ),
          disableAchievementRecords: checkbox("settings-disableRecordCheckbox"),
          notificationMonitorId: getVal("settings-notificationMonitorSelect"),
          recordFps: getVal("settings-recordFpsSelect") === "unlocked"
            ? "unlocked"
            : Number(getVal("settings-recordFpsSelect")) || 30,
          recordDurationSeconds:
            Number(getVal("settings-recordDurationSelect")) || 20,
          ...window.ReplayRecordingControls?.snapshot(),
          windowZoomFactor: Number.isFinite(zoomValue)
            ? zoomValue
            : base.windowZoomFactor || 1,
          language: getGlobalAchievementLanguage(),
        };

        snapshot.rarePreset = pick(
          getVal("settings-rarePresetDropdown") || getVal("rarePresetValue"),
          base.rarePreset || snapshot.preset,
        );
        snapshot.rarePosition = pick(
          getVal("settings-rarePositionDropdown") ||
            getVal("rarePositionValue"),
          base.rarePosition || snapshot.position,
        );
        snapshot.rareSound = pick(
          getVal("settings-rareSoundSelect") || getVal("rareSoundValue"),
          base.rareSound || snapshot.sound,
        );
        snapshot.rareSanPreset = getVal("settings-rareSanPresetDropdown") || "";
        snapshot.platinumPreset = pick(
          getVal("settings-platinumPresetDropdown") ||
            getVal("platinumPresetValue"),
          base.platinumPreset || snapshot.preset,
        );
        snapshot.platinumPosition = pick(
          getVal("settings-platinumPositionDropdown") ||
            getVal("platinumPositionValue"),
          base.platinumPosition || snapshot.position,
        );
        snapshot.progressPosition = pick(
          getVal("settings-progressPositionDropdown"),
          base.progressPosition || "bottom-left",
        );
        snapshot.progressNotificationMethod = pick(
          getVal("settings-progressNotificationMethodDropdown"),
          base.progressNotificationMethod || "animated",
        );
        snapshot.progressPreset = getVal("settings-progressPresetDropdown") || "";
        snapshot.platinumSound = pick(
          getVal("settings-platinumSoundSelect") ||
            getVal("platinumSoundValue"),
          base.platinumSound || snapshot.sound,
        );
        snapshot.platinumSanPreset =
          getVal("settings-platinumSanPresetDropdown") || "";
        for (const setting of EMULATOR_NOTIFICATION_SETTINGS) {
          snapshot[getEmulatorPrefKey(setting, "Preset")] = pick(
            getVal(setting.presetId),
            base[getEmulatorPrefKey(setting, "Preset")] || snapshot.preset,
          );
          snapshot[getEmulatorPrefKey(setting, "Position")] = pick(
            getVal(setting.positionId),
            base[getEmulatorPrefKey(setting, "Position")] || snapshot.position,
          );
          snapshot[getEmulatorPrefKey(setting, "Sound")] = pick(
            getVal(setting.soundId),
            base[getEmulatorPrefKey(setting, "Sound")] || snapshot.sound,
          );
          snapshot[getEmulatorPrefKey(setting, "SanPreset")] =
            getVal(setting.sanPresetId) || "";
        }

        for (const profile of NOTIFICATION_TIMING_PROFILES) {
          for (const field of ["scale", "duration"]) {
            const slider = notificationTimingControl(profile, field);
            const key = `${profile.key}Notification${field[0].toUpperCase()}${field.slice(1)}`;
            if (slider?.dataset.timingReady === "1") snapshot[key] = Number(slider.value);
            else if (base[key] == null) delete snapshot[key];
            else snapshot[key] = base[key];
          }
        }
        Object.assign(snapshot, notificationPlacementControls.collect());
        return snapshot;
      }

      async function persistSettingsPreferences() {
        try {
          await Promise.all(notificationTimingLoads.values());
          await notificationPlacementControls.flush();
          await refreshPreferencesCache();
          const payload = collectSettingsPreferences();
          await window.api.savePreferences(payload);
          await refreshPreferencesCache();
        } catch (err) {
          console.error(
            tUi(
              "log.settingsSnapshotPersistFailed",
              "Failed to persist settings snapshot:",
            ),
            err,
          );
        }
      }

      // Zoom level control
      document
        .getElementById("app-zoom-dropdown")
        .addEventListener("change", (e) => {
          const zoomValue = parseFloat(e.target.value);
          window.api.setZoom(zoomValue);
          window.api.savePreferences({ windowZoomFactor: zoomValue });
        });
