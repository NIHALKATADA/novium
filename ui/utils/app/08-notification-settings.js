
      let presetOptionsLoadPromise = null;
      const NATIVE_WINDOWS_PRESET_VALUE = "native windows";
      const GAME_BAR_NOTIFICATIONS_PRESET_VALUE = "game bar notifications";
      const NATIVE_WINDOWS_NOTIFICATION_CONTROL_MAP = Object.freeze([
        {
          presetId: "presetDropdown",
          controlIds: ["positionDropdown", "scaleSlider"],
        },
        {
          presetId: "settings-presetDropdown",
          controlIds: [
            "settings-positionDropdown",
            "settings-scaleSlider",
            "settings-durationSlider",
            "settings-sanPresetDropdown",
          ],
        },
        {
          presetId: "settings-rarePresetDropdown",
          controlIds: [
            "settings-rarePositionDropdown",
            "settings-rareScaleSlider",
            "settings-rareDurationSlider",
            "settings-rareSanPresetDropdown",
          ],
        },
        {
          presetId: "settings-platinumPresetDropdown",
          controlIds: [
            "settings-platinumPositionDropdown",
            "settings-platinumScaleSlider",
            "settings-platinumDurationSlider",
            "settings-platinumSanPresetDropdown",
          ],
        },
        {
          presetId: "settings-xeniaPresetDropdown",
          controlIds: [
            "settings-xeniaPositionDropdown",
            "settings-xeniaScaleSlider",
            "settings-xeniaDurationSlider",
            "settings-xeniaSanPresetDropdown",
          ],
        },
        {
          presetId: "settings-x360recompPresetDropdown",
          controlIds: [
            "settings-x360recompPositionDropdown",
            "settings-x360recompScaleSlider",
            "settings-x360recompDurationSlider",
            "settings-x360recompSanPresetDropdown",
          ],
        },
        {
          presetId: "settings-ps3recompPresetDropdown",
          controlIds: [
            "settings-ps3recompPositionDropdown",
            "settings-ps3recompScaleSlider",
            "settings-ps3recompDurationSlider",
            "settings-ps3recompSanPresetDropdown",
          ],
        },
        {
          presetId: "settings-ps4recompPresetDropdown",
          controlIds: [
            "settings-ps4recompPositionDropdown",
            "settings-ps4recompScaleSlider",
            "settings-ps4recompDurationSlider",
            "settings-ps4recompSanPresetDropdown",
          ],
        },
        {
          presetId: "settings-rpcs3PresetDropdown",
          controlIds: [
            "settings-rpcs3PositionDropdown",
            "settings-rpcs3ScaleSlider",
            "settings-rpcs3DurationSlider",
            "settings-rpcs3SanPresetDropdown",
          ],
        },
        {
          presetId: "settings-shadps4PresetDropdown",
          controlIds: [
            "settings-shadps4PositionDropdown",
            "settings-shadps4ScaleSlider",
            "settings-shadps4DurationSlider",
            "settings-shadps4SanPresetDropdown",
          ],
        },
        {
          presetId: "settings-kytyps5PresetDropdown",
          controlIds: [
            "settings-kytyps5PositionDropdown",
            "settings-kytyps5ScaleSlider",
            "settings-kytyps5DurationSlider",
            "settings-kytyps5SanPresetDropdown",
          ],
        },
      ]);
      const TROPHY_MODE_MAIN_CONTROL_IDS = Object.freeze([
        "settings-scaleSlider",
        "settings-durationSlider",
        "settings-positionDropdown",
        "settings-presetDropdown",
        "settings-soundSelect",
        "settings-sanPresetDropdown",
        "settings-testAchievementBtn",
      ]);

      function isNativeWindowsPresetValue(value) {
        const normalized = String(value || "")
          .trim()
          .toLowerCase();
        return (
          normalized === NATIVE_WINDOWS_PRESET_VALUE ||
          normalized === GAME_BAR_NOTIFICATIONS_PRESET_VALUE
        );
      }

      function setNotificationControlDisabledReason(control, reason, disabled) {
        if (!control) return;
        const attribute = `data-notification-disabled-${reason}`;
        const reasonAttributes = [
          "data-notification-disabled-native",
          "data-notification-disabled-trophy-mode",
        ];
        const hasThisReason = control.hasAttribute(attribute);
        const hasBaseDisabled = control.hasAttribute("data-notification-base-disabled");
        if (!disabled && !hasThisReason && !hasBaseDisabled) {
          return;
        }
        if (disabled && hasThisReason && hasBaseDisabled && control.disabled) {
          return;
        }
        if (!hasBaseDisabled) {
          control.setAttribute(
            "data-notification-base-disabled",
            control.disabled ? "true" : "false",
          );
        }
        if (disabled) {
          if (!hasThisReason) control.setAttribute(attribute, "true");
        } else if (hasThisReason) {
          control.removeAttribute(attribute);
        }

        const hasDisableReason = reasonAttributes.some((name) =>
          control.hasAttribute(name),
        );
        if (hasDisableReason) {
          if (!control.disabled) control.disabled = true;
          if (control.getAttribute("aria-disabled") !== "true") {
            control.setAttribute("aria-disabled", "true");
          }
        } else {
          const baseDisabled =
            control.getAttribute("data-notification-base-disabled") === "true";
          if (control.disabled !== baseDisabled) control.disabled = baseDisabled;
          if (control.hasAttribute("data-notification-base-disabled")) {
            control.removeAttribute("data-notification-base-disabled");
          }
          if (!control.disabled && control.hasAttribute("aria-disabled")) {
            control.removeAttribute("aria-disabled");
          }
        }
      }

      function setNativeWindowsControlDisabled(control, disabled) {
        setNotificationControlDisabledReason(control, "native", disabled);
      }

      function refreshTrophyModeNotificationControls(enabled) {
        const active = enabled === true;
        for (const id of ["settings-trophyModeGoldThreshold", "settings-trophyModeSilverThreshold"]) {
          const slider = document.getElementById(id);
          if (slider) slider.disabled = !active;
        }
        const section = document.getElementById(
          "settings-mainNotificationControls",
        );
        if (section) {
          section.classList.toggle("is-trophy-mode-disabled", active);
          section.setAttribute("aria-disabled", active ? "true" : "false");
        }
        for (const controlId of TROPHY_MODE_MAIN_CONTROL_IDS) {
          setNotificationControlDisabledReason(
            document.getElementById(controlId),
            "trophy-mode",
            active,
          );
        }
        window.__refreshNotificationPlacementControls?.();
        if (!active) {
          refreshNativeWindowsNotificationControls();
        }
      }

      function refreshNativeWindowsNotificationControls() {
        window.__refreshNotificationPlacementControls?.();
        for (const mapping of NATIVE_WINDOWS_NOTIFICATION_CONTROL_MAP) {
          const presetSelect = document.getElementById(mapping.presetId);
          if (!presetSelect) continue;
          const isNative = isNativeWindowsPresetValue(presetSelect.value);
          for (const controlId of mapping.controlIds) {
            setNativeWindowsControlDisabled(
              document.getElementById(controlId),
              isNative,
            );
          }
        }
      }

      function applyTrophyModePreference(prefs = {}) {
        const checkbox = document.getElementById(
          "settings-enableTrophyModeCheckbox",
        );
        const enabled = prefs?.trophyModeEnabled === true;
        if (checkbox) {
          checkbox.checked = enabled;
          checkbox.dataset.preferencesHydrated = "1";
        }
        refreshTrophyModeNotificationControls(enabled);
        refreshTrophyModeThresholdControls(prefs);
        for (const id of ["settings-trophyModeGoldThreshold", "settings-trophyModeSilverThreshold"]) {
          const slider = document.getElementById(id);
          if (slider) slider.dataset.preferencesHydrated = "1";
        }
        if (enabled) {
          refreshNativeWindowsNotificationControls();
        }
      }

      function refreshTrophyModeThresholdControls(prefs = getCachedPreferences() || {}) {
        const thresholds = TrophyMode.normalizeTrophyModeThresholds(prefs);
        const silverSlider = document.getElementById("settings-trophyModeSilverThreshold");
        if (silverSlider) silverSlider.min = String(thresholds.trophyModeGoldThreshold + 1);
        for (const [key, value] of Object.entries(thresholds)) {
          const id = `settings-${key}`;
          const slider = document.getElementById(id);
          if (slider) slider.value = String(value);
          const label = document.getElementById(`${id}Value`);
          if (label) label.textContent = `${value}%`;
        }
        const hint = document.getElementById("settings-trophyModeThresholdHint");
        if (hint) hint.textContent = tUi("settings.trophyMode.thresholdHint",
          "Silver: from {gold}% to below {silver}%. Native PlayStation trophy grades stay unchanged.")
          .replace("{gold}", thresholds.trophyModeGoldThreshold)
          .replace("{silver}", thresholds.trophyModeSilverThreshold);
      }

      function populateMainPresetDropdown(presetsData) {
        const presetDropdown = document.getElementById("presetDropdown");
        if (!presetDropdown) return;
        const previousValue = presetDropdown.value;
        presetDropdown.innerHTML = "";

        const defaultPresetsGroup = document.createElement("optgroup");
        defaultPresetsGroup.label = "Default Presets";

        const userPresetsGroup = document.createElement("optgroup");
        userPresetsGroup.label = "Users Presets";

        // Check if we have the new structured format or old format
        if (presetsData?.isStructured) {
          // Handle new structured format with separate folders
          const defaultPresetsList = Array.isArray(presetsData.defaultPresets)
            ? presetsData.defaultPresets
            : Array.isArray(presetsData.scalable)
              ? presetsData.scalable
              : [];
          const userPresetsList = Array.isArray(presetsData.userPresets)
            ? presetsData.userPresets
            : Array.isArray(presetsData.nonScalable)
              ? presetsData.nonScalable
              : [];

          // Add bundled/default presets
          defaultPresetsList.forEach((preset) => {
            const option = document.createElement("option");
            option.value = preset;
            option.textContent = preset;
            defaultPresetsGroup.appendChild(option);
          });

          // Add user presets
          userPresetsList.forEach((preset) => {
            const option = document.createElement("option");
            option.value = preset;
            option.textContent = preset;
            userPresetsGroup.appendChild(option);
          });
        } else {
          // Handle old format for backwards compatibility
          const flatPresets = Array.isArray(presetsData) ? presetsData : [];
          flatPresets.forEach((preset) => {
            const option = document.createElement("option");
            option.value = preset;
            option.textContent = preset;

            // Fallback grouping for flat structures
            if (
              preset === "Modern" ||
              preset === "xqjan" ||
              preset === "Neon Future" ||
              String(preset || "")
                .trim()
                .toLowerCase() === "native windows" ||
              String(preset || "")
                .trim()
                .toLowerCase() === "game bar notifications"
            ) {
              defaultPresetsGroup.appendChild(option);
            } else {
              userPresetsGroup.appendChild(option);
            }
          });
        }

        presetDropdown.appendChild(defaultPresetsGroup);
        presetDropdown.appendChild(userPresetsGroup);
        if (
          previousValue &&
          presetDropdown.querySelector(
            `option[value="${CSS.escape(previousValue)}"]`,
          )
        ) {
          presetDropdown.value = previousValue;
        }
        refreshNativeWindowsNotificationControls();
        populateProgressPresetControl();
      }

      function populateProgressPresetControl(prefs = getCachedPreferences()) {
        const select = document.getElementById("settings-progressPresetDropdown");
        if (!select) return;
        const selected = prefs.progressPreset || "";
        const defaultLabel = tUi("option.settings-progressPresetDropdown.default", "Default Progress Notification");
        const native = document.getElementById("presetDropdown");
        const nativeGroups = [];
        for (const source of native?.querySelectorAll("optgroup") || []) {
          const opts = [];
          for (const option of source.querySelectorAll("option")) {
            if (["native windows", "game bar notifications"].includes(option.value.trim().toLowerCase())) continue;
            opts.push([option.textContent, `native:${option.value}`]);
          }
          if (opts.length) nativeGroups.push([source.label, opts]);
        }
        const sanOpts = cachedSanPresets.map((preset) => [
          preset.displayLabel || preset.label || preset.fileName || preset.id,
          `san:${preset.id}`,
        ]);
        const optionSig = JSON.stringify([defaultLabel, nativeGroups, sanOpts, selected]);
        if (select.dataset.dsOptionSig === optionSig) {
          if (select.value !== selected) select.value = selected;
          applyProgressNotificationMethodPreferences(prefs);
          return;
        }
        select.replaceChildren();
        const original = new Option(defaultLabel, "");
        original.dataset.i18n = "option.settings-progressPresetDropdown.default";
        select.appendChild(original);
        for (const [groupLabel, opts] of nativeGroups) {
          const group = document.createElement("optgroup"); group.label = groupLabel;
          for (const [label, value] of opts) group.appendChild(new Option(label, value));
          select.appendChild(group);
        }
        const san = document.createElement("optgroup"); san.label = "SAN";
        for (const [label, value] of sanOpts) san.appendChild(new Option(label, value));
        if (san.children.length) select.appendChild(san);
        // SAN inventory can arrive after native presets. Retain the stored
        // selection until that inventory finishes, without saving a fallback.
        if (selected && ![...select.options].some(option => option.value === selected)) select.appendChild(new Option(selected, selected));
        select.dataset.dsOptionSig = optionSig;
        select.value = selected;
        applyProgressNotificationMethodPreferences(prefs);
      }

      document.addEventListener("change", (event) => {
        const targetId = String(event.target?.id || "");
        if (
          NATIVE_WINDOWS_NOTIFICATION_CONTROL_MAP.some(
            (mapping) => mapping.presetId === targetId,
          )
        ) {
          refreshNativeWindowsNotificationControls();
        }
      });

      function ensurePresetOptionsLoaded(forceReload = false) {
        if (forceReload) {
          presetOptionsLoadPromise = null;
          window.__settingsOptionsHydrated = false;
        }
        if (presetOptionsLoadPromise) return presetOptionsLoadPromise;
        presetOptionsLoadPromise = window.api
          .loadPresets()
          .then((presetsData) => {
            populateMainPresetDropdown(presetsData);
            const presetDropdown = document.getElementById("presetDropdown");
            if (!presetDropdown || presetDropdown.options.length === 0) {
              throw new Error("No achievement presets were returned.");
            }
            return presetsData;
          })
          .catch((error) => {
            presetOptionsLoadPromise = null;
            logUiEvent("error", "ui:presets:load-failed", {
              error: error?.message || String(error),
            });
            console.error(
              tUi("log.presetsLoadError", "Error loading presets:"),
              error,
            );
            throw error;
          })
          .finally(() => {
            window.__uiPresetsReady = true;
            window.__markUiDataReady?.();
          });
        return presetOptionsLoadPromise;
      }

      window.addEventListener("DOMContentLoaded", () => {
        void ensurePresetOptionsLoaded().catch(() => {});
      });

      document.addEventListener("DOMContentLoaded", function () {
        const testButton = document.getElementById("testAchievementBtn");
        const configList = document.getElementById("configList");
        const presetDropdown = document.getElementById("presetDropdown");
        const positionDropdown = document.getElementById("positionDropdown");

        let position = positionDropdown.value;

        positionDropdown.addEventListener("change", function () {
          position = positionDropdown.value;
        });

        testButton.addEventListener("click", async function () {
          const preset = presetDropdown.value || "default";
          const position = positionDropdown.value;
          const sound = document.getElementById("soundSelect").value;
          const scale = parseFloat(
            document.getElementById("scaleSlider").value,
          );

          stopUiAudioPlayback();
          window.api.showTestNotification({
            ...readNotificationPlacementControls("main"),
            preset,
            position,
            sound,
            scale,
          });
        });
      });
      document.addEventListener("DOMContentLoaded", async function () {
        async function loadConfigs() {
          try {
            await reloadConfigsDropdown(true);
          } catch (error) {
            console.error(
              tUi("log.configLoadError", "Config Load Error:"),
              error,
            );
          }
        }
        configList.addEventListener("change", function () {
          if (deleteConfigBtn) {
            deleteConfigBtn.style.display = configList.value
              ? "inline-block"
              : "none";
          }
          if (blacklistConfigBtn) {
            blacklistConfigBtn.style.display = configList.value
              ? "inline-block"
              : "none";
          }
          if (!configList.value) {
            lastSelectedConfigMeta = null;
            updateBlacklistButtonState(null);
            updateMainSavesButtonState(null);
          }
        });

        deleteConfigBtn.addEventListener("click", async function () {
          const selectedConfig = configList.value;
          if (!selectedConfig) return;
          await deleteConfigByName(selectedConfig);
        });
        blacklistConfigBtn.addEventListener("click", async () => {
          try {
            const selectedConfig = configList.value;
            if (!selectedConfig) return;
            const configMeta =
              lastSelectedConfigMeta ||
              (await window.api.getConfigByName(selectedConfig));
            const targetAppId = configMeta?.appid
              ? String(configMeta.appid)
              : null;
            if (!targetAppId) {
              alert(
                tUi(
                  "alert.missingAppIdConfig",
                  "Missing AppID for this configuration.",
                ),
              );
              return;
            }

            const targetPlatform = configMeta?.platform || null;
            const currentlyBlacklisted = isAppIdInBlacklist(
              targetAppId,
              targetPlatform,
            );
            const removeMode = currentlyBlacklisted;
            const mutationScopes = getBlacklistMutationScopes(
              targetAppId,
              targetPlatform,
              removeMode,
            );

            logUiEvent("info", "ui:blacklist-config:click", {
              configName: selectedConfig,
              appid: targetAppId,
              platform: targetPlatform,
              remove: removeMode,
              scopes: mutationScopes,
            });

            const confirmed = await safeConfirm({
              title: removeMode
                ? tUi("confirm.blacklistRemove.title", "Remove from blacklist")
                : tUi("confirm.blacklistAdd.title", "Add to blacklist"),
              message: removeMode
                ? tUiFmt(
                    "confirm.blacklistRemove.message",
                    { name: selectedConfig },
                    `Remove ${selectedConfig} from blacklist?`,
                  )
                : tUiFmt(
                    "confirm.blacklistAdd.message",
                    { name: selectedConfig },
                    `Ignore ${selectedConfig} and stop tracking it?`,
                  ),
            });
            logUiEvent("info", "ui:blacklist-config:confirm", {
              configName: selectedConfig,
              appid: targetAppId,
              platform: targetPlatform,
              remove: removeMode,
              scopes: mutationScopes,
              confirmed,
            });
            if (!confirmed) return;

            await safeRefocus();

            logUiEvent("info", "ui:blacklist-config:ipc-start", {
              configName: selectedConfig,
              appid: targetAppId,
              platform: targetPlatform,
              scopes: mutationScopes,
              remove: removeMode,
            });
            const response = await window.api.blacklistConfig({
              configName: selectedConfig,
              appid: targetAppId,
              platform: targetPlatform,
              scopes: mutationScopes,
              remove: removeMode,
            });
            logUiEvent(
              response?.success ? "info" : "warn",
              "ui:blacklist-config:ipc-result",
              {
                configName: selectedConfig,
                appid: targetAppId,
                platform: targetPlatform,
                remove: removeMode,
                success: response?.success === true,
                error: response?.error || null,
              },
            );
            if (!response?.success) {
              alert(
                response?.error ||
                  tUi(
                    "alert.blacklistUpdateFailed",
                    "Failed to update blacklist",
                  ),
              );
              return;
            }

            if (response?.blacklistPayload) {
              applyBlacklistPayload(response.blacklistPayload);
            } else {
              await syncBlacklistList();
            }
            renderBlacklistList();

            await reloadConfigsDropdown(true);
            const isNowBlacklisted = response.blacklisted === true;
            if (isNowBlacklisted && !blacklistState.showBlacklisted) {
              configList.value = "";
              setMainConfigSelectionVisual(false);
              setConfigAchievementLanguageVisibility(false);
              refreshGlobalAchievementLanguageOption(false);
              if (languageSelect) {
                languageSelect.value = getGlobalAchievementLanguage();
              }
              [
                "deleteConfigBtn",
                "blacklistConfigBtn",
                "editConfigBtn",
                "playBtn",
              ].forEach((id) => {
                const el = document.getElementById(id);
                if (el) el.style.display = "none";
              });
              document.getElementById("backButton").style.display = "none";
              const tableBody = document.getElementById(
                "achievementsTableBody",
              );
              if (tableBody) tableBody.innerHTML = "";
              const achStats = document.getElementById("achStats");
              if (achStats) achStats.style.display = "none";
              updateMuteProgressUI().catch(() => {});
              try {
                window.api.updateConfig({
                  configName: null,
                  preset: null,
                  position: null,
                });
              } catch {}
              window.__showFallbackLogo?.();
            } else {
              const restoredOption = Array.from(configList.options || []).find(
                (option) => option.value === selectedConfig,
              );
              if (restoredOption) configList.value = selectedConfig;
              configList.dispatchEvent(new Event("change", { bubbles: true }));
            }

            if (typeof buildDashboard === "function") {
              await buildDashboard();
            }
          } catch (err) {
            logUiError("ui:blacklist-config-failed", err);
            alert(
              tUi(
                "alert.blacklistUpdateFailedDetails",
                "Failed to update blacklist. See logs for details.",
              ),
            );
          }
        });
      });

      if (showBlacklistedCheckbox) {
        showBlacklistedCheckbox.addEventListener("change", async (e) => {
          const next = !!e.target.checked;
          try {
            await window.api.savePreferences({
              showBlacklistedGames: next,
            });
            applyShowBlacklistPreference(next);
            await reloadConfigsDropdown(true);
            if (typeof buildDashboard === "function") {
              await buildDashboard();
            }
            await syncBlacklistList();
            renderBlacklistList();
          } catch (err) {
            console.error(
              tUi(
                "log.blacklistVisibilityToggleFailed",
                "Failed to toggle blacklist visibility:",
              ),
              err,
            );
            alert(
              tUi(
                "alert.blacklistVisibilityFailed",
                "Failed to update blacklist visibility setting.",
              ),
            );
            e.target.checked = !next;
          }
        });
      }

      if (addManualBlacklistBtn) {
        addManualBlacklistBtn.addEventListener("click", async () => {
          try {
            const promptResult = await showAppTextPrompt({
              title: tUi("blacklist.manual.title", "Add blacklisted AppIDs"),
              message: tUi(
                "blacklist.manual.message",
                "Enter one or more AppIDs to ignore globally. Separate multiple values with commas, spaces, or new lines.",
              ),
              inputLabel: tUi(
                "blacklist.manual.inputLabel",
                "AppIDs or incorrectly detected UserIDs",
              ),
              inputPlaceholder: tUi(
                "blacklist.manual.placeholder",
                "Example: 123456 or 76561198000000000",
              ),
              inputRequired: true,
              okText: tUi("blacklist.manual.add", "Add to blacklist"),
              cancelText: tUi("appConfirmCancelBtn", "Cancel"),
            });
            if (!promptResult?.confirmed) return;

            const appids = String(promptResult.value || "")
              .split(/[\s,;]+/)
              .map((value) => value.trim())
              .filter(Boolean);
            if (!appids.length) {
              showNotification(
                tUi("blacklist.manual.empty", "Enter at least one AppID."),
                "#ff9800",
              );
              return;
            }

            addManualBlacklistBtn.disabled = true;
            logUiEvent("info", "ui:blacklist-add-manual:ipc-start", {
              count: appids.length,
            });
            const response = window.api?.addManualBlacklistedAppIds
              ? await window.api.addManualBlacklistedAppIds(appids)
              : await window.api?.invoke?.("blacklist:add-manual", { appids });
            if (!response?.success) {
              throw new Error(
                response?.error ||
                  tUi(
                    "alert.blacklistManualAddFailed",
                    "Failed to add AppIDs to the blacklist.",
                  ),
              );
            }

            const added = Array.isArray(response.added)
              ? response.added.length
              : 0;
            const duplicates = Array.isArray(response.duplicates)
              ? response.duplicates.length
              : 0;
            const invalid = Array.isArray(response.invalid)
              ? response.invalid.length
              : 0;
            if (response.blacklistPayload) {
              applyBlacklistPayload(response.blacklistPayload);
            } else {
              await syncBlacklistList();
            }
            renderBlacklistList();

            if (added > 0) {
              await reloadConfigsDropdown(true);
              if (typeof buildDashboard === "function") {
                await buildDashboard();
              }
            }

            showNotification(
              tUiFmt(
                "blacklist.manual.result",
                {
                  added: String(added),
                  duplicates: String(duplicates),
                  invalid: String(invalid),
                },
                `Added: ${added}. Already blacklisted: ${duplicates}. Invalid: ${invalid}.`,
              ),
              invalid > 0 ? "#ff9800" : "#4CAF50",
            );
            logUiEvent("info", "ui:blacklist-add-manual:complete", {
              added,
              duplicates,
              invalid,
            });
          } catch (err) {
            logUiError("ui:blacklist-add-manual-failed", err);
            alert(
              err?.message ||
                tUi(
                  "alert.blacklistManualAddFailed",
                  "Failed to add AppIDs to the blacklist.",
                ),
            );
          } finally {
            addManualBlacklistBtn.disabled = false;
          }
        });
      }

      if (resetBlacklistBtn) {
        resetBlacklistBtn.addEventListener("click", async () => {
          try {
            logUiEvent("info", "ui:blacklist-reset:click");
            const confirmed = await safeConfirm({
              title: tUi("confirm.blacklistReset.title", "Reset blacklist"),
              message: tUi(
                "confirm.blacklistReset.message",
                "Remove all blacklisted games?",
              ),
            });
            logUiEvent("info", "ui:blacklist-reset:confirm", { confirmed });
            if (!confirmed) return;

            await safeRefocus();
            logUiEvent("info", "ui:blacklist-reset:ipc-start");
            const response = await window.api.resetBlacklist();
            logUiEvent(
              response?.success ? "info" : "warn",
              "ui:blacklist-reset:ipc-result",
              {
                success: response?.success === true,
                error: response?.error || null,
              },
            );
            await syncBlacklistList();
            renderBlacklistList();
            await reloadConfigsDropdown(true);
            if (typeof buildDashboard === "function") {
              await buildDashboard();
            }
          } catch (err) {
            logUiError("ui:blacklist-reset-failed", err);
            alert(
              err?.message ||
                tUi("alert.blacklistResetFailed", "Failed to reset blacklist"),
            );
          }
        });
      }

      //Dashboard
      function enableDashboardHoverSync() {
        const grid = document.getElementById("dashboardBody");
        if (!grid || grid.__hoverSyncBound) return;
        grid.__hoverSyncBound = true;

        let raf = 0;
        let rafCard = null;
        let lastCard = null;
        const search = document.getElementById("dashboardSearchInput");

        const activateFromHover = (card) => {
          raf = 0;
          rafCard = null;
          if (window.__dashboardInputMode === "navigation") return;
          if (!card || (card === lastCard && card.classList.contains("active"))) return;
          lastCard = card;

          const name = card.getAttribute("data-name") || "";
          if (typeof window.setActiveCard === "function") {
            window.setActiveCard(name, card);
            try {
              card.querySelector(".dash-play")?.classList.add("force-show");
            } catch {}
          } else {
            try {
              grid.querySelectorAll(".dash-card").forEach((c) =>
                c.querySelector(".dash-play")?.classList.remove("force-show"),
              );
              card.querySelector(".dash-play")?.classList.add("force-show");
            } catch {}
          }

          const searchFocused = document.activeElement === search;
          const shouldFocus =
            !searchFocused && !isSettingsOpen() && window.__dashboardOpen &&
            !document.getElementById("dashboardPanel")?.matches(".has-game-preview,.has-game-page");

          if (shouldFocus && document.activeElement !== card) {
            window.__dashboardHoverFocusCard = card;
            card.focus({ preventScroll: true });
            setTimeout(() => {
              if (window.__dashboardHoverFocusCard === card) {
                window.__dashboardHoverFocusCard = null;
              }
            }, 0);
          }
        };

        const syncHoveredCard = (e) => {
          if (!window.__dashboardOpen || e.pointerType === "touch" || e.buttons)
            return;
          if (e.type === "pointerover" && document.getElementById("dashboardPanel")?.matches(".has-game-preview,.has-game-page")) return;

          const card = e.target.closest(".dash-card");
          if (!card || !grid.contains(card)) return;
          if (raf && rafCard === card) return;
          if (card === lastCard && card.classList.contains("active")) {
            if (raf) {
              cancelAnimationFrame(raf);
              raf = 0;
              rafCard = null;
            }
            return;
          }

          cancelAnimationFrame(raf);
          rafCard = card;
          raf = requestAnimationFrame(() => activateFromHover(card));
        };
        grid.addEventListener("pointerover", syncHoveredCard, { passive: true });
        grid.addEventListener("pointermove", syncHoveredCard, { passive: true });
      }

      (function () {
        window.api.onAchievementsMissing(() => {
          // Missing schema is represented directly in the details pane
          // via an empty table and 0 / 0 stats, so avoid extra UI noise here.
        });
      })();

      async function clearSelectedConfigLikeBack(options = {}) {
        const configList = document.getElementById("configList");
        const backButton = document.getElementById("backButton");
        const expectedConfig = sanitizeOptionalConfigName(
          options?.expectedConfig,
        );
        const currentConfig = sanitizeOptionalConfigName(configList?.value);
        if (expectedConfig && currentConfig !== expectedConfig) {
          logUiEvent("info", "ui:auto-deselect:skip-config-mismatch", {
            expectedConfig,
            currentConfig: currentConfig || null,
          });
          return false;
        }

        configChangeRequestSeq += 1;
        autoSelectUiSequence += 1;
        autoSelectPendingName = "";
        clearWatcherAutoSelect();
        clearConfigUiSelectionState(currentConfig || expectedConfig);
        clearAppNavigationAchievementTarget();
        lastSelectedConfigMeta = null;
        window.__cancelEmbeddedCoverLoads?.();

        if (configList) configList.value = "";
        setMainConfigSelectionVisual(false);
        if (backButton) {
          backButton.classList.add("hidden");
          backButton.style.display = "none";
        }
        const selectOption = configList?.querySelector?.('option[value=""]');
        if (selectOption) {
          selectOption.selected = true;
          selectOption.disabled = true;
        }

        const hide = (id) => {
          const el = document.getElementById(id);
          if (el) el.style.display = "none";
        };
        hide("deleteConfigBtn");
        hide("editConfigBtn");
        hide("playBtn");
        hide("achStats");
        hide("blacklistConfigBtn");
        hide("muteProgressRow");
        setConfigAchievementLanguageVisibility(false);
        refreshGlobalAchievementLanguageOption(false);
        if (languageSelect) {
          languageSelect.value = getGlobalAchievementLanguage();
        }
        const tableBody = document.getElementById("achievementsTableBody");
        if (tableBody) tableBody.innerHTML = "";
        updateMainPlayButtonState(null);
        updateBlacklistButtonState(null);
        setAchievementsHeaderVisible(false);
        updateMuteProgressUI().catch(() => {});
        window.__showFallbackLogo?.();
        window.__setEmbeddedPlatinumBadgeByConfig?.(null);

        if (options?.skipMainClear !== true) {
          try {
            await window.api.clearActiveConfig({
              reason: options?.reason || "back-button",
              configName: currentConfig || expectedConfig,
            });
          } catch (error) {
            logUiEvent("warn", "ui:config-clear:failed", {
              reason: options?.reason || "back-button",
              configName: currentConfig || expectedConfig || null,
              error: error?.message || String(error),
            });
          }
        }

        try {
          await loadPreferencesCached();
          const prefs = getCachedPreferences();
          if (prefs?.showDashboardOnStart) {
            await window.openDashboard?.();
          }
        } catch (e) {
          console.warn(
            tUi(
              "log.dashboardOpenAfterBackFailed",
              "Cannot open Dashboard after Back:",
            ),
            e,
          );
        }
        return true;
      }

      document.getElementById("backButton").addEventListener("click", () => {
        void clearSelectedConfigLikeBack({ reason: "back-button" });
      });

      function handleOverlayToggleShortcutFromUi() {
        const selectedConfig =
          String(document.getElementById("configList").value || "").trim() ||
          null;
        window.api.toggleOverlay(selectedConfig);
        return true;
      }

      window.api.onToggleOverlayShortcut(() => {
        handleOverlayToggleShortcutFromUi();
      });

      configList.addEventListener("change", () => {
        if (!configList.value) return;

        if (backButton) {
          backButton.classList.remove("hidden");
          backButton.style.display = "inline-block";
        }
        if (deleteConfigBtn) deleteConfigBtn.style.display = "inline-block";
        if (editConfigBtn) editConfigBtn.style.display = "inline-block";
        if (blacklistConfigBtn)
          blacklistConfigBtn.style.display = "inline-block";
        updateMuteProgressUI().catch(() => {});
        resetConfigForm();
      });
