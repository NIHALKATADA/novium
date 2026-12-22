
      window.addEventListener("DOMContentLoaded", async () => {
        try {
          await loadPreferencesCached();
          const prefs = getCachedPreferences();
          applySettingsCompactMode(prefs.settingsCompactMode);
          await loadAppThemeRegistry();
          applyAppTheme(prefs.appTheme);
          applyHardwareAccelerationPreference(
            prefs?.disableHardwareAcceleration,
          );
          const storedUiLang = normalizeLangValue(
            prefs.uiLanguage || prefs.language || "english",
          );
          achievementLanguageManual = prefs.achievementLanguageManual === true;
          await applyUiLanguage(storedUiLang);
          bindSettingsProjectLinks();
          await loadAppVersionLabel();
          const storedAchLang = normalizeLangValue(
            prefs.language ||
              localStorage.getItem("preferredLanguage") ||
              "english",
          );
          if (!achievementLanguageManual) {
            await applyAchievementLanguage(storedUiLang, {
              manual: false,
              scope: "global",
            });
          } else {
            await applyAchievementLanguage(storedAchLang, {
              manual: false,
              scope: "global",
            });
          }
          renderSteamApiKeyStatusFromPrefs(prefs);
          applyShowBlacklistPreference(prefs?.showBlacklistedGames);
          if (prefs) {
            if (prefs.position)
              document.getElementById("positionDropdown").value =
                prefs.position;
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
            if (prefs.progressPosition) {
              const el = document.getElementById(
                "settings-progressPositionDropdown",
              );
              if (el) el.value = prefs.progressPosition;
            }
            applyProgressNotificationMethodPreferences(prefs);
            applyRareNotificationPreferences(prefs);
            applyNotificationTogglePreferences(prefs);
            notificationPlacementControls.hydrate(prefs);
            void notificationMonitorControls.refresh();
            applyNotificationClickRedirectPreferences(prefs);
            const hiddenPlatPos = document.getElementById(
              "platinumPositionValue",
            );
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
            const hiddenPlatPreset = document.getElementById(
              "platinumPresetValue",
            );
            if (prefs.platinumPreset) {
              const el = document.getElementById(
                "settings-platinumPresetDropdown",
              );
              if (el) el.value = prefs.platinumPreset;
            }
            if (hiddenPlatPreset) {
              hiddenPlatPreset.value =
                prefs.platinumPreset ||
                hiddenPlatPreset.value ||
                prefs.preset ||
                "default";
            }
            const hiddenPlatSound =
              document.getElementById("platinumSoundValue");
            if (prefs.platinumSound) {
              const el = document.getElementById(
                "settings-platinumSoundSelect",
              );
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
              const cb1 = document.getElementById(
                "settings-disablePlaytimeCheckbox",
              );
              if (cb1) cb1.checked = prefs.disablePlaytime;
            }
            if (prefs.disablePlatinum !== undefined) {
              const cb = document.getElementById(
                "settings-disablePlatinumCheckbox",
              );
              if (cb) cb.checked = prefs.disablePlatinum;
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
            if (prefs?.overlayShortcut) {
              document.getElementById("overlay-shortcut-btn").textContent =
                prefs.overlayShortcut;
            } else {
              document.getElementById("overlay-shortcut-btn").textContent = tUi(
                "overlay-shortcut-btn",
                "Set Shortcut",
              );
            }
            updateOverlayControllerShortcutUiFromPrefs(prefs);
            updateOverlayControllerControlModeShortcutUiFromPrefs(prefs);
            if (prefs?.overlayInteractShortcut) {
              document.getElementById(
                "overlay-interact-shortcut-btn",
              ).textContent = formatInteractShortcutLabel(
                prefs.overlayInteractShortcut,
              );
            } else {
              document.getElementById(
                "overlay-interact-shortcut-btn",
              ).textContent = formatInteractShortcutLabel(
                DEFAULT_OVERLAY_INTERACT_SHORTCUT,
              );
            }

            const ssInput = document.getElementById(
              "settings-screenshotFolder",
            );
            const ssButton = document.getElementById(
              "settings-selectScreenshotFolder",
            );
            const ssResetButton = document.getElementById(
              "settings-resetScreenshotFolderBtn",
            );
            if (ssInput) {
              ssInput.value = prefs?.screenshotFolder || "";
            }
            if (ssButton) {
              ssButton.addEventListener("click", async () => {
                const dir = await window.api.selectScreenshotFolder();
                if (dir) {
                  await window.api.savePreferences({ screenshotFolder: dir });
                  ssInput.value = dir;
                  console.log(
                    tUi("log.screenshotFolderSet", "Screenshot folder set to:"),
                    dir,
                  );
                }
              });
            }
            if (ssResetButton) {
              ssResetButton.addEventListener("click", async () => {
                const dir = await window.api.getDefaultScreenshotFolder();
                if (!dir) return;
                await window.api.savePreferences({ screenshotFolder: dir });
                ssInput.value = dir;
                console.log(
                  tUi("log.screenshotFolderSet", "Screenshot folder set to:"),
                  dir,
                );
              });
            }

            const dsCb = document.getElementById(
              "settings-disableScreenshotCheckbox",
            );
            if (dsCb) {
              dsCb.checked = !!(prefs && prefs.disableAchievementScreenshot);
              dsCb.addEventListener("change", async (e) => {
                await window.api.savePreferences({
                  disableAchievementScreenshot: e.target.checked,
                });
              });
            }

            const recordInput = document.getElementById(
              "settings-recordFolder",
            );
            const recordButton = document.getElementById(
              "settings-selectRecordFolder",
            );
            const recordResetButton = document.getElementById(
              "settings-resetRecordFolderBtn",
            );
            if (recordInput) {
              recordInput.value = prefs?.recordsFolder || "";
            }
            if (recordButton) {
              recordButton.addEventListener("click", async () => {
                const dir = await window.api.selectRecordFolder();
                if (!dir) return;
                await window.api.savePreferences({ recordsFolder: dir });
                recordInput.value = dir;
                console.log(
                  tUi("log.recordFolderSet", "Record folder set to:"),
                  dir,
                );
              });
            }
            if (recordResetButton) {
              recordResetButton.addEventListener("click", async () => {
                const dir = await window.api.getDefaultRecordFolder();
                if (!dir) return;
                await window.api.savePreferences({ recordsFolder: dir });
                recordInput.value = dir;
                console.log(
                  tUi("log.recordFolderSet", "Record folder set to:"),
                  dir,
                );
              });
            }

            const recordFpsSelect = document.getElementById(
              "settings-recordFpsSelect",
            );
            window.ReplayRecordingControls?.init(prefs);
            if (recordFpsSelect) {
              recordFpsSelect.value =
                prefs?.recordFps === "unlocked"
                  ? "unlocked"
                  : Number(prefs?.recordFps) === 60 ? "60" : "30";
              recordFpsSelect.addEventListener("change", async (e) => {
                await window.api.savePreferences({
                  recordFps: e.target.value === "unlocked" ? "unlocked" : Number(e.target.value),
                });
              });
            }

            const recordDurationSelect = document.getElementById(
              "settings-recordDurationSelect",
            );
            if (recordDurationSelect) {
              const duration = Number(prefs?.recordDurationSeconds);
              recordDurationSelect.value = [10, 15, 20, 25, 30].includes(
                duration,
              )
                ? String(duration)
                : "20";
              recordDurationSelect.addEventListener("change", async (e) => {
                await window.api.savePreferences({
                  recordDurationSeconds: Number(e.target.value),
                });
              });
            }

            const disableRecordCheckbox = document.getElementById(
              "settings-disableRecordCheckbox",
            );
            if (disableRecordCheckbox) {
              disableRecordCheckbox.checked =
                prefs?.disableAchievementRecords === true;
              disableRecordCheckbox.addEventListener("change", async (e) => {
                await window.api.savePreferences({
                  disableAchievementRecords: e.target.checked,
                });
              });
            }
          }

          const steamApiKeyInput = document.getElementById(
            "settings-steamApiKeyInput",
          );
          const steamApiKeySaveBtn = document.getElementById(
            "settings-steamApiKeySave",
          );
          const steamApiKeyClearBtn = document.getElementById(
            "settings-steamApiKeyClear",
          );

          steamApiKeySaveBtn.addEventListener("click", async () => {
            const input = document.getElementById("settings-steamApiKeyInput");
            if (!input) return;
            const raw = input.value.trim();
            if (!raw || raw === input.placeholder) return;

            try {
              await window.api.savePreferences({ steamApiKey: raw });
              await refreshSteamApiKeyStatus();
              console.log(tUi("log.steamApiKeySaved", "Steam API key saved."));
            } catch (err) {
              console.error(
                tUi("log.steamApiKeySaveError", "Steam API key save error:"),
                err,
              );
            }
          });

          if (steamApiKeyClearBtn) {
            steamApiKeyClearBtn.addEventListener("click", async () => {
              const confirmed = await safeConfirm({
                title: tUi(
                  "confirm.steamApiRemove.title",
                  "Remove Steam API key",
                ),
                message: tUi(
                  "confirm.steamApiRemove.message",
                  "Remove the stored Steam API key?",
                ),
              });
              if (!confirmed) return;
              try {
                await window.api.savePreferences({ steamApiKey: "" });
                if (steamApiKeyInput) steamApiKeyInput.value = "";
                await refreshSteamApiKeyStatus();
              } catch (err) {
                console.error(
                  tUi(
                    "log.steamApiKeyClearError",
                    "Steam API key clear error:",
                  ),
                  err,
                );
              }
            });
          }

          const steamOfficialAccountSelect = document.getElementById(
            "settings-steamOfficialAccountSelect",
          );
          if (
            steamOfficialAccountSelect &&
            !steamOfficialAccountSelect.dataset.bound
          ) {
            steamOfficialAccountSelect.dataset.bound = "1";
            steamOfficialAccountSelect.addEventListener("change", async (e) => {
              const nextSteamId = String(e.target.value || "").trim();
              try {
                await window.api.savePreferences({
                  steamOfficialSteamId: nextSteamId,
                });
                window.bumpDashboardSummaryPlatformRevision?.("steam-official");
                try {
                  await window.api.invalidateDashboardSummaryPlatform?.(
                    "steam-official",
                  );
                } catch {}
                await loadPreferencesCached().catch(() => {});
                await syncSteamOfficialAccountDropdown(getCachedPreferences());
                const selectedName =
                  document.getElementById("configList")?.value || "";
                const selectedMeta = selectedName
                  ? configMetaIndex.get(selectedName) || lastSelectedConfigMeta
                  : null;
                if (
                  selectedName &&
                  String(selectedMeta?.platform || "").toLowerCase() ===
                    "steam-official" &&
                  typeof buildMainAchievementsTable === "function"
                ) {
                  const lang = getCurrentAchievementLanguage();
                  await buildMainAchievementsTable(selectedName, lang).catch(
                    () => {},
                  );
                }
                if (
                  typeof window.refreshSteamOfficialDashboardAfterAccountChange ===
                  "function"
                ) {
                  await window
                    .refreshSteamOfficialDashboardAfterAccountChange()
                    .catch(() => {});
                }
              } catch (err) {
                logUiError("ui:steam-official-account-change-failed", err);
                await loadPreferencesCached().catch(() => {});
                await syncSteamOfficialAccountDropdown(
                  getCachedPreferences(),
                ).catch(() => {});
              }
            });
          }

          const getEpicOfficialImportMessage = (result) => {
            const status = result?.partial
              ? tUiFmt(
                  "settings.epicOfficialAccount.importPartial",
                  { count: Number(result.failed) || 0 },
                  "Epic library import completed with errors ({count}).",
                )
              : result?.success
                ? tUi(
                    "settings.epicOfficialAccount.importSuccess",
                    "Epic library imported.",
                  )
                : tUi(
                    "settings.epicOfficialAccount.importFailed",
                    "Epic library import failed.",
                  );
            if (!Number.isFinite(Number(result?.totalAssets))) return status;
            const stats = tUiFmt(
              "settings.epicOfficialAccount.importStats",
              {
                created: Number(result.created) || 0,
                updated: Number(result.updated) || 0,
                unchanged: Number(result.skippedUnchanged) || 0,
                withoutAchievements: Number(result.withoutAchievements) || 0,
                blacklisted: Number(result.blacklistedSkipped) || 0,
              },
              "Created {created}, updated {updated}, unchanged {unchanged}, without achievements {withoutAchievements}, blacklisted {blacklisted}.",
            );
            return `${status} ${stats}`;
          };

          const epicOfficialConnectBtn = document.getElementById(
            "settings-epicOfficialConnectBtn",
          );
          if (epicOfficialConnectBtn && !epicOfficialConnectBtn.dataset.bound) {
            epicOfficialConnectBtn.dataset.bound = "1";
            epicOfficialConnectBtn.addEventListener("click", async () => {
              epicOfficialConnectBtn.disabled = true;
              const statusEl = document.getElementById(
                "settings-epicOfficialAccountStatus",
              );
              if (statusEl) {
                statusEl.textContent = tUi(
                  "settings.epicOfficialAccount.connecting",
                  "Connecting...",
                );
              }
              try {
                const result = await window.api.connectEpicOfficial();
                if (!result?.success) {
                  showNotification(
                    result?.error ||
                      tUi(
                        "settings.epicOfficialAccount.connectFailed",
                        "Epic connection failed.",
                      ),
                    "#f44336",
                  );
                } else if (window.api?.importEpicOfficialLibrary) {
                  if (statusEl) {
                    statusEl.textContent = tUi(
                      "settings.epicOfficialAccount.importing",
                      "Importing library...",
                    );
                  }
                  try {
                    const importResult =
                      await window.api.importEpicOfficialLibrary();
                    if (importResult?.success) {
                      showNotification(
                        getEpicOfficialImportMessage(importResult),
                        importResult?.partial ? "#FFC107" : "#4CAF50",
                      );
                      if (typeof reloadConfigsDropdown === "function") {
                        await reloadConfigsDropdown(true).catch(() => {});
                      }
                      if (typeof window.refreshFoldersList === "function") {
                        window.refreshFoldersList();
                      }
                    } else {
                      showNotification(
                        tUi(
                          "settings.epicOfficialAccount.importFailedAfterConnect",
                          "Epic connected, but library import failed. Retry with Import Epic Library.",
                        ),
                        "#FFC107",
                      );
                    }
                  } catch (err) {
                    showNotification(
                      tUi(
                        "settings.epicOfficialAccount.importFailedAfterConnect",
                        "Epic connected, but library import failed. Retry with Import Epic Library.",
                      ),
                      "#FFC107",
                    );
                  }
                }
              } finally {
                epicOfficialConnectBtn.disabled = false;
                await syncEpicOfficialAccountStatus();
              }
            });
          }

          const epicOfficialDisconnectBtn = document.getElementById(
            "settings-epicOfficialDisconnectBtn",
          );
          if (
            epicOfficialDisconnectBtn &&
            !epicOfficialDisconnectBtn.dataset.bound
          ) {
            epicOfficialDisconnectBtn.dataset.bound = "1";
            epicOfficialDisconnectBtn.addEventListener("click", async () => {
              const result = await window.api.disconnectEpicOfficial();
              if (!result?.success) {
                showNotification(
                  result?.error ||
                    tUi(
                      "settings.epicOfficialAccount.disconnectFailed",
                      "Epic disconnect failed.",
                    ),
                  "#f44336",
                );
              }
              await syncEpicOfficialAccountStatus();
            });
          }

          const epicOfficialImportLibraryBtn = document.getElementById(
            "settings-epicOfficialImportLibraryBtn",
          );
          if (
            epicOfficialImportLibraryBtn &&
            !epicOfficialImportLibraryBtn.dataset.bound
          ) {
            epicOfficialImportLibraryBtn.dataset.bound = "1";
            epicOfficialImportLibraryBtn.addEventListener("click", async () => {
              epicOfficialImportLibraryBtn.disabled = true;
              try {
                const result = await window.api.importEpicOfficialLibrary();
                showNotification(
                  getEpicOfficialImportMessage(result),
                  result?.partial
                    ? "#FFC107"
                    : result?.success
                      ? "#4CAF50"
                      : "#f44336",
                );
                if (result?.success) {
                  if (typeof reloadConfigsDropdown === "function") {
                    await reloadConfigsDropdown(true).catch(() => {});
                  }
                  if (typeof window.refreshFoldersList === "function") {
                    window.refreshFoldersList();
                  }
                }
              } catch (err) {
                showNotification(
                  tUi(
                    "settings.epicOfficialAccount.importFailed",
                    "Epic library import failed.",
                  ),
                  "#f44336",
                );
              } finally {
                epicOfficialImportLibraryBtn.disabled = false;
                await syncEpicOfficialAccountStatus();
              }
            });
          }

          const xboxPcConnectBtn = document.getElementById(
            "settings-xboxPcConnectBtn",
          );
          if (xboxPcConnectBtn && !xboxPcConnectBtn.dataset.bound) {
            xboxPcConnectBtn.dataset.bound = "1";
            xboxPcConnectBtn.addEventListener("click", async () => {
              xboxPcConnectBtn.disabled = true;
              try {
                const result = await window.api.connectXboxPc();
                showNotification(
                  result?.success
                    ? tUiFmt(
                        "settings.xboxPc.connectSuccess",
                        {
                          account:
                            result.gamertag || result.xuid || "Xbox Network",
                        },
                        `Xbox PC connected: ${result.gamertag || result.xuid || "Xbox Network"}`,
                      )
                    : tUi(
                        "settings.xboxPc.connectFailed",
                        "Xbox PC connection failed.",
                      ),
                  result?.success ? "#4CAF50" : "#f44336",
                );
              } finally {
                await syncXboxPcStatus();
              }
            });
          }

          const xboxPcDisconnectBtn = document.getElementById(
            "settings-xboxPcDisconnectBtn",
          );
          if (xboxPcDisconnectBtn && !xboxPcDisconnectBtn.dataset.bound) {
            xboxPcDisconnectBtn.dataset.bound = "1";
            xboxPcDisconnectBtn.addEventListener("click", async () => {
              const result = await window.api.disconnectXboxPc();
              if (!result?.success) {
                showNotification(
                  tUi(
                    "settings.xboxPc.disconnectFailed",
                    "Xbox PC disconnect failed.",
                  ),
                  "#f44336",
                );
              }
              await syncXboxPcStatus();
            });
          }

          const xboxPcImportBtn = document.getElementById(
            "settings-xboxPcImportBtn",
          );
          if (xboxPcImportBtn && !xboxPcImportBtn.dataset.bound) {
            xboxPcImportBtn.dataset.bound = "1";
            xboxPcImportBtn.addEventListener("click", async () => {
              xboxPcImportBtn.disabled = true;
              try {
                const result = await window.api.importXboxPcLibrary();
                showNotification(
                  result?.success
                    ? tUiFmt(
                        "settings.xboxPc.importComplete",
                        {
                          created: Number(result.created) || 0,
                          updated: Number(result.updated) || 0,
                          skipped: Number(result.skipped) || 0,
                          failed: Number(result.failed) || 0,
                        },
                        `Xbox PC import complete. Created ${Number(result.created) || 0}, updated ${Number(result.updated) || 0}, skipped ${Number(result.skipped) || 0}, failed ${Number(result.failed) || 0}.`,
                      )
                    : tUi(
                        "settings.xboxPc.importFailed",
                        "Xbox PC library import failed.",
                      ),
                  result?.success ? "#4CAF50" : "#f44336",
                );
                if (result?.success) {
                  if (typeof reloadConfigsDropdown === "function") {
                    await reloadConfigsDropdown(true).catch(() => {});
                  }
                  if (typeof window.refreshFoldersList === "function") {
                    window.refreshFoldersList();
                  }
                }
              } catch (error) {
                showNotification(
                  tUi(
                    "settings.xboxPc.importFailed",
                    "Xbox PC library import failed.",
                  ),
                  "#f44336",
                );
              }
              await syncXboxPcStatus();
            });
          }

          const retroAchievementsConnectBtn = document.getElementById(
            "settings-retroAchievementsConnectBtn",
          );
          if (
            retroAchievementsConnectBtn &&
            !retroAchievementsConnectBtn.dataset.bound
          ) {
            retroAchievementsConnectBtn.dataset.bound = "1";
            retroAchievementsConnectBtn.addEventListener("click", async () => {
              const usernameInput = document.getElementById(
                "settings-retroAchievementsUsernameInput",
              );
              const apiKeyInput = document.getElementById(
                "settings-retroAchievementsApiKeyInput",
              );
              const username = String(usernameInput?.value || "").trim();
              const webApiKey = String(apiKeyInput?.value || "").trim();
              if (!username || !webApiKey) {
                showNotification(
                  tUi(
                    "settings.retroAchievements.credentialsRequired",
                    "Enter your RetroAchievements username and Web API key.",
                  ),
                  "#f44336",
                );
                return;
              }

              retroAchievementsConnectBtn.disabled = true;
              try {
                const result = await window.api.connectRetroAchievements({
                  username,
                  webApiKey,
                });
                if (result?.success && apiKeyInput) apiKeyInput.value = "";
                showNotification(
                  result?.success
                    ? tUiFmt(
                        "settings.retroAchievements.connectSuccess",
                        { account: result.username || username },
                        `RetroAchievements connected: ${result.username || username}`,
                      )
                    : result?.error ||
                        tUi(
                          "settings.retroAchievements.connectFailed",
                          "RetroAchievements connection failed.",
                        ),
                  result?.success ? "#4CAF50" : "#f44336",
                );
              } catch (error) {
                showNotification(
                  error?.message ||
                    tUi(
                      "settings.retroAchievements.connectFailed",
                      "RetroAchievements connection failed.",
                    ),
                  "#f44336",
                );
              } finally {
                await syncRetroAchievementsStatus();
              }
            });
          }

          const retroAchievementsDisconnectBtn = document.getElementById(
            "settings-retroAchievementsDisconnectBtn",
          );
          if (
            retroAchievementsDisconnectBtn &&
            !retroAchievementsDisconnectBtn.dataset.bound
          ) {
            retroAchievementsDisconnectBtn.dataset.bound = "1";
            retroAchievementsDisconnectBtn.addEventListener(
              "click",
              async () => {
                const result = await window.api.disconnectRetroAchievements();
                if (!result?.success) {
                  showNotification(
                    result?.error ||
                      tUi(
                        "settings.retroAchievements.disconnectFailed",
                        "RetroAchievements disconnect failed.",
                      ),
                    "#f44336",
                  );
                }
                await syncRetroAchievementsStatus();
              },
            );
          }

          const retroAchievementsImportBtn = document.getElementById(
            "settings-retroAchievementsImportBtn",
          );
          if (
            retroAchievementsImportBtn &&
            !retroAchievementsImportBtn.dataset.bound
          ) {
            retroAchievementsImportBtn.dataset.bound = "1";
            retroAchievementsImportBtn.addEventListener("click", async () => {
              retroAchievementsImportBtn.disabled = true;
              try {
                const result =
                  await window.api.importRetroAchievementsLibrary();
                showNotification(
                  result?.success
                    ? tUiFmt(
                        "settings.retroAchievements.importComplete",
                        {
                          created: Number(result.created) || 0,
                          updated: Number(result.updated) || 0,
                          skipped: Number(result.skipped) || 0,
                          failed: Number(result.failed) || 0,
                        },
                        `RetroAchievements import complete. Created ${Number(result.created) || 0}, updated ${Number(result.updated) || 0}, skipped ${Number(result.skipped) || 0}, failed ${Number(result.failed) || 0}.`,
                      )
                    : result?.message ||
                        tUi(
                          "settings.retroAchievements.importFailed",
                          "RetroAchievements library import failed.",
                        ),
                  result?.success ? "#4CAF50" : "#f44336",
                );
                if (result?.success) {
                  if (typeof reloadConfigsDropdown === "function") {
                    await reloadConfigsDropdown(true).catch(() => {});
                  }
                  if (typeof window.refreshFoldersList === "function") {
                    window.refreshFoldersList();
                  }
                }
              } catch (error) {
                showNotification(
                  error?.message ||
                    tUi(
                      "settings.retroAchievements.importFailed",
                      "RetroAchievements library import failed.",
                    ),
                  "#f44336",
                );
              } finally {
                await syncRetroAchievementsStatus();
              }
            });
          }
        } catch (e) {
          console.warn(
            tUi("log.settingsLoadFailed", "Settings cannot be loaded:"),
            e,
          );
          try {
            window.__dashboardShowOnStart = false;
            if (typeof window.__maybeHideBootLoading === "function") {
              window.__maybeHideBootLoading();
            }
          } catch {}
        }
      });

      window.addEventListener("DOMContentLoaded", async () => {
        await loadPreferencesCached();
        const prefs = getCachedPreferences();
        renderSteamApiKeyStatusFromPrefs(prefs);
        await syncEpicOfficialAccountStatus();
        await syncXboxPcStatus();
        await syncRetroAchievementsStatus();
        renderSchemaLanguageSelection(prefs);
        bindSchemaLanguageSelectionEvents();
        const startMaxEl = document.getElementById(
          "settings-startMaximizedCheckbox",
        );
        if (startMaxEl) {
          startMaxEl.checked = !!prefs.startMaximized;
          startMaxEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              startMaximized: e.target.checked,
            });
            console.log(
              e.target.checked
                ? tUi("log.appStartMaximized", "App will start maximized")
                : tUi(
                    "log.appStartMaximizeDisabled",
                    "App will not force maximize on startup",
                  ),
            );
          });
        }
        const startInTrayEl = document.getElementById(
          "settings-startInTrayCheckbox",
        );
        if (startInTrayEl) {
          startInTrayEl.checked = !!prefs.startInTray;
          startInTrayEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({ startInTray: e.target.checked });
            console.log(
              e.target.checked
                ? tUi("log.appStartInTray", "App will start in tray")
                : tUi("log.appShowOnStartup", "App will show on startup"),
            );
          });
        }
        const closeToTrayEl = document.getElementById(
          "settings-closeToTrayCheckbox",
        );
        if (closeToTrayEl) {
          closeToTrayEl.checked = !!prefs.closeToTray;
          closeToTrayEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({ closeToTray: e.target.checked });
            console.log(
              e.target.checked
                ? tUi("log.appCloseToTray", "App will close to tray")
                : tUi("log.appCloseFully", "App will close fully"),
            );
          });
        }
        const minimizeToTrayOnPlayEl = document.getElementById("settings-minimizeToTrayOnPlayCheckbox");
        if (minimizeToTrayOnPlayEl) {
          minimizeToTrayOnPlayEl.checked = prefs.minimizeToTrayOnPlay === true;
          minimizeToTrayOnPlayEl.addEventListener("change", async (event) => {
            const enabled = event.target.checked;
            minimizeToTrayOnPlayEl.disabled = true;
            try {
              const saved = await window.api.savePreferences({ minimizeToTrayOnPlay: enabled });
              const stored = saved?.minimizeToTrayOnPlay === true;
              window.__preferencesCache = { ...getCachedPreferences(), minimizeToTrayOnPlay: stored };
              minimizeToTrayOnPlayEl.checked = stored;
            } catch (error) {
              minimizeToTrayOnPlayEl.checked = getCachedPreferences().minimizeToTrayOnPlay === true;
              console.warn("Failed to save minimize to tray on Play:", error);
            } finally {
              minimizeToTrayOnPlayEl.disabled = false;
            }
          });
        }
        const enableLumaPlayWatcherEl = document.getElementById(
          "settings-enableLumaPlayWatcherCheckbox",
        );
        if (enableLumaPlayWatcherEl) {
          enableLumaPlayWatcherEl.checked =
            prefs?.lumaPlayWatcherEnabled === true;
          enableLumaPlayWatcherEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              lumaPlayWatcherEnabled: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
            await window.refreshFoldersList?.();
          });
        }
        const disableProcessNameWatcherEl = document.getElementById(
          "settings-disableProcessNameWatcherCheckbox",
        );
        if (disableProcessNameWatcherEl) {
          disableProcessNameWatcherEl.checked =
            prefs?.disableProcessNameWatcher === true;
          disableProcessNameWatcherEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              disableProcessNameWatcher: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
          });
        }
        const ignoreLeadingArticlesSortEl = document.getElementById(
          "settings-ignoreLeadingArticlesSortCheckbox",
        );
        if (ignoreLeadingArticlesSortEl) {
          ignoreLeadingArticlesSortEl.checked =
            prefs?.ignoreLeadingArticlesSort !== false;
          ignoreLeadingArticlesSortEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              ignoreLeadingArticlesSort: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
            if (typeof reloadConfigsDropdown === "function") {
              await reloadConfigsDropdown().catch(() => {});
            }
            if (typeof applyDashboardSortAndFilter === "function") {
              applyDashboardSortAndFilter();
            }
          });
        }
        const dashboard3dEffectsEl = document.getElementById("settings-dashboard3dEffectsCheckbox");
        if (dashboard3dEffectsEl) {
          applyDashboard3dEffects(prefs?.dashboard3dEffects);
          window.DashboardExperience?.hydrate(prefs);
          dashboard3dEffectsEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({ dashboard3dEffects: e.target.checked });
            await loadPreferencesCached();
          });
        }
        const hideZeroCompletionGamesEl = document.getElementById(
          "settings-hideZeroCompletionGamesCheckbox",
        );
        if (hideZeroCompletionGamesEl) {
          hideZeroCompletionGamesEl.checked =
            prefs?.hideZeroCompletionGames === true;
          hideZeroCompletionGamesEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              hideZeroCompletionGames: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
            if (typeof applyDashboardSortAndFilter === "function") {
              applyDashboardSortAndFilter();
            }
          });
        }

        for (const [key, sliderId, valueId, normalize, preview, hydrate] of [
          ["overlayOpacity", "settings-overlayOpacitySlider", "settings-overlayOpacityValue", window.OverlayOpacity.normalize, window.api.previewOverlayOpacity, hydrateOverlayOpacity],
          ["overlayBackgroundTransparency", "settings-overlayBackgroundTransparencySlider", "settings-overlayBackgroundTransparencyValue", window.OverlayOpacity.normalizeTransparency, window.api.previewOverlayBackgroundTransparency, hydrateOverlayBackgroundTransparency],
        ]) {
          const slider = document.getElementById(sliderId);
          if (!slider || slider.dataset.listenersAttached) continue;
          hydrate(prefs?.[key]); slider.dataset.listenersAttached = "1";
          let revision = 0;
          slider.addEventListener("input", () => {
            revision++; slider.dataset.opacityDirty = "1";
            const value = normalize(slider.value);
            document.getElementById(valueId).textContent = `${value}%`;
            preview(value);
          });
          slider.addEventListener("change", async () => {
            const ticket = ++revision, value = normalize(slider.value);
            try {
              const saved = await window.api.savePreferences({ [key]: value });
              window.__preferencesCache = { ...getCachedPreferences(), [key]: normalize(saved?.[key] ?? value) };
            } catch (error) { console.error("Overlay appearance save failed:", error); }
            finally {
              if (ticket === revision) {
                slider.dataset.opacityDirty = "0"; preview(null); hydrate(getCachedPreferences()?.[key]);
              } else preview(normalize(slider.value));
            }
          });
        }

        const notificationClickRedirectEl = document.getElementById(
          "settings-notificationClickRedirectCheckbox",
        );
        const notificationClickRedirectTargetEl = document.getElementById(
          "settings-notificationClickRedirectTargetSelect",
        );
        applyNotificationClickRedirectPreferences(prefs);
        if (notificationClickRedirectEl) {
          notificationClickRedirectEl.addEventListener("change", async (e) => {
            const enabled = e.target.checked === true;
            if (notificationClickRedirectTargetEl) {
              notificationClickRedirectTargetEl.disabled = !enabled;
            }
            await window.api.savePreferences({
              notificationClickRedirectEnabled: enabled,
            });
            await loadPreferencesCached().catch(() => {});
          });
        }
        if (notificationClickRedirectTargetEl) {
          notificationClickRedirectTargetEl.addEventListener(
            "change",
            async (e) => {
              const target =
                e.target.value === "application" ? "application" : "overlay";
              await window.api.savePreferences({
                notificationClickRedirectTarget: target,
              });
              await loadPreferencesCached().catch(() => {});
            },
          );
        }

        const startWindowsEl = document.getElementById(
          "settings-startWindowsCheckbox",
        );
        if (startWindowsEl) {
          let initial = await window.api
            .getStartWithWindows()
            .catch(() => null);
          if (initial === null) initial = !!prefs.startWithWindows;
          startWindowsEl.checked = initial;
          startWindowsEl.addEventListener("change", (e) =>
            handleStartWithWindowsToggle(e.target.checked),
          );
        }

        const launchOnGameEl = document.getElementById(
          "settings-launchOnGameStartCheckbox",
        );
        if (launchOnGameEl) {
          let initialWatch = await window.api
            .getLaunchOnGameStart?.()
            .catch(() => null);
          if (initialWatch === null || initialWatch === undefined) {
            initialWatch = !!prefs.launchOnGameStart;
          }
          launchOnGameEl.checked = !!initialWatch;
          launchOnGameEl.addEventListener("change", async (e) => {
            const on = e.target.checked === true;
            try {
              const ok = await window.api.setLaunchOnGameStart?.(on);
              if (!ok) throw new Error("setLaunchOnGameStart failed");
            } catch {
              launchOnGameEl.checked = !on;
              showNotification(
                tUi("alert.autoStartUpdateFailed", "Could not update game auto-launch setting."),
                "#f44336",
              );
            }
          });
        }

        const showHiddenDescEl = document.getElementById(
          "settings-showHiddenDescription",
        );
        if (showHiddenDescEl) {
          showHiddenDescEl.checked = !!prefs.showHiddenDescription;
          showHiddenDescEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              showHiddenDescription: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
            const cfg = document.getElementById("configList")?.value;
            const lang = getCurrentAchievementLanguage();
            if (cfg) {
              try {
                await buildMainAchievementsTable(cfg, lang);
              } catch {}
            }
          });
        }

        const compactModeEl = document.getElementById("settings-compactModeCheckbox");
        if (compactModeEl) {
          applySettingsCompactMode(prefs.settingsCompactMode);
          compactModeEl.addEventListener("change", async (event) => {
            const compact = event.target.checked;
            await window.api.savePreferences({ settingsCompactMode: compact });
            applySettingsCompactMode(compact);
          });
        }

        const showCreateManualConfigEl = document.getElementById("settings-showCreateManualConfigCheckbox");
        if (showCreateManualConfigEl) {
          applyCreateManualConfigVisibility(prefs.showCreateManualConfig);
          showCreateManualConfigEl.addEventListener("change", async (event) => {
            const visible = event.target.checked;
            showCreateManualConfigEl.disabled = true;
            try {
              const saved = await window.api.savePreferences({ showCreateManualConfig: visible });
              const stored = saved?.showCreateManualConfig === true;
              window.__preferencesCache = { ...getCachedPreferences(), showCreateManualConfig: stored };
              applyCreateManualConfigVisibility(stored);
            } catch (error) {
              applyCreateManualConfigVisibility(getCachedPreferences().showCreateManualConfig);
              console.warn("Failed to save manual config visibility:", error);
            } finally {
              showCreateManualConfigEl.disabled = false;
            }
          });
        }

        const hwAccelEl = document.getElementById(
          "settings-disableHardwareAccelerationCheckbox",
        );
        if (hwAccelEl) {
          hwAccelEl.checked =
            prefs?.disableHardwareAcceleration === undefined
              ? true
              : !!prefs.disableHardwareAcceleration;
          hwAccelEl.addEventListener("change", async (e) => {
            applyHardwareAccelerationPreference(e.target.checked);
            await window.api.savePreferences({
              disableHardwareAcceleration: e.target.checked,
            });
          });
        }

        const hdrScreenshotsEl = document.getElementById(
          "settings-enableHdrScreenshotsCheckbox",
        );
        if (hdrScreenshotsEl) {
          hdrScreenshotsEl.checked = prefs?.enableHdrScreenshots === true;
          hdrScreenshotsEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              enableHdrScreenshots: e.target.checked,
            });
          });
        }

        const hdrRecordsEl = document.getElementById(
          "settings-enableHdrRecordsCheckbox",
        );
        if (hdrRecordsEl) {
          hdrRecordsEl.checked = prefs?.enableHdrRecords === true;
          hdrRecordsEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              enableHdrRecords: e.target.checked,
            });
          });
        }

        const forceGlobalOverlayShortcutsEl = document.getElementById(
          "settings-forceGlobalOverlayShortcutsCheckbox",
        );
        if (forceGlobalOverlayShortcutsEl) {
          forceGlobalOverlayShortcutsEl.checked =
            prefs?.forceGlobalOverlayShortcuts === true;
          forceGlobalOverlayShortcutsEl.addEventListener(
            "change",
            async (e) => {
              await window.api.savePreferences({
                forceGlobalOverlayShortcuts: e.target.checked,
              });
              await loadPreferencesCached().catch(() => {});
            },
          );
        }

        const overlayControllerSupportEl = document.getElementById(
          "settings-overlayControllerSupportCheckbox",
        );
        if (overlayControllerSupportEl) {
          overlayControllerSupportEl.checked =
            prefs?.overlayControllerSupportEnabled === true;
          overlayControllerSupportEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              overlayControllerSupportEnabled: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
          });
        }

        const overlayControllerBackendEl = document.getElementById(
          "settings-overlayControllerBackendSelect",
        );
        if (overlayControllerBackendEl) {
          overlayControllerBackendEl.value = String(
            prefs?.overlayControllerBackend || "auto",
          ).toLowerCase();
          overlayControllerBackendEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              overlayControllerBackend: e.target.value,
            });
            await loadPreferencesCached().catch(() => {});
          });
        }

        const showDashEl = document.getElementById(
          "settings-showDashboardOnStartCheckbox",
        );
        if (showDashEl) {
          showDashEl.checked = !!prefs.showDashboardOnStart;
          showDashEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              showDashboardOnStart: e.target.checked,
            });
            window.__dashboardShowOnStart = !!e.target.checked;
            window.__prepareDashboardForStartup?.();
            window.__markUiDataReady?.();
            console.log(
              e.target.checked
                ? tUi(
                    "log.dashboardShowOnLaunch",
                    "Dashboard will show on launch",
                  )
                : tUi(
                    "log.dashboardHideOnLaunch",
                    "Dashboard will not show on launch",
                  ),
            );
          });
        }

        const disableUpdateEl = document.getElementById(
          "settings-disableUpdateCheckbox",
        );
        if (disableUpdateEl) {
          disableUpdateEl.checked = !!prefs.disableUpdate;
          disableUpdateEl.addEventListener("change", async (e) => {
            await window.api.savePreferences({
              disableUpdate: e.target.checked,
            });
            await loadPreferencesCached().catch(() => {});
          });
        }

        if (prefs.showDashboardOnStart) {
          window.__prepareDashboardForStartup?.();
        }
      });
      window.api.onPlaytimeUpdate?.((payload = {}) => {
        window.updateDashboardCardPlaytime?.(payload.configName, payload.totalMs);
        const activeRaw = document.getElementById("configList")?.value || "";
        const activeSafe = sanitizeOptionalConfigName(activeRaw);
        const payloadSafe = sanitizeOptionalConfigName(payload.configName);

        if (activeSafe && payloadSafe && activeSafe === payloadSafe) {
          const label = document.getElementById("achStatsPlaytime");
          const lastPlayedLabel = document.getElementById("achStatsLastPlayed");
          if (label) {
            label.textContent = tUiFmt(
              "achStatsPlaytimeFmt",
              { value: formatPlaytimeLabel(payload.totalMs) },
              `Playtime: ${formatPlaytimeLabel(payload.totalMs)}`,
            );
          }
          if (lastPlayedLabel && Number(payload.updatedAt) > 0) {
            lastPlayedLabel.textContent = tUiFmt(
              "achStatsLastPlayedFmt",
              { value: formatLastPlayed(payload.updatedAt) },
              `Last Played: ${formatLastPlayed(payload.updatedAt)}`,
            );
          }
        }
      });
      [
        "positionDropdown",
        "presetDropdown",
        "soundSelect",
        "scaleSlider",
        "disableProgressCheckbox",
        "app-zoom-dropdown",
      ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.addEventListener("change", () => {
            const zoomValue = parseFloat(
              document.getElementById("app-zoom-dropdown")?.value || 1,
            );
            const prefs = {
              position: document.getElementById("positionDropdown")?.value,
              preset: document.getElementById("presetDropdown")?.value,
              sound: document.getElementById("soundSelect")?.value,
              language: getGlobalAchievementLanguage(),
              mainNotificationScale: parseFloat(
                document.getElementById("scaleSlider")?.value || 1,
              ),
              disableProgress: document.getElementById(
                "disableProgressCheckbox",
              )?.checked,
              windowZoomFactor: parseFloat(
                document.getElementById("app-zoom-dropdown")?.value || 1,
              ),
              windowZoomFactor: zoomValue,
            };
            document.body.dataset.zoom = String(
              Math.round((zoomValue || 1) * 100),
            );
            document.body.dataset.effectiveZoom = String(
              Math.round((zoomValue || 1) * 100),
            );
            window.api.savePreferences(prefs);
            window.api.setZoom(prefs.windowZoomFactor); // set zoom live
          });
        }
      });

      window.addEventListener("DOMContentLoaded", () => {
        const savedMessage = localStorage.getItem("configSavedMessage");
        const success = localStorage.getItem("configSavedSuccess") === "true";

        if (savedMessage) {
          showNotification(savedMessage, success ? "#4CAF50" : "#f44336");
          localStorage.removeItem("configSavedMessage");
          localStorage.removeItem("configSavedSuccess");
        }
      });

      function updateAchievementStats(achievements) {
        achievements = achievements.filter(achievement => achievement.synthetic_platinum !== true);
        const total = achievements.length;
        const unlocked = achievements.filter(
          (a) => a.earned === true || a.earned === 1,
        ).length;

        const label = document.getElementById("achStatsText");
        const bar = document.getElementById("achStatsBar");
        const percentLabel = document.getElementById("achStatsPercent");

        const percentage = total > 0 ? Math.round((unlocked / total) * 100) : 0;

        if (label && bar && percentLabel) {
          label.textContent = tUiFmt(
            "achStatsProgress",
            { unlocked, total },
            `Progress: ${unlocked} / ${total}`,
          );
          bar.style.width = `${percentage}%`;
          percentLabel.textContent = `${percentage}%`;
          document.getElementById("achStats").style.display = "block";
        }
      }

      async function showEmptyAchievementStats(configName = "") {
        updateAchievementStats([]);
        const editButton = document.getElementById("editPlaytimeBtn");
        if (editButton) editButton.disabled = !configName;
        if (configName) {
          await updatePlaytimeLabel(configName);
          return;
        }
        const playtimeLabel = document.getElementById("achStatsPlaytime");
        const lastPlayedLabel = document.getElementById("achStatsLastPlayed");
        if (playtimeLabel) {
          playtimeLabel.textContent = tUiFmt(
            "achStatsPlaytimeFmt",
            { value: "0m" },
            "Playtime: 0m",
          );
        }
        if (lastPlayedLabel) {
          lastPlayedLabel.textContent = tUiFmt(
            "achStatsLastPlayedFmt",
            { value: "N/A" },
            "Last Played: N/A",
          );
        }
      }
