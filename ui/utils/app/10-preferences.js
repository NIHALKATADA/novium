
      let cachedSanPresets = [];

      const EMULATOR_NOTIFICATION_SETTINGS = Object.freeze([
        {
          platform: "xenia",
          prefix: "xenia",
          label: "Xenia",
          positionId: "settings-xeniaPositionDropdown",
          presetId: "settings-xeniaPresetDropdown",
          soundId: "settings-xeniaSoundSelect",
          sanPresetId: "settings-xeniaSanPresetDropdown",
          testButtonId: "settings-testXeniaNotificationBtn",
        },
        {
          platform: "x360recomp",
          prefix: "x360recomp",
          label: "Xbox 360 Recomp",
          positionId: "settings-x360recompPositionDropdown",
          presetId: "settings-x360recompPresetDropdown",
          soundId: "settings-x360recompSoundSelect",
          sanPresetId: "settings-x360recompSanPresetDropdown",
          testButtonId: "settings-testX360RecompNotificationBtn",
        },
        {
          platform: "ps3recomp",
          prefix: "ps3recomp",
          label: "PS3 Recomp",
          positionId: "settings-ps3recompPositionDropdown",
          presetId: "settings-ps3recompPresetDropdown",
          soundId: "settings-ps3recompSoundSelect",
          sanPresetId: "settings-ps3recompSanPresetDropdown",
          testButtonId: "settings-testPs3RecompNotificationBtn",
        },
        {
          platform: "ps4recomp",
          prefix: "ps4recomp",
          label: "PS4 Recomp",
          positionId: "settings-ps4recompPositionDropdown",
          presetId: "settings-ps4recompPresetDropdown",
          soundId: "settings-ps4recompSoundSelect",
          sanPresetId: "settings-ps4recompSanPresetDropdown",
          testButtonId: "settings-testPs4RecompNotificationBtn",
        },
        {
          platform: "rpcs3",
          prefix: "rpcs3",
          label: "RPCS3",
          positionId: "settings-rpcs3PositionDropdown",
          presetId: "settings-rpcs3PresetDropdown",
          soundId: "settings-rpcs3SoundSelect",
          sanPresetId: "settings-rpcs3SanPresetDropdown",
          testButtonId: "settings-testRpcs3NotificationBtn",
        },
        {
          platform: "shadps4",
          prefix: "shadps4",
          label: "ShadPS4",
          positionId: "settings-shadps4PositionDropdown",
          presetId: "settings-shadps4PresetDropdown",
          soundId: "settings-shadps4SoundSelect",
          sanPresetId: "settings-shadps4SanPresetDropdown",
          testButtonId: "settings-testShadps4NotificationBtn",
        },
        {
          platform: "kytyps5",
          prefix: "kytyps5",
          label: "KytyPS5",
          positionId: "settings-kytyps5PositionDropdown",
          presetId: "settings-kytyps5PresetDropdown",
          soundId: "settings-kytyps5SoundSelect",
          sanPresetId: "settings-kytyps5SanPresetDropdown",
          testButtonId: "settings-testKytyps5NotificationBtn",
        },
      ]);

      const NOTIFICATION_TIMING_PROFILES = Object.freeze([
        { key: "main", prefix: "", presetId: "settings-presetDropdown", sanPresetId: "settings-sanPresetDropdown" },
        { key: "rare", prefix: "rare", presetId: "settings-rarePresetDropdown", sanPresetId: "settings-rareSanPresetDropdown" },
        { key: "platinum", prefix: "platinum", presetId: "settings-platinumPresetDropdown", sanPresetId: "settings-platinumSanPresetDropdown" },
        ...EMULATOR_NOTIFICATION_SETTINGS.map((setting) => ({ key: setting.prefix, prefix: setting.prefix, presetId: setting.presetId, sanPresetId: setting.sanPresetId })),
        { key: "progress", prefix: "progress", presetId: "settings-progressPresetDropdown" },
        { key: "playtime", prefix: "playtime" },
      ]);
      const notificationPlacementPositionControl = (profile) => document.getElementById(
        `settings-${profile.prefix ? `${profile.prefix}Position` : "position"}Dropdown`,
      );
      const notificationPlacementControls = window.createNotificationPlacementControls({
        profiles: NOTIFICATION_TIMING_PROFILES,
        translate: tUi,
        durationControl: (profile) => notificationTimingControl(profile, "duration"),
        positionControl: notificationPlacementPositionControl,
        position: (profile) => profile.key === "playtime" ? "center-top"
          : notificationPlacementPositionControl(profile)?.value || "center-bottom",
        disabled: (profile) => (profile.key === "main" && document.getElementById("settings-enableTrophyModeCheckbox")?.checked === true)
          || (profile.key === "progress"
            ? ["native", "gamebar"].includes(document.getElementById("settings-progressNotificationMethodDropdown")?.value)
            : profile.presetId ? isNativeWindowsPresetValue(document.getElementById(profile.presetId)?.value) : false),
        save: async (patch) => {
          await window.api.savePreferences(patch);
          await refreshPreferencesCache();
        },
      });
      const readNotificationPlacementControls = (profile) => notificationPlacementControls.read(profile);
      const notificationMonitorControls = window.createNotificationMonitorControls({
        api: window.api, translate: tUi,
        saved: () => refreshPreferencesCache(),
        error: (message) => showNotification(message, "#f44336"),
      });
      window.__refreshNotificationPlacementControls = () => notificationPlacementControls.refresh();
      document.getElementById("settings-progressNotificationMethodDropdown")?.addEventListener("change", () => notificationPlacementControls.refresh());

      const notificationTimingRevisions = new Map();
      const notificationTimingLoads = new Map();
      const notificationTimingEdits = new Map();
      function notificationTimingControl(profile, field, suffix = "Slider") {
        const stem = profile.prefix ? `${profile.prefix}${field[0].toUpperCase()}${field.slice(1)}` : field;
        return document.getElementById(`settings-${stem}${suffix}`);
      }

      function getEmulatorPrefKey(setting, suffix) {
        return `${setting.prefix}${suffix}`;
      }

      function fillSanPresetSelect(select, selectedPreset = "") {
        if (!select) return;
        const noneLabel = cachedSanPresets.length
          ? "None"
          : "No SAN presets found";
        const optionSig =
          noneLabel +
          "\u001f" +
          cachedSanPresets
            .map(
              (preset) =>
                `${preset.id}=${preset.displayLabel || preset.label || preset.fileName || preset.id}`,
            )
            .join("\u001f");

        if (select.dataset.dsOptionSig !== optionSig) {
          const frag = document.createDocumentFragment();
          const noneOption = document.createElement("option");
          noneOption.value = "";
          noneOption.textContent = noneLabel;
          frag.appendChild(noneOption);

          cachedSanPresets.forEach((preset) => {
            const option = document.createElement("option");
            option.value = preset.id;
            option.textContent =
              preset.displayLabel || preset.label || preset.fileName || preset.id;
            frag.appendChild(option);
          });
          select.replaceChildren(frag);
          select.dataset.dsOptionSig = optionSig;
        }

        const matchedPreset = selectedPreset
          ? cachedSanPresets.find(
              (preset) =>
                preset.id === selectedPreset ||
                preset.legacyId === selectedPreset,
            )
          : null;
        const nextVal = matchedPreset ? matchedPreset.id : "";
        if (select.value !== nextVal) select.value = nextVal;
        return matchedPreset || null;
      }

      async function populateSanPresetControls(prefs = getCachedPreferences()) {
        const useSanCheckbox = document.getElementById(
          "settings-useSanPresetCheckbox",
        );

        let result = null;
        try {
          result = await window.api.loadSanPresets();
        } catch (err) {
          logUiEvent("error", "ui:san-presets:load-failed", {
            error: err?.message || String(err),
          });
          console.error("Failed to load SAN presets:", err);
        }

        cachedSanPresets = Array.isArray(result?.presets) ? result.presets : [];

        const mappings = [
          ["settings-sanPresetDropdown", "sanPreset"],
          ["settings-rareSanPresetDropdown", "rareSanPreset"],
          ["settings-platinumSanPresetDropdown", "platinumSanPreset"],
          ...EMULATOR_NOTIFICATION_SETTINGS.map((setting) => [
            setting.sanPresetId,
            getEmulatorPrefKey(setting, "SanPreset"),
          ]),
        ];
        const migrated = {};
        for (const [selectId, prefKey] of mappings) {
          const select = document.getElementById(selectId);
          if (!select) continue;
          const selectedPreset = prefs?.[prefKey] || "";
          const matchedPreset = fillSanPresetSelect(select, selectedPreset);
          if (matchedPreset && matchedPreset.id !== selectedPreset) {
            migrated[prefKey] = matchedPreset.id;
          }
        }
        if (Object.keys(migrated).length > 0) {
          window.api.savePreferences(migrated);
        }
        if (useSanCheckbox) {
          useSanCheckbox.checked = prefs?.useSanPreset === true;
        }
        populateProgressPresetControl(prefs);
        await hydrateNotificationTimingPreferences(prefs);
      }

      async function playCustomSound(fileName) {
        if (!fileName || fileName === "mute") return;

        try {
          stopPlaybackSound();
          const fullPath = await window.api.getSoundFullPath(fileName);
          const audio = new Audio(fullPath);
          activePlaybackAudio = audio;
          const clearPlaybackRef = () => {
            if (activePlaybackAudio === audio) {
              activePlaybackAudio = null;
            }
          };
          audio.addEventListener("ended", clearPlaybackRef, { once: true });
          audio.addEventListener("error", clearPlaybackRef, { once: true });
          const volume = await getSoundVolumeValue({
            preferPersisted: true,
          });
          playAudioWithVolume(audio, volume, "?? Custom sound play error:");
        } catch (err) {
          console.error(
            tUi("log.soundPathLoadFailed", "Failed to load sound path:"),
            err,
          );
        }
      }

      async function syncSteamOfficialAccountDropdown(prefs = null) {
        const select = document.getElementById(
          "settings-steamOfficialAccountSelect",
        );
        const hint = document.getElementById(
          "settings-steamOfficialAccountHint",
        );
        if (!select) return;

        let payload = { accounts: [], steamRoot: "", loginUsersPath: "" };
        try {
          payload = await window.api.listSteamOfficialAccounts();
        } catch (err) {
          console.warn("Failed to load Steam official accounts:", err);
        }

        const accounts = Array.isArray(payload?.accounts)
          ? payload.accounts
          : [];
        const selectedSteamId = String(
          (prefs || getCachedPreferences())?.steamOfficialSteamId || "",
        ).trim();

        const autoLabel = tUi(
          "settings.steamOfficialAccount.auto",
          "Auto (Last Modified)",
        );
        const normalizedAccounts = accounts
          .map((account) => {
            const val = String(account?.steamid64 || "").trim();
            if (!val) return null;
            const text =
              String(account?.label || "").trim() ||
              String(account?.personaName || "").trim() ||
              String(account?.accountName || "").trim() ||
              val;
            return [val, text];
          })
          .filter(Boolean);
        const optionSig =
          autoLabel +
          "\u001f" +
          normalizedAccounts.map(([v, t]) => `${v}=${t}`).join("\u001f");

        if (select.dataset.dsOptionSig !== optionSig) {
          const frag = document.createDocumentFragment();
          const autoOption = document.createElement("option");
          autoOption.value = "";
          autoOption.textContent = autoLabel;
          frag.appendChild(autoOption);

          for (const [val, text] of normalizedAccounts) {
            const option = document.createElement("option");
            option.value = val;
            option.textContent = text;
            frag.appendChild(option);
          }
          select.replaceChildren(frag);
          select.dataset.dsOptionSig = optionSig;
        }

        const hasSelectedOption = Array.from(select.options).some(
          (option) => option.value === selectedSteamId,
        );
        const nextVal = hasSelectedOption ? selectedSteamId : "";
        if (select.value !== nextVal) select.value = nextVal;

        if (hint) {
          if (accounts.length) {
            hint.textContent = tUi(
              "settings.steamOfficialAccount.hint",
              "Uses Steam loginusers.vdf when available.",
            );
          } else {
            hint.textContent = tUi(
              "settings.steamOfficialAccount.noAccounts",
              "No Steam accounts detected. Auto (Last Modified) will be used.",
            );
          }
        }
      }

      let __epicStatusSyncPromise = null;

      async function syncEpicOfficialAccountStatus() {
        if (__epicStatusSyncPromise) return __epicStatusSyncPromise;
        const statusEl = document.getElementById(
          "settings-epicOfficialAccountStatus",
        );
        if (!statusEl || !window.api?.getEpicOfficialStatus) return null;
        const pending = (async () => {
          let status = { connected: false, configured: false };
          try {
            const connectBtn = document.getElementById(
              "settings-epicOfficialConnectBtn",
            );
            const disconnectBtn = document.getElementById(
              "settings-epicOfficialDisconnectBtn",
            );
            const importLibraryBtn = document.getElementById(
              "settings-epicOfficialImportLibraryBtn",
            );

            status = await window.api.getEpicOfficialStatus();

            if (status.connected) {
              const label =
                String(status.displayName || "").trim() ||
                String(status.accountId || "").trim();
              statusEl.textContent = tUiFmt(
                "settings.epicOfficialAccount.connected",
                { account: label },
                `Connected: ${label}`,
              );
            } else if (status.configured === false) {
              statusEl.textContent = tUi(
                "settings.epicOfficialAccount.notConfigured",
                "Epic OAuth client is not configured.",
              );
            } else {
              statusEl.textContent = tUi(
                "settings.epicOfficialAccount.notConnected",
                "Not connected.",
              );
            }
            statusEl.dataset.dsConnected = status.connected ? "1" : "0";

            if (connectBtn) {
              connectBtn.disabled =
                status.connected || status.configured === false;
            }
            if (disconnectBtn) {
              disconnectBtn.disabled = !status.connected;
            }
            if (importLibraryBtn) {
              importLibraryBtn.disabled = !status.connected;
            }
            return status;
          } catch (err) {
            status = {
              connected: false,
              configured: false,
              error: err?.message || String(err),
            };
            return status;
          }
        })();
        __epicStatusSyncPromise = pending;
        pending.finally(() => {
          if (__epicStatusSyncPromise === pending) {
            __epicStatusSyncPromise = null;
          }
        });
        return pending;
      }

      function applyRareNotificationPreferences(prefs = {}) {
        const rarePosition =
          prefs.rarePosition || prefs.position || "center-bottom";
        const rarePreset = prefs.rarePreset || prefs.preset || "default";
        const rareSound = prefs.rareSound || prefs.sound || "mute";

        const positionSelect = document.getElementById(
          "settings-rarePositionDropdown",
        );
        if (positionSelect) positionSelect.value = rarePosition;

        const presetSelect = document.getElementById(
          "settings-rarePresetDropdown",
        );
        if (presetSelect) {
          const wanted = String(rarePreset);
          const wantedLower = wanted.toLowerCase();
          const matchedOption =
            Array.from(presetSelect.options).find(
              (option) => option.value === wanted,
            ) ||
            Array.from(presetSelect.options).find(
              (option) => option.value.toLowerCase() === wantedLower,
            );
          if (matchedOption) {
            presetSelect.value = matchedOption.value;
          }
        }

        const soundSelect = document.getElementById("settings-rareSoundSelect");
        if (
          soundSelect &&
          Array.from(soundSelect.options).some(
            (option) => option.value === rareSound,
          )
        ) {
          soundSelect.value = rareSound;
        }

        const hiddenPosition = document.getElementById("rarePositionValue");
        const hiddenPreset = document.getElementById("rarePresetValue");
        const hiddenSound = document.getElementById("rareSoundValue");
        if (hiddenPosition) hiddenPosition.value = rarePosition;
        if (hiddenPreset) hiddenPreset.value = rarePreset;
        if (hiddenSound) hiddenSound.value = rareSound;
      }

      let __xboxPcStatusSyncActive = false;

      async function syncXboxPcStatus() {
        if (__xboxPcStatusSyncActive) return null;
        __xboxPcStatusSyncActive = true;
        try {
          const statusEl = document.getElementById("settings-xboxPcStatus");
          const connectBtn = document.getElementById(
            "settings-xboxPcConnectBtn",
          );
          const disconnectBtn = document.getElementById(
            "settings-xboxPcDisconnectBtn",
          );
          const importBtn = document.getElementById("settings-xboxPcImportBtn");
          if (!statusEl || !window.api?.getXboxPcStatus) return null;
          const status = await window.api.getXboxPcStatus();
          if (status?.temporarilyUnavailable) return status;
          if (status?.connected) {
            const account =
              String(status.gamertag || "").trim() ||
              String(status.xuid || "").trim();
            statusEl.textContent = tUiFmt(
              "settings.xboxPc.connected",
              { account },
              `Connected directly to Xbox Network: ${account}`,
            );
          } else if (status?.configured) {
            statusEl.textContent = tUi(
              "settings.xboxPc.refreshFailed",
              "Microsoft/Xbox tokens could not be refreshed.",
            );
          } else {
            statusEl.textContent = tUi(
              "settings.xboxPc.notConnected",
              "Not connected.",
            );
          }
          statusEl.dataset.dsConnected = status?.connected === true ? "1" : "0";
          if (connectBtn) connectBtn.disabled = status?.connected === true;
          if (disconnectBtn) disconnectBtn.disabled = !status?.configured;
          if (importBtn) importBtn.disabled = !status?.connected;
          return status;
        } finally {
          __xboxPcStatusSyncActive = false;
        }
      }

      let __retroAchievementsStatusSyncActive = false;

      async function syncRetroAchievementsStatus() {
        if (__retroAchievementsStatusSyncActive) return null;
        __retroAchievementsStatusSyncActive = true;
        try {
          const statusEl = document.getElementById(
            "settings-retroAchievementsStatus",
          );
          const usernameInput = document.getElementById(
            "settings-retroAchievementsUsernameInput",
          );
          const apiKeyInput = document.getElementById(
            "settings-retroAchievementsApiKeyInput",
          );
          const connectBtn = document.getElementById(
            "settings-retroAchievementsConnectBtn",
          );
          const disconnectBtn = document.getElementById(
            "settings-retroAchievementsDisconnectBtn",
          );
          const importBtn = document.getElementById(
            "settings-retroAchievementsImportBtn",
          );
          if (!statusEl || !window.api?.getRetroAchievementsStatus) {
            return null;
          }

          if (usernameInput) {
            usernameInput.placeholder = tUi(
              "settings.retroAchievements.usernamePlaceholder",
              "RetroAchievements username",
            );
          }
          if (apiKeyInput) {
            apiKeyInput.placeholder = tUi(
              "settings.retroAchievements.apiKeyPlaceholder",
              "Web API key from your RetroAchievements control panel",
            );
          }

          const status = await window.api.getRetroAchievementsStatus();
          if (status?.temporarilyUnavailable) return status;
          if (status?.connected) {
            const account = String(status.username || "").trim();
            statusEl.textContent = tUiFmt(
              "settings.retroAchievements.connected",
              { account },
              `Connected: ${account}`,
            );
            if (usernameInput && !usernameInput.value.trim()) {
              usernameInput.value = account;
            }
          } else {
            statusEl.textContent = tUi(
              "settings.retroAchievements.notConnected",
              "Not connected.",
            );
          }
          statusEl.dataset.dsConnected = status?.connected === true ? "1" : "0";

          if (connectBtn) connectBtn.disabled = status?.connected === true;
          if (disconnectBtn) disconnectBtn.disabled = !status?.configured;
          if (importBtn) importBtn.disabled = !status?.connected;
          return status;
        } finally {
          __retroAchievementsStatusSyncActive = false;
        }
      }

      function applyEmulatorNotificationPreferences(prefs = {}) {
        for (const setting of EMULATOR_NOTIFICATION_SETTINGS) {
          const position =
            prefs[getEmulatorPrefKey(setting, "Position")] ||
            prefs.position ||
            "center-bottom";
          const preset =
            prefs[getEmulatorPrefKey(setting, "Preset")] ||
            prefs.preset ||
            "default";
          const sound =
            prefs[getEmulatorPrefKey(setting, "Sound")] ||
            prefs.sound ||
            "mute";

          const positionSelect = document.getElementById(setting.positionId);
          if (positionSelect) positionSelect.value = position;

          const presetSelect = document.getElementById(setting.presetId);
          if (
            presetSelect &&
            Array.from(presetSelect.options).some(
              (option) => option.value === preset,
            )
          ) {
            presetSelect.value = preset;
          }

          const soundSelect = document.getElementById(setting.soundId);
          if (
            soundSelect &&
            Array.from(soundSelect.options).some(
              (option) => option.value === sound,
            )
          ) {
            soundSelect.value = sound;
          }
        }
      }

      function applyNotificationTogglePreferences(prefs = {}) {
        const rarityPercentageCheckbox = document.getElementById(
          "settings-showNotificationRarityPercentageCheckbox",
        );
        if (rarityPercentageCheckbox) {
          rarityPercentageCheckbox.checked =
            prefs.showNotificationRarityPercentage !== false;
        }
        applyTrophyModePreference(prefs);
      }

      function normalizeProgressNotificationMethod(value) {
        const method = String(value || "animated").trim().toLowerCase();
        return ["animated", "gamebar", "native"].includes(method) ? method : "animated";
      }

      function applyProgressNotificationMethodPreferences(prefs = {}) {
        const methodSelect = document.getElementById(
          "settings-progressNotificationMethodDropdown",
        );
        const positionSelect = document.getElementById(
          "settings-progressPositionDropdown",
        );
        const method = normalizeProgressNotificationMethod(prefs?.progressNotificationMethod);
        if (methodSelect) methodSelect.value = method;
        const presetSelect = document.getElementById("settings-progressPresetDropdown");
        if (presetSelect) presetSelect.disabled = method !== "animated";
        for (const field of ["scale", "duration"]) {
          setNativeWindowsControlDisabled(document.getElementById(`settings-progress${field[0].toUpperCase()}${field.slice(1)}Slider`), method !== "animated");
        }
        if (positionSelect) {
          positionSelect.disabled = method !== "animated";
          if (positionSelect.disabled) {
            positionSelect.setAttribute("aria-disabled", "true");
          } else {
            positionSelect.removeAttribute("aria-disabled");
          }
        }
      }

      function applyNotificationClickRedirectPreferences(prefs = {}) {
        const checkbox = document.getElementById(
          "settings-notificationClickRedirectCheckbox",
        );
        const targetSelect = document.getElementById(
          "settings-notificationClickRedirectTargetSelect",
        );
        const enabled = prefs?.notificationClickRedirectEnabled === true;
        const target =
          String(prefs?.notificationClickRedirectTarget || "overlay")
            .trim()
            .toLowerCase() === "application"
            ? "application"
            : "overlay";

        if (checkbox) {
          checkbox.checked = enabled;
          checkbox.dataset.preferencesHydrated = "1";
        }
        if (targetSelect) {
          targetSelect.value = target;
          targetSelect.disabled = !enabled;
          targetSelect.dataset.preferencesHydrated = "1";
        }
      }

      async function loadPreferences() {
        const prefs = await loadPreferencesFromDisk();
        await loadAppThemeRegistry();
        applyAppTheme(prefs.appTheme);
        renderSteamApiKeyStatusFromPrefs(prefs);
        await syncSteamOfficialAccountDropdown(prefs);
        await syncEpicOfficialAccountStatus();
        await syncXboxPcStatus();
        await syncRetroAchievementsStatus();
        applyShowBlacklistPreference(prefs?.showBlacklistedGames);
        await syncBlacklistList();
        renderBlacklistList();

        if (prefs.position)
          document.getElementById("positionDropdown").value = prefs.position;
        const settingsPositionDropdown = document.getElementById(
          "settings-positionDropdown",
        );
        if (settingsPositionDropdown && prefs.position) {
          settingsPositionDropdown.value = prefs.position;
        }
        if (prefs.preset)
          document.getElementById("presetDropdown").value = prefs.preset;
        const settingsPresetDropdown = document.getElementById(
          "settings-presetDropdown",
        );
        if (settingsPresetDropdown && prefs.preset) {
          settingsPresetDropdown.value = prefs.preset;
        }
        if (prefs.sound)
          document.getElementById("soundSelect").value = prefs.sound;
        const settingsSoundSelect = document.getElementById(
          "settings-soundSelect",
        );
        if (settingsSoundSelect && prefs.sound) {
          settingsSoundSelect.value = prefs.sound;
        }
        if ((prefs.mainNotificationScale ?? prefs.notificationScale) != null) {
          const scaleSlider = document.getElementById("scaleSlider");
          scaleSlider.value = prefs.mainNotificationScale ?? prefs.notificationScale;
          updateScaleLabel();
          const settingsScaleSlider = document.getElementById(
            "settings-scaleSlider",
          );
          if (settingsScaleSlider) {
            settingsScaleSlider.value = prefs.mainNotificationScale ?? prefs.notificationScale;
            updateSettingsScaleLabel();
          }
        }
        if (prefs.playtimeNotificationScale !== undefined) {
          const settingsPlaytimeScaleSlider = document.getElementById(
            "settings-playtimeScaleSlider",
          );
          if (settingsPlaytimeScaleSlider) {
            settingsPlaytimeScaleSlider.value =
              prefs.playtimeNotificationScale ?? 1;
            updateSettingsPlaytimeScaleLabel();
          }
        }
        if ((prefs.mainNotificationDuration ?? prefs.notificationDuration) !== undefined) {
          const settingsDurationSlider = document.getElementById(
            "settings-durationSlider",
          );
          if (settingsDurationSlider) {
            settingsDurationSlider.value = prefs.mainNotificationDuration ?? prefs.notificationDuration;
            updateSettingsDurationLabel();
          }
        }
        if (prefs.soundVolume !== undefined) {
          const settingsSoundVolumeSlider = document.getElementById(
            "settings-soundVolumeSlider",
          );
          if (settingsSoundVolumeSlider) {
            settingsSoundVolumeSlider.value = prefs.soundVolume;
            updateSettingsSoundVolumeLabel();
          }
        }
        if (prefs.progressPosition) {
          const el = document.getElementById(
            "settings-progressPositionDropdown",
          );
          if (el) el.value = prefs.progressPosition;
        }
        applyProgressNotificationMethodPreferences(prefs);
        applyRareNotificationPreferences(prefs);
        applyEmulatorNotificationPreferences(prefs);
        applyNotificationTogglePreferences(prefs);
        notificationPlacementControls.hydrate(prefs);
        void notificationMonitorControls.refresh();
        const hiddenPlatPos = document.getElementById("platinumPositionValue");
        if (prefs.platinumPosition) {
          const el = document.getElementById(
            "settings-platinumPositionDropdown",
          );
          if (el) el.value = prefs.platinumPosition;
        }
        if (hiddenPlatPos) {
          hiddenPlatPos.value =
            prefs.platinumPosition ||
            hiddenPlatPos.value ||
            prefs.position ||
            "center-bottom";
        }
        const hiddenPlatPreset = document.getElementById("platinumPresetValue");
        if (prefs.platinumPreset) {
          const el = document.getElementById("settings-platinumPresetDropdown");
          if (el) el.value = prefs.platinumPreset;
        }
        if (hiddenPlatPreset) {
          hiddenPlatPreset.value =
            prefs.platinumPreset ||
            hiddenPlatPreset.value ||
            prefs.preset ||
            "default";
        }
        const hiddenPlatSound = document.getElementById("platinumSoundValue");
        if (prefs.platinumSound) {
          const el = document.getElementById("settings-platinumSoundSelect");
          if (el) el.value = prefs.platinumSound;
        }
        if (hiddenPlatSound) {
          hiddenPlatSound.value =
            prefs.platinumSound ||
            hiddenPlatSound.value ||
            prefs.sound ||
            "mute";
        }
        if (prefs.disableProgress !== undefined) {
          const cb = document.getElementById("disableProgressCheckbox");
          if (cb) cb.checked = prefs.disableProgress;
        }
        if (prefs.disablePlaytime !== undefined) {
          const cb = document.getElementById(
            "settings-disablePlaytimeCheckbox",
          );
          if (cb) cb.checked = prefs.disablePlaytime;
        }
        {
          const cb = document.getElementById("settings-autoSaveBackupCheckbox");
          if (cb) cb.checked = prefs?.autoSaveBackupOnExit !== false;
        }
        {
          const cb = document.getElementById("settings-disableUpdateCheckbox");
          if (cb) cb.checked = prefs?.disableUpdate === true;
        }
        {
          const cb = document.getElementById(
            "settings-enableLumaPlayWatcherCheckbox",
          );
          if (cb) cb.checked = prefs?.lumaPlayWatcherEnabled === true;
        }
        {
          const cb = document.getElementById(
            "settings-disableProcessNameWatcherCheckbox",
          );
          if (cb) cb.checked = prefs?.disableProcessNameWatcher === true;
        }
        {
          const cb = document.getElementById(
            "settings-ignoreLeadingArticlesSortCheckbox",
          );
          if (cb) cb.checked = prefs?.ignoreLeadingArticlesSort !== false;
        }
        {
          const cb = document.getElementById(
            "settings-hideZeroCompletionGamesCheckbox",
          );
          if (cb) cb.checked = prefs?.hideZeroCompletionGames === true;
        }
        applyDashboard3dEffects(prefs?.dashboard3dEffects);
        window.DashboardExperience?.hydrate(prefs);
        applyNotificationClickRedirectPreferences(prefs);
        {
          const cb = document.getElementById(
            "settings-overlayControllerSupportCheckbox",
          );
          if (cb) cb.checked = prefs?.overlayControllerSupportEnabled === true;
        }
        {
          const select = document.getElementById(
            "settings-overlayControllerBackendSelect",
          );
          if (select) {
            select.value = String(
              prefs?.overlayControllerBackend || "auto",
            ).toLowerCase();
          }
        }
        {
          const hwCb = document.getElementById(
            "settings-disableHardwareAccelerationCheckbox",
          );
          if (hwCb) {
            hwCb.checked = prefs?.disableHardwareAcceleration === true;
          }
        }
        {
          const hdrScreenshotsCb = document.getElementById(
            "settings-enableHdrScreenshotsCheckbox",
          );
          if (hdrScreenshotsCb) {
            hdrScreenshotsCb.checked = prefs?.enableHdrScreenshots === true;
          }
        }
        {
          const hdrRecordsCb = document.getElementById(
            "settings-enableHdrRecordsCheckbox",
          );
          if (hdrRecordsCb) {
            hdrRecordsCb.checked = prefs?.enableHdrRecords === true;
          }
        }

        if (prefs.windowZoomFactor) {
          const zoomDropdown = document.getElementById("app-zoom-dropdown");
          if (zoomDropdown) {
            zoomDropdown.value = prefs.windowZoomFactor.toString();
            document.body.dataset.zoom = String(
              Math.round((prefs.windowZoomFactor || 1) * 100),
            );
            document.body.dataset.effectiveZoom = String(
              Math.round((prefs.windowZoomFactor || 1) * 100),
            );
            window.api.setZoom(prefs.windowZoomFactor);
          }
        }
        if (prefs.disablePlatinum !== undefined) {
          const cb = document.getElementById(
            "settings-disablePlatinumCheckbox",
          );
          if (cb) cb.checked = prefs.disablePlatinum;
        }
        if (prefs.overlayShortcut) {
          document.getElementById("overlay-shortcut-btn").textContent =
            prefs.overlayShortcut;
        }
        updateOverlayControllerShortcutUiFromPrefs(prefs);
        updateOverlayControllerControlModeShortcutUiFromPrefs(prefs);
        if (prefs.overlayInteractShortcut) {
          document.getElementById("overlay-interact-shortcut-btn").textContent =
            formatInteractShortcutLabel(prefs.overlayInteractShortcut);
        }
      }
