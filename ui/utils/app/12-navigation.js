
      const WATCHER_AUTO_SELECT_MARKER_TTL_MS = 5000;
      const AUTO_SELECT_MAIN_CONFIRM_TIMEOUT_MS = 1000;
      const AUTO_SELECT_MAIN_CONFIRM_POLL_MS = 50;
      let __watcherAutoSelect = null;
      let __watcherAutoSelectSource = "watcher";
      let watcherAutoSelectClearTimer = null;
      let autoSelectUiSequence = 0;
      let autoSelectPendingName = "";

      function clearWatcherAutoSelect(expectedName = "") {
        const expectedSafe = sanitizeOptionalConfigName(expectedName);
        if (
          expectedSafe &&
          sanitizeOptionalConfigName(__watcherAutoSelect) !== expectedSafe
        ) {
          return false;
        }

        if (watcherAutoSelectClearTimer) {
          clearTimeout(watcherAutoSelectClearTimer);
          watcherAutoSelectClearTimer = null;
        }
        __watcherAutoSelect = null;
        __watcherAutoSelectSource = "watcher";
        return true;
      }

      function setWatcherAutoSelect(configName, source = "watcher") {
        clearWatcherAutoSelect();
        __watcherAutoSelect = sanitizeOptionalConfigName(configName);
        __watcherAutoSelectSource =
          source === "process" ? "process" : "watcher";
        if (!__watcherAutoSelect) return;
        const expectedName = __watcherAutoSelect;
        watcherAutoSelectClearTimer = setTimeout(() => {
          clearWatcherAutoSelect(expectedName);
        }, WATCHER_AUTO_SELECT_MARKER_TTL_MS);
      }

      async function readMainActiveConfigSelection() {
        if (typeof window.api?.getActiveConfigSelection !== "function") {
          return { available: false, configName: "" };
        }
        try {
          const result = await window.api.getActiveConfigSelection();
          return {
            available: true,
            configName: sanitizeOptionalConfigName(result?.configName),
            selectionSource: String(result?.selectionSource || ""),
          };
        } catch (error) {
          logUiEvent("warn", "ui:auto-select:active-query-failed", {
            error: error?.message || String(error),
          });
          return { available: false, configName: "" };
        }
      }

      async function waitForMainAutoSelectConfirmation(configName, sequence) {
        const targetSafe = sanitizeOptionalConfigName(configName);
        const deadline = Date.now() + AUTO_SELECT_MAIN_CONFIRM_TIMEOUT_MS;
        while (Date.now() <= deadline) {
          if (sequence !== autoSelectUiSequence) {
            return { confirmed: false, superseded: true };
          }
          const active = await readMainActiveConfigSelection();
          if (active.available && active.configName === targetSafe) {
            return { confirmed: true, superseded: false };
          }
          await new Promise((resolve) =>
            setTimeout(resolve, AUTO_SELECT_MAIN_CONFIRM_POLL_MS),
          );
        }
        return { confirmed: false, superseded: false };
      }

      function getConfigSelectionSource(configName) {
        const safeName = sanitizeOptionalConfigName(configName);
        if (
          safeName &&
          sanitizeOptionalConfigName(__watcherAutoSelect) === safeName
        ) {
          return __watcherAutoSelectSource === "process"
            ? "process-auto-select"
            : "watcher-auto-select";
        }
        return "manual";
      }

      async function handleAutoSelectConfig(request) {
        const requestPayload =
          request && typeof request === "object" ? request : null;
        const targetName = String(
          requestPayload?.configName || request || "",
        ).trim();
        const autoSelectSource =
          requestPayload?.source === "process" ? "process" : "watcher";
        const targetSafe = sanitizeConfigName(targetName);
        if (!targetName || !targetSafe) return;

        setWatcherAutoSelect(targetSafe, autoSelectSource);
        if (autoSelectPendingName === targetSafe) {
          logUiEvent("info", "ui:auto-select:skip-request-in-flight", {
            configName: targetName,
          });
          return;
        }

        const sequence = ++autoSelectUiSequence;
        autoSelectPendingName = targetSafe;
        try {
          const configList = document.getElementById("configList");
          if (!configList) {
            logUiEvent("warn", "ui:auto-select:config-list-missing", {
              configName: targetName,
            });
            return;
          }

          const currentSafe = sanitizeOptionalConfigName(configList.value);
          const domAlreadySelected = currentSafe === targetSafe;
          const uiApplied = configUiAppliedName === targetSafe;
          const uiSelectionInFlight = isConfigUiSelectionInFlight(targetSafe);
          const uiSelectionRecentlyDispatched = isConfigUiSelectionInFlight(
            targetSafe,
            CONFIG_UI_SELECTION_DISPATCH_GRACE_MS,
          );
          const activeBefore = await readMainActiveConfigSelection();
          if (sequence !== autoSelectUiSequence) return;

          logUiEvent("info", "ui:auto-select:received", {
            configName: targetName,
            currentConfig: configList.value || null,
            mainConfig: activeBefore.configName || null,
            domAlreadySelected,
            uiApplied,
            uiSelectionInFlight,
            uiSelectionRecentlyDispatched,
          });

          if (domAlreadySelected && uiSelectionRecentlyDispatched) {
            logUiEvent("info", "ui:auto-select:skip-ui-in-flight", {
              configName: targetName,
            });
            return;
          }
          if (
            activeBefore.available &&
            activeBefore.configName === targetSafe &&
            domAlreadySelected &&
            (uiApplied || uiSelectionInFlight)
          ) {
            logUiEvent("info", "ui:auto-select:skip-confirmed-active", {
              configName: targetName,
            });
            return;
          }

          const cached = configMetaIndex.get(targetName);
          if (
            cached?.appid &&
            isAppIdInBlacklist(cached.appid, cached?.platform || null)
          ) {
            logUiEvent("info", "ui:auto-select:skip-blacklisted", {
              configName: targetName,
              appid: String(cached.appid),
            });
            return;
          }

          const findOption = () =>
            Array.from(configList.options || []).find(
              (option) => option.value === targetName,
            ) || null;
          if (!findOption()) {
            await reloadConfigsDropdown();
          }
          if (sequence !== autoSelectUiSequence) return;
          if (!findOption()) {
            logUiEvent("warn", "ui:auto-select:option-missing", {
              configName: targetName,
            });
            return;
          }

          const activeAfterReload = await readMainActiveConfigSelection();
          if (sequence !== autoSelectUiSequence) return;
          const domAfterReload =
            sanitizeOptionalConfigName(configList.value) === targetSafe;
          const uiAppliedAfterReload = configUiAppliedName === targetSafe;
          const uiInFlightAfterReload = isConfigUiSelectionInFlight(targetSafe);
          if (
            activeAfterReload.available &&
            activeAfterReload.configName === targetSafe &&
            domAfterReload &&
            (uiAppliedAfterReload || uiInFlightAfterReload)
          ) {
            logUiEvent("info", "ui:auto-select:skip-confirmed-after-reload", {
              configName: targetName,
            });
            return;
          }

          setWatcherAutoSelect(targetSafe, autoSelectSource);
          configList.value = targetName;
          configList.dispatchEvent(new Event("change", { bubbles: true }));
          logUiEvent("info", "ui:auto-select:change-dispatched", {
            configName: targetName,
            previousMainConfig: activeAfterReload.configName || null,
            recoveredSilentDropdownSelection: domAfterReload,
          });

          const confirmation = await waitForMainAutoSelectConfirmation(
            targetSafe,
            sequence,
          );
          if (confirmation.superseded) return;
          if (confirmation.confirmed) {
            logUiEvent("info", "ui:auto-select:confirmed", {
              configName: targetName,
            });
          } else {
            logUiEvent("warn", "ui:auto-select:confirmation-timeout", {
              configName: targetName,
              timeoutMs: AUTO_SELECT_MAIN_CONFIRM_TIMEOUT_MS,
            });
          }
        } finally {
          if (sequence === autoSelectUiSequence) {
            autoSelectPendingName = "";
          }
        }
      }

      window.api.on("auto-select-config", (configName) => {
        void handleAutoSelectConfig(configName);
      });

      window.api.on("auto-deselect-config", (payload = {}) => {
        void (async () => {
          const expectedConfig = sanitizeOptionalConfigName(
            payload?.configName,
          );
          if (!expectedConfig) return;
          const active = await readMainActiveConfigSelection();
          if (
            active.available &&
            active.configName === expectedConfig &&
            active.selectionSource !== "process-auto-select"
          ) {
            logUiEvent("info", "ui:auto-deselect:skip-manual-selection", {
              configName: expectedConfig,
              selectionSource: active.selectionSource || null,
            });
            return;
          }
          await clearSelectedConfigLikeBack({
            expectedConfig,
            reason: `process-auto-deselect:${payload?.reason || "process-exit"}`,
            skipMainClear: payload?.mainAlreadyCleared === true,
          });
        })();
      });

      const APP_NAVIGATION_ACHIEVEMENT_TARGET_TIMEOUT_MS = 10000;
      let appNavigationUiSequence = 0;
      let appNavigationAchievementTargetTimer = null;

      function clearAppNavigationAchievementTarget() {
        if (appNavigationAchievementTargetTimer) {
          clearTimeout(appNavigationAchievementTargetTimer);
          appNavigationAchievementTargetTimer = null;
        }
        let removed = false;
        document
          .querySelectorAll(
            "#achievementsTableBody tr.achievement-row-navigation-target",
          )
          .forEach((row) => {
            removed = true;
            row.classList.remove("achievement-row-navigation-target");
            row.removeAttribute("aria-current");
          });
        if (removed) applyAchievementsSearchFilter();
      }

      function scrollAppNavigationAchievementIntoView(row) {
        const scrollContainer = document.getElementById("mainScroll");
        if (!row || !scrollContainer || !scrollContainer.contains(row)) {
          return false;
        }

        const containerRect = scrollContainer.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const centeredTop =
          scrollContainer.scrollTop +
          (rowRect.top - containerRect.top) -
          (scrollContainer.clientHeight - rowRect.height) / 2;
        const maxScrollTop = Math.max(
          0,
          scrollContainer.scrollHeight - scrollContainer.clientHeight,
        );
        const targetTop = Math.min(
          maxScrollTop,
          Math.max(0, Math.round(centeredTop)),
        );

        scrollContainer.scrollTo({
          top: targetTop,
          behavior: "smooth",
        });
        return true;
      }

      function focusAppNavigationAchievement(achievementId) {
        const targetId = String(achievementId || "").trim();
        if (!targetId) return false;
        clearAppNavigationAchievementTarget();
        const row = getAchievementRows().find(
          (candidate) =>
            String(candidate?.dataset?.achievementName || "") === targetId,
        );
        if (!row) return false;
        row.classList.add("achievement-row-navigation-target");
        row.setAttribute("aria-current", "true");
        appNavigationAchievementTargetTimer = setTimeout(() => {
          clearAppNavigationAchievementTarget();
        }, APP_NAVIGATION_ACHIEVEMENT_TARGET_TIMEOUT_MS);
        applyAchievementsSearchFilter();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            try {
              scrollAppNavigationAchievementIntoView(row);
            } catch {}
          });
        });
        return true;
      }

      document.addEventListener(
        "pointerdown",
        (event) => {
          const target = document.querySelector(
            "#achievementsTableBody tr.achievement-row-navigation-target",
          );
          if (!target || target.contains(event.target)) return;
          clearAppNavigationAchievementTarget();
        },
        true,
      );

      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") clearAppNavigationAchievementTarget();
      });

      function waitForAppNavigationTable(configName, timeoutMs = 15000) {
        return new Promise((resolve) => {
          let settled = false;
          const finish = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            window.removeEventListener(
              "app-navigation:table-ready",
              onTableReady,
            );
            resolve(value);
          };
          const onTableReady = (event) => {
            if (String(event?.detail?.configName || "") !== configName) return;
            finish(true);
          };
          const timer = setTimeout(() => finish(false), timeoutMs);
          window.addEventListener("app-navigation:table-ready", onTableReady);
        });
      }

      async function ensureAppNavigationConfigOption(payload, configList) {
        const configName = String(payload?.configName || "").trim();
        const findOption = () =>
          Array.from(configList?.options || []).find(
            (option) => option.value === configName,
          ) || null;
        let option = findOption();
        if (option) return option;
        await reloadConfigsDropdown(true).catch(() => {});
        option = findOption();
        if (option) return option;

        const config = await window.api.getConfigByName(configName);
        if (!config || config.__failed || config.__notFound) return null;
        const meta = {
          ...config,
          name: configName,
          displayName: config.displayName || config.name || configName,
          appid: config.appid || config.appId || payload?.appid || null,
          platform: config.platform || payload?.platform || null,
        };
        configMetaIndex.set(configName, meta);
        option = document.createElement("option");
        option.value = configName;
        option.textContent = meta.displayName;
        if (payload?.blacklisted === true) option.textContent += " (Ignored)";
        insertConfigOptionInSortOrder(configList, option, meta.displayName);
        return option;
      }

      async function openAppNavigationRoute(payload = {}) {
        const sequence = ++appNavigationUiSequence;
        const requestId = String(payload?.requestId || "");
        const configName = String(payload?.configName || "").trim();
        const achievementId = String(payload?.achievementId || "").trim();
        const sendResult = (success, reason = "") => {
          window.api?.appNavigationResult?.({
            requestId,
            success,
            reason,
            configName,
            achievementId,
          });
        };

        if (!configName) {
          sendResult(false, "config-name-missing");
          return;
        }

        try {
          await syncBlacklistList();
          if (sequence !== appNavigationUiSequence) return;
          if (typeof isSettingsOpen === "function" && isSettingsOpen()) {
            closeSettingsModal();
          }
          if (
            window.__dashboardOpen &&
            typeof window.closeDashboard === "function"
          ) {
            window.closeDashboard();
          }

          const configList = document.getElementById("configList");
          if (!configList) {
            sendResult(false, "config-list-missing");
            return;
          }
          const option = await ensureAppNavigationConfigOption(
            payload,
            configList,
          );
          if (sequence !== appNavigationUiSequence) return;
          if (!option) {
            showNotification(
              tUi("alert.configNotFound", "Config not found!"),
              "#f44336",
            );
            sendResult(false, "config-not-found");
            return;
          }

          const alreadySelected = configList.value === configName;
          const navigationMeta =
            configMetaIndex.get(configName) ||
            (await window.api.getConfigByName(configName));
          if (sequence !== appNavigationUiSequence) return;
          const navigationBlacklisted =
            !!navigationMeta?.appid &&
            isAppIdInBlacklist(
              String(navigationMeta.appid),
              navigationMeta?.platform || payload?.platform || null,
            );
          const expectedSelectionMode = navigationBlacklisted
            ? "view-only"
            : "active";
          let activeSelection = null;
          try {
            activeSelection = await window.api.getActiveConfigSelection();
          } catch {}
          if (sequence !== appNavigationUiSequence) return;
          const mainHasExpectedSelection =
            sanitizeOptionalConfigName(activeSelection?.configName) ===
              sanitizeConfigName(configName) &&
            activeSelection?.mode === expectedSelectionMode;
          const selectionNeedsRefresh =
            !alreadySelected || !mainHasExpectedSelection;

          updateBlacklistButtonState(navigationMeta || null);
          updateMainPlayButtonState(navigationMeta || null);
          if (!achievementId) {
            if (selectionNeedsRefresh) {
              clearAppNavigationAchievementTarget();
              configList.value = configName;
              configList.dispatchEvent(new Event("change", { bubbles: true }));
            }
            sendResult(true);
            return;
          }

          if (
            alreadySelected &&
            !selectionNeedsRefresh &&
            focusAppNavigationAchievement(achievementId)
          ) {
            sendResult(true);
            return;
          }

          let tableReady = true;
          if (alreadySelected && !selectionNeedsRefresh) {
            const lang = getCurrentAchievementLanguage();
            await buildMainAchievementsTable(configName, lang, {
              skipPlatinumCheck: true,
            });
          } else {
            const tableReadyPromise = waitForAppNavigationTable(configName);
            clearAppNavigationAchievementTarget();
            configList.value = configName;
            configList.dispatchEvent(new Event("change", { bubbles: true }));
            tableReady = await tableReadyPromise;
          }
          if (sequence !== appNavigationUiSequence) return;

          const focused = focusAppNavigationAchievement(achievementId);
          if (!focused) {
            sendResult(
              false,
              tableReady ? "achievement-not-found" : "table-ready-timeout",
            );
            return;
          }
          sendResult(true);
        } catch (error) {
          console.error("App navigation failed:", error);
          sendResult(false, "renderer-error");
        }
      }

      window.api?.onAppNavigationOpen?.((payload) => {
        void openAppNavigationRoute(payload);
      });
      window.api?.onAppNavigationError?.(() => {
        showNotification(
          tUi("alert.configNotFound", "Config not found!"),
          "#f44336",
        );
      });

      async function reloadConfigsDropdown(forceRefreshBlacklist = false) {
        if (forceRefreshBlacklist) {
          await syncBlacklistList();
        }
        const dropdown = document.getElementById("configList");
        if (!dropdown) {
          console.error(
            tUi("log.configListMissing", "configList element not found."),
          );
          return;
        }

        const configsRaw = await window.api.loadConfigs();
        const configs = normalizeConfigList(configsRaw);
        cacheConfigMeta(configs);
        const selectedBefore = dropdown.value;

        dropdown.innerHTML = "";

        const defaultOption = document.createElement("option");
        defaultOption.value = "";
        defaultOption.textContent = tUi("option.configList.", "Select");
        defaultOption.disabled = true;
        defaultOption.selected = true;
        dropdown.appendChild(defaultOption);

        const visibleConfigs = sortConfigsForGameDropdown(
          blacklistState.showBlacklisted
            ? configs
            : configs.filter(
                (cfg) => !isAppIdInBlacklist(cfg.appid, cfg.platform),
              ),
        );

        visibleConfigs.forEach((config) => {
          const option = document.createElement("option");
          option.value = config.name;
          const displayTitle = config.displayName || config.name;
          option.textContent = displayTitle;
          option.dataset.sortTitle = displayTitle;
          if (isAppIdInBlacklist(config.appid, config.platform)) {
            option.textContent += " (Ignored)";
          }
          dropdown.appendChild(option);
        });

        const prevSanitized = sanitizeOptionalConfigName(selectedBefore);
        const autoSelectSanitized =
          sanitizeOptionalConfigName(__watcherAutoSelect);
        const findMatchingValue = () => {
          const byPrev = visibleConfigs.find(
            (cfg) => sanitizeConfigName(cfg.name) === prevSanitized,
          );
          if (byPrev) return byPrev.name;
          const byAuto = visibleConfigs.find(
            (cfg) => sanitizeConfigName(cfg.name) === autoSelectSanitized,
          );
          if (byAuto) return byAuto.name;
          return "";
        };
        const matchValue = findMatchingValue();
        if (matchValue) {
          dropdown.value = matchValue;
          const defaultOpt = dropdown.querySelector('option[value=""]');
          if (defaultOpt) defaultOpt.selected = false;
        }
        const currentValue = dropdown.value;
        if (currentValue) {
          const cachedMeta = configMetaIndex.get(currentValue);
          lastSelectedConfigMeta = cachedMeta || null;
          updateBlacklistButtonState(cachedMeta || null);
          updateMainPlayButtonState(cachedMeta);
          updateMainSavesButtonState(selectedConfig);
        } else {
          lastSelectedConfigMeta = null;
          setMainConfigSelectionVisual(false);
          updateBlacklistButtonState(null);
          updateMainPlayButtonState(null);
          setAchievementsHeaderVisible(false);
          const hide = (id) => {
            const el = document.getElementById(id);
            if (el) el.style.display = "none";
          };
          hide("backButton");
          hide("deleteConfigBtn");
          hide("editConfigBtn");
          hide("blacklistConfigBtn");
          hide("achStats");
          const tableBody = document.getElementById("achievementsTableBody");
          if (tableBody) tableBody.innerHTML = "";
          clearConfigUiSelectionState();
          window.__cancelEmbeddedCoverLoads?.();
          window.__showFallbackLogo?.();
          window.__setEmbeddedPlatinumBadgeByConfig?.(null);
          setConfigAchievementLanguageVisibility(false);
          refreshGlobalAchievementLanguageOption(false);
          if (languageSelect) {
            languageSelect.value = getGlobalAchievementLanguage();
          }
          updateMuteProgressUI().catch(() => {});
        }
      }

      document
        .getElementById("generateConfigsBtn")
        .addEventListener("click", async () => {
          const selectedFolder = await window.api.selectFolder();
          if (!selectedFolder) {
            alert(
              tUi(
                "alert.savePathRequired",
                "Canceled: You must select an Achievements Save Path folder to continue!",
              ),
            );
            return;
          }

          const result =
            await window.autoConfigApi.generateConfigs(selectedFolder);
          if (result.success) {
            console.log(
              tUi(
                "log.configsGeneratedSuccess",
                "Configs generated successfully!",
              ),
            );
            await reloadConfigsDropdown();
          } else {
            console.error(
              tUiFmt(
                "log.generateConfigsFailed",
                { error: result.message },
                `Failed to generate configs: ${result.message}`,
              ),
            );
          }
        });

      function faWithFallback(iconClasses, fallbackChar) {
        return `<i class="${iconClasses} fa-icon" aria-hidden="true"></i><span class="fa-fallback" aria-hidden="true">${fallbackChar}</span>`;
      }

      // Window control buttons
      document.getElementById("minimizeBtn").addEventListener("click", () => {
        window.customApi.minimizeWindow();
      });

      document.getElementById("maximizeBtn").addEventListener("click", () => {
        window.customApi.maximizeWindow();
      });

      document.getElementById("closeBtn").addEventListener("click", () => {
        window.customApi.closeWindow();
      });

      // Update maximize button icon when window state changes
      const getMaximizeBtnInnerHtml = (isMaximized) =>
        isMaximized
          ? '<i class="far fa-clone" aria-hidden="true"></i><span class="titlebar-fallback" aria-hidden="true">▣</span>'
          : '<i class="far fa-square" aria-hidden="true"></i><span class="titlebar-fallback" aria-hidden="true">□</span>';
      window.electron?.ipcRenderer?.on?.(
        "window-state-change",
        (isMaximized) => {
          const maximizeBtn = document.getElementById("maximizeBtn");
          if (!maximizeBtn) return;
          maximizeBtn.innerHTML = getMaximizeBtnInnerHtml(!!isMaximized);
          document.body.classList.toggle("window-maximized", !!isMaximized);
        },
      );

      // Add visual feedback when clicking buttons
      const buttons = document.querySelectorAll(".titlebar-button");
      buttons.forEach((button) => {
        button.addEventListener("mousedown", () => {
          button.style.backgroundColor = "rgba(255, 255, 255, 0.2)";
        });
        button.addEventListener("mouseup", () => {
          button.style.backgroundColor = "";
        });
        button.addEventListener("mouseleave", () => {
          button.style.backgroundColor = "";
        });
      });
