
      // Settings Menu Functionality
      function setElementModalInert(el, on) {
        if (!(el instanceof HTMLElement)) return;

        if (on) {
          const activeElement = document.activeElement;
          if (
            activeElement instanceof HTMLElement &&
            el.contains(activeElement)
          ) {
            activeElement.blur();
          }
          el.inert = true;
          el.setAttribute("aria-hidden", "true");
          return;
        }

        el.removeAttribute("aria-hidden");
        el.inert = false;
      }

      function setInertExcept(keepIds = []) {
        // The rail is normally passive, but its executable-search cancel
        // control must remain interactive outside the Settings panel.
        const keep = new Set(["titlebar", "generationProgressRail", ...keepIds]);
        if (window.GameArtworkControls?.isOpen()) keep.add("gameArtworkModal");
        if (document.getElementById("steamCloudSyncDialog")?.open) keep.add("steamCloudSyncDialog");
        Array.from(document.body.children).forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          if (keep.has(el.id)) {
            setElementModalInert(el, false);
          } else {
            setElementModalInert(el, true);
          }
        });
      }
      function clearInertAll() {
        Array.from(document.body.children).forEach((el) => {
          if (!(el instanceof HTMLElement)) return;
          setElementModalInert(
            el,
            el.classList.contains("modal") && el.classList.contains("hidden"),
          );
        });
      }

      function isElementVisible(el) {
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }

      let __settingsTrapHandler = null;

      function trapFocus(container) {
        const sel =
          'a,button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';
        const visible = (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden") return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const getFocusable = () => {
          const list = Array.from(container.querySelectorAll(sel)).filter(
            (el) => !el.disabled && el.tabIndex !== -1 && visible(el),
          );
          const cancel = document.getElementById("generationProgressCancelExecutableBtn");
          if (cancel && !cancel.hidden && !cancel.disabled && !cancel.closest("[inert]") && visible(cancel)) list.push(cancel);
          return list;
        };

        const activeTab =
          container.querySelector(".settings-tab.active") ||
          container.querySelector(".settings-tab");
        (activeTab || getFocusable()[0] || container).focus({
          preventScroll: true,
        });

        const handler = (e) => {
          if (window.OnScreenKeyboard?.isOpen() || window.AchievementMediaViewer?.isOpen() || window.AchievementEnablerPanel?.isOpen() || document.getElementById("steamCloudSyncDialog")?.open) return;
          if (e.key !== "Tab") return;
          const f = getFocusable();
          if (!f.length) return;
          const first = f[0],
            last = f[f.length - 1];

          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus({ preventScroll: true });
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus({ preventScroll: true });
          }
        };

        __settingsTrapHandler = handler;
        container.addEventListener("keydown", handler, true);
        document.getElementById("generationProgressRail")?.addEventListener("keydown", handler, true);
      }

      function untrapFocus(container) {
        if (__settingsTrapHandler && container) {
          container.removeEventListener("keydown", __settingsTrapHandler, true);
          document.getElementById("generationProgressRail")?.removeEventListener("keydown", __settingsTrapHandler, true);
          __settingsTrapHandler = null;
        }
      }

      // ===== STRICT BG-SCROLL BLOCKERS (Settings + Dashboard) =====
      let __scrollBlockersOn = false;

      function installBgScrollBlockers() {
        if (__scrollBlockersOn) return;
        __scrollBlockersOn = true;

        const settingsMenu = document.getElementById("settingsMenu");
        const settingsContent = document.querySelector(".settings-content");
        const statsModal = document.getElementById("statsModal");
        const statsContent = statsModal?.querySelector(".stats-modal-content");

        const dashOverlay = document.getElementById("dashboardOverlay");
        const dashPanel = document.getElementById("dashboardPanel");
        const onboardingModal = document.getElementById("bootOnboardingModal");
        const onboardingContent =
          onboardingModal?.querySelector(".modal-content");
        const confirmModal = document.getElementById("appConfirmModal");
        const confirmContent = confirmModal?.querySelector(".modal-content");

        const isOnboardingOpen = () =>
          !!onboardingModal && !onboardingModal.classList.contains("hidden");
        const isConfirmOpen = () =>
          !!confirmModal && !confirmModal.classList.contains("hidden");
        const isStatsOpen = () =>
          !!statsModal && !statsModal.classList.contains("hidden");

        const isAnyOpen = () =>
          (!!settingsMenu && !settingsMenu.classList.contains("hidden")) ||
          isStatsOpen() ||
          (!!dashOverlay && dashOverlay.classList.contains("open")) ||
          isOnboardingOpen() ||
          isConfirmOpen();

        const isInsideOverlay = (t) =>
          (!!settingsContent && t && settingsContent.contains(t)) ||
          (isStatsOpen() && !!statsContent && t && statsContent.contains(t)) ||
          (!!dashPanel && t && dashPanel.contains(t)) ||
          !!t?.closest?.(
            ".modal:not(.hidden), .dash-context-menu:not(.hidden), #onScreenKeyboardModal:not([hidden]), #gameArtworkModal[open]",
          ) ||
          (isOnboardingOpen() &&
            ((!!onboardingContent && t && onboardingContent.contains(t)) ||
              (!!onboardingModal && t && onboardingModal.contains(t)))) ||
          (isConfirmOpen() &&
            ((!!confirmContent && t && confirmContent.contains(t)) ||
              (!!confirmModal && t && confirmModal.contains(t))));

        // — mouse/trackpad/touch
        const wheelBlock = (e) => {
          if (isAnyOpen() && !isInsideOverlay(e.target)) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        };
        const touchBlock = (e) => {
          if (isAnyOpen() && !isInsideOverlay(e.target)) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        };

        // — scroll in Main
        const SCROLL_KEYS = new Set([
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
          "Spacebar",
        ]);

        const keyBlock = (e) => {
          if (!isAnyOpen()) return;
          if (isConfirmOpen()) return;

          if (!isInsideOverlay(e.target) && SCROLL_KEYS.has(e.key)) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        };

        document.addEventListener("wheel", wheelBlock, {
          passive: false,
          capture: true,
        });
        document.addEventListener("touchmove", touchBlock, {
          passive: false,
          capture: true,
        });
        document.addEventListener("keydown", keyBlock, true);

        window.___bgScrollGuards = { wheelBlock, touchBlock, keyBlock };
      }

      function removeBgScrollBlockers() {
        const settingsOpen = !document
          .getElementById("settingsMenu")
          ?.classList.contains("hidden");
        const statsOpen = !document
          .getElementById("statsModal")
          ?.classList.contains("hidden");
        const dashOpen = document
          .getElementById("dashboardOverlay")
          ?.classList?.contains("open");
        const onboardingOpen = !document
          .getElementById("bootOnboardingModal")
          ?.classList.contains("hidden");
        const confirmOpen = !document
          .getElementById("appConfirmModal")
          ?.classList.contains("hidden");
        if (settingsOpen || statsOpen || dashOpen || onboardingOpen || confirmOpen) return;

        if (!__scrollBlockersOn || !window.___bgScrollGuards) return;
        __scrollBlockersOn = false;

        const { wheelBlock, touchBlock, keyBlock } = window.___bgScrollGuards;
        document.removeEventListener("wheel", wheelBlock, { capture: true });
        document.removeEventListener("touchmove", touchBlock, {
          capture: true,
        });
        document.removeEventListener("keydown", keyBlock, true);
        window.___bgScrollGuards = null;
      }

      function isSettingsOpen() {
        const m = document.getElementById("settingsMenu");
        return !!(m && !m.classList.contains("hidden"));
      }

      function refocusSettings(afterMs = 140) {
        const attempts = [afterMs, 700, 1400, 2200];
        const doFocus = () => {
          if (!isSettingsOpen()) return;
          if (window.OnScreenKeyboard?.isOpen()) return;
          try {
            window.ui?.refocus?.();
          } catch {}
          const content = document.querySelector(".settings-content");
          if (!content) return;
          const activeTab = content.querySelector(".settings-tab.active");
          const firstFocusable = content.querySelector(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
          );
          (activeTab || firstFocusable || content).focus?.({
            preventScroll: true,
          });
        };
        attempts.forEach((ms) => setTimeout(doFocus, ms));
      }

      function escGateWhileSettings(e) {
        if (window.OnScreenKeyboard?.isOpen() || window.AchievementMediaViewer?.isOpen() || window.AchievementEnablerPanel?.isOpen() || document.getElementById("steamCloudSyncDialog")?.open) return;
        if (e.key !== "Escape") return;
        const menu = document.getElementById("settingsMenu");
        const open = menu && !menu.classList.contains("hidden");
        if (!open) return;
        const onboardingModal = document.getElementById("bootOnboardingModal");
        if (onboardingModal && !onboardingModal.classList.contains("hidden")) {
          return;
        }
        const confirmModal = document.getElementById("appConfirmModal");
        if (confirmModal && !confirmModal.classList.contains("hidden")) {
          return;
        }

        e.stopImmediatePropagation();
        e.preventDefault();

        const searchInput = document.getElementById("settingsSearchInput");
        const tabsContent = document.querySelector(".settings-tabs-content");
        if (
          tabsContent?.classList.contains("settings-search-active") ||
          (document.activeElement === searchInput && searchInput?.value?.trim())
        ) {
          if (typeof clearSettingsSearch === "function") clearSettingsSearch();
          if (document.activeElement === searchInput) {
            document.querySelector(".settings-tab.active")?.focus({ preventScroll: true });
          }
          return;
        }

        if (window.__settingsMode === "section") {
          const activeTab = document.querySelector(".settings-tab.active");
          if (activeTab) {
            activeTab.focus({ preventScroll: true });
            window.__settingsMode = "tabs";
          }
          return;
        }

        document.getElementById("closeSettingsBtn")?.click();
      }

      const SETTINGS_LOG_MAX_LINES = 2000;
      const SETTINGS_LOG_POLL_MS = 1500;
      let settingsLogsSources = [];
      let settingsLogsLines = [];
      let settingsLogsActive = false;
      let settingsLogsPaused = false;
      let settingsLogsPollTimer = null;
      let settingsLogsSubscriptionSequence = 0;
      let settingsStatsActive = false;
      let settingsStatsLoadSequence = 0;
      let settingsStatsConfigs = [];
      let settingsStatsSnapshot = { entries: {} };

      function setSettingsDataStatus(elementId, message, isError = false) {
        const element = document.getElementById(elementId);
        if (!element) return;
        element.textContent = message || "";
        element.classList.toggle("settings-data-status-error", isError);
      }

      function formatSettingsStatsNumber(value, maximumFractionDigits = 0) {
        const number = Number(value);
        const safeValue = Number.isFinite(number) ? number : 0;
        try {
          return new Intl.NumberFormat(undefined, {
            maximumFractionDigits,
            minimumFractionDigits: 0,
          }).format(safeValue);
        } catch {
          return maximumFractionDigits > 0
            ? safeValue.toFixed(maximumFractionDigits)
            : String(Math.round(safeValue));
        }
      }

      function calculateSettingsStats(configs, snapshot = {}) {
        const calculate =
          window.AchievementsLibraryStats?.calculateLibraryStats;
        if (typeof calculate !== "function") {
          return {
            totalConfigs: 0,
            activeConfigs: 0,
            ignoredConfigs: 0,
            trackedConfigs: 0,
            perfectGames: 0,
            notStartedGames: 0,
            inProgressGames: 0,
            totalAchievements: 0,
            unlockedAchievements: 0,
            lockedAchievements: 0,
            activePlatforms: 0,
            completionRate: 0,
            platformRows: [],
          };
        }
        return calculate(configs, snapshot, {
          isIgnored: (config) => {
            if (!config?.appid || blacklistState.hydrated !== true) {
              return config?.blacklisted === true;
            }
            return isAppIdInBlacklist(config.appid, config?.platform);
          },
        });
      }

      function getSettingsStatsPlatformLabel(platform) {
        const normalized = String(platform || "unknown")
          .trim()
          .toLowerCase();
        const knownLabels = {
          steam: "Steam",
          "steam-official": "Steam Official",
          uplay: "Uplay",
          "ubisoft-official": "Ubisoft Official",
          "ea-official": "EA Official",
          epic: "Epic",
          "epic-official": "Epic Official",
          gog: "GOG",
          "gog-official": "GOG Official",
          "xbox-pc": "Xbox PC",
          retroachievements: "RetroAchievements",
          ps3recomp: "PS3 Recomp",
          ps4recomp: "PS4 Recomp",
          pcports: "PC Ports",
          x360recomp: "Xbox 360 Recomp",
          xenia: "Xenia",
          rpcs3: "RPCS3",
          shadps4: "PS4",
          kytyps5: "PS5 (KytyPS5)",
          markerpatch: "MarkerPatch",
          madnesspatch: "MadnessPatch",
          xlivelessness: "XLiveLessNess",
        };
        if (knownLabels[normalized]) return knownLabels[normalized];
        if (!normalized || normalized === "unknown") {
          return tUi("dashboard.platformFilter.unknown", "Unknown");
        }
        return normalized
          .split("-")
          .map((part) =>
            part ? part.charAt(0).toUpperCase() + part.slice(1) : part,
          )
          .join(" ");
      }

      function renderSettingsStatsPlatformRows(platformRows = []) {
        const body = document.getElementById("settingsStatsPlatformRows");
        const empty = document.getElementById("settingsStatsPlatformEmpty");
        if (!body) return;
        body.replaceChildren();

        const rows = (Array.isArray(platformRows) ? platformRows : [])
          .map((row) => ({
            ...row,
            label: getSettingsStatsPlatformLabel(row?.platform),
          }))
          .sort((left, right) =>
            left.label.localeCompare(right.label, undefined, {
              sensitivity: "base",
            }),
          );

        for (const row of rows) {
          const tableRow = document.createElement("tr");
          const values = [
            row.label,
            formatSettingsStatsNumber(row.activeConfigs),
            formatSettingsStatsNumber(row.ignoredConfigs),
            formatSettingsStatsNumber(row.perfectGames),
            formatSettingsStatsNumber(row.notStartedGames),
            formatSettingsStatsNumber(row.inProgressGames),
            formatSettingsStatsNumber(row.totalAchievements),
            formatSettingsStatsNumber(row.unlockedAchievements),
            formatSettingsStatsNumber(row.lockedAchievements),
            `${formatSettingsStatsNumber(row.completionRate, 1)}%`,
          ];
          values.forEach((value, index) => {
            const cell = document.createElement(index === 0 ? "th" : "td");
            if (index === 0) cell.scope = "row";
            else cell.className = "settings-stats-table-number";
            cell.textContent = value;
            tableRow.appendChild(cell);
          });
          body.appendChild(tableRow);
        }
        if (empty) empty.hidden = rows.length > 0;
      }

      function renderSettingsStats() {
        const metrics = calculateSettingsStats(
          settingsStatsConfigs,
          settingsStatsSnapshot,
        );
        const values = {
          settingsStatsTotalConfigs: metrics.totalConfigs,
          settingsStatsActiveGames: metrics.activeConfigs,
          settingsStatsIgnoredGames: metrics.ignoredConfigs,
          settingsStatsPerfectGames: metrics.perfectGames,
          settingsStatsNotStartedGames: metrics.notStartedGames,
          settingsStatsInProgressGames: metrics.inProgressGames,
          settingsStatsTotalAchievements: metrics.totalAchievements,
          settingsStatsUnlockedAchievements: metrics.unlockedAchievements,
          settingsStatsLockedAchievements: metrics.lockedAchievements,
          settingsStatsActivePlatforms: metrics.activePlatforms,
        };
        for (const [id, value] of Object.entries(values)) {
          const element = document.getElementById(id);
          if (element) element.textContent = formatSettingsStatsNumber(value);
        }

        const completion = Math.min(
          100,
          Math.max(0, Number(metrics.completionRate) || 0),
        );
        const completionText = `${formatSettingsStatsNumber(completion, 1)}%`;
        const completionValue = document.getElementById(
          "settingsStatsCompletionValue",
        );
        if (completionValue) completionValue.textContent = completionText;
        const completionBar = document.getElementById(
          "settingsStatsCompletionBar",
        );
        if (completionBar) completionBar.style.width = `${completion}%`;
        const completionTrack = document.getElementById(
          "settingsStatsCompletionTrack",
        );
        if (completionTrack) {
          completionTrack.setAttribute("aria-valuenow", completion.toFixed(1));
          completionTrack.setAttribute("aria-valuetext", completionText);
        }

        const coverage = document.getElementById("settingsStatsCoverage");
        if (coverage) {
          coverage.textContent = tUiFmt(
            "settings.stats.coverageActive",
            {
              tracked: formatSettingsStatsNumber(metrics.trackedConfigs),
              total: formatSettingsStatsNumber(metrics.activeConfigs),
            },
            "Achievement data is available for {tracked} of {total} active configs.",
          );
        }
        renderSettingsStatsPlatformRows(metrics.platformRows);
      }

      function refreshSettingsStatsText() {
        renderSettingsStats();
      }

      async function loadSettingsStats() {
        const sequence = ++settingsStatsLoadSequence;
        setSettingsDataStatus(
          "settingsStatsStatus",
          tUi("settings.stats.loading", "Loading library stats…"),
        );
        try {
          let configs = Array.from(configMetaIndex.values()).filter(Boolean);
          if (!configs.length) {
            configs = normalizeConfigList(await window.api?.loadConfigs?.());
            if (configs.length) cacheConfigMeta(configs);
          }
          const snapshot = await window.api?.loadDashboardSummary?.();
          if (sequence !== settingsStatsLoadSequence || !settingsStatsActive) {
            return;
          }
          if (snapshot?.ok === false) {
            throw new Error(snapshot?.error || "stats-summary-load-failed");
          }
          settingsStatsConfigs = configs;
          settingsStatsSnapshot = snapshot || { entries: {} };
          renderSettingsStats();
          setSettingsDataStatus("settingsStatsStatus", "");
        } catch (error) {
          if (sequence !== settingsStatsLoadSequence || !settingsStatsActive) {
            return;
          }
          setSettingsDataStatus(
            "settingsStatsStatus",
            tUi(
              "settings.stats.loadFailed",
              "Library stats could not be loaded.",
            ),
            true,
          );
        }
      }

      function activateSettingsStats() {
        settingsStatsActive = true;
        void loadSettingsStats();
      }

      function deactivateSettingsStats() {
        settingsStatsActive = false;
        settingsStatsLoadSequence += 1;
        settingsStatsConfigs = [];
        settingsStatsSnapshot = { entries: {} };
        document.getElementById("settingsStatsPlatformRows")?.replaceChildren();
      }

      function getSettingsLogSourceLabel(sourceId) {
        const source = settingsLogsSources.find(
          (entry) => entry.id === sourceId,
        );
        return tUi(
          `settings.logs.source.${sourceId}`,
          source?.label || sourceId,
        );
      }

      function populateSettingsLogSources() {
        const select = document.getElementById("settingsLogsSourceSelect");
        if (!select) return false;
        const previous = select.value;
        const fragment = document.createDocumentFragment();
        for (const source of settingsLogsSources) {
          const option = document.createElement("option");
          option.value = source.id;
          option.textContent = getSettingsLogSourceLabel(source.id);
          fragment.appendChild(option);
        }
        select.replaceChildren(fragment);
        if (settingsLogsSources.some((source) => source.id === previous)) {
          select.value = previous;
        } else {
          const preferred =
            settingsLogsSources.find(
              (source) => source.id === "app" && source.exists,
            ) ||
            settingsLogsSources.find((source) => source.exists) ||
            settingsLogsSources.find((source) => source.id === "app") ||
            settingsLogsSources[0];
          select.value = preferred?.id || "";
        }
        return select.value !== previous;
      }

      function renderSettingsLogs() {
        const output = document.getElementById("settingsLogsOutput");
        if (!output) return;
        const query = String(
          document.getElementById("settingsLogsSearchInput")?.value || "",
        )
          .trim()
          .toLocaleLowerCase();
        const level =
          document.getElementById("settingsLogsLevelSelect")?.value || "all";
        const filtered = settingsLogsLines.filter((line) => {
          const text = String(line || "");
          if (level !== "all" && !text.includes(`[${level}]`)) return false;
          return !query || text.toLocaleLowerCase().includes(query);
        });
        output.textContent = filtered.length
          ? filtered.join("\n")
          : tUi("settings.logs.empty", "No matching log entries.");
        const autoScroll = document.getElementById("settingsLogsAutoScroll");
        if (autoScroll?.checked) output.scrollTop = output.scrollHeight;
      }

      function refreshSettingsLogsText() {
        const search = document.getElementById("settingsLogsSearchInput");
        if (search) {
          search.placeholder = tUi(
            "settings.logs.searchPlaceholder",
            "Filter log lines",
          );
        }
        const pause = document.getElementById("settingsLogsPauseBtn");
        if (pause) {
          pause.textContent = settingsLogsPaused
            ? tUi("settings.logs.resume", "Resume")
            : tUi("settings.logs.pause", "Pause");
        }
        populateSettingsLogSources();
        renderSettingsLogs();
      }

      async function subscribeSettingsLogSource() {
        const select = document.getElementById("settingsLogsSourceSelect");
        const sourceId = String(select?.value || "");
        const sequence = ++settingsLogsSubscriptionSequence;
        if (!settingsLogsActive || !sourceId) return;
        setSettingsDataStatus(
          "settingsLogsStatus",
          tUi("settings.logs.loading", "Loading log…"),
        );
        const result = await window.api?.subscribeLogSource?.(sourceId, {
          maxLines: 1000,
        });
        if (
          sequence !== settingsLogsSubscriptionSequence ||
          !settingsLogsActive ||
          select?.value !== sourceId
        ) {
          return;
        }
        if (!result?.ok) {
          settingsLogsLines = [];
          renderSettingsLogs();
          setSettingsDataStatus(
            "settingsLogsStatus",
            result?.error ||
              tUi("settings.logs.loadFailed", "Could not read this log."),
            true,
          );
          return;
        }
        settingsLogsLines = Array.isArray(result.lines) ? result.lines : [];
        renderSettingsLogs();
        setSettingsDataStatus(
          "settingsLogsStatus",
          result.exists
            ? `${tUi("settings.logs.live", "Live")}: ${getSettingsLogSourceLabel(sourceId)}`
            : tUi(
                "settings.logs.waiting",
                "Waiting for this log file to be created…",
              ),
        );
      }

      async function activateSettingsLogs() {
        settingsLogsActive = true;
        clearInterval(settingsLogsPollTimer);
        settingsLogsPollTimer = setInterval(() => {
          if (settingsLogsActive && !settingsLogsPaused) {
            void subscribeSettingsLogSource();
          }
        }, SETTINGS_LOG_POLL_MS);
        try {
          const result = await window.api?.listLogSources?.();
          if (!settingsLogsActive) return;
          if (!result?.ok) {
            throw new Error(result?.error || "logs-list-failed");
          }
          settingsLogsSources = Array.isArray(result.sources)
            ? result.sources
            : [];
          populateSettingsLogSources();
          await subscribeSettingsLogSource();
        } catch (error) {
          setSettingsDataStatus(
            "settingsLogsStatus",
            error?.message ||
              tUi(
                "settings.logs.loadFailed",
                "Could not read application logs.",
              ),
            true,
          );
        }
      }

      function deactivateSettingsLogs() {
        settingsLogsActive = false;
        clearInterval(settingsLogsPollTimer);
        settingsLogsPollTimer = null;
        settingsLogsSubscriptionSequence += 1;
        settingsLogsLines = [];
        settingsLogsSources = [];
        const output = document.getElementById("settingsLogsOutput");
        if (output) output.textContent = "";
        void window.api?.unsubscribeLogSource?.();
      }

      function bindSettingsDataTabs() {
        const sourceSelect = document.getElementById(
          "settingsLogsSourceSelect",
        );
        if (sourceSelect && sourceSelect.dataset.bound !== "1") {
          sourceSelect.dataset.bound = "1";
          sourceSelect.addEventListener("change", () => {
            settingsLogsLines = [];
            renderSettingsLogs();
            void subscribeSettingsLogSource();
          });
        }
        for (const id of [
          "settingsLogsSearchInput",
          "settingsLogsLevelSelect",
        ]) {
          const element = document.getElementById(id);
          if (element && element.dataset.bound !== "1") {
            element.dataset.bound = "1";
            element.addEventListener(
              id.endsWith("Input") ? "input" : "change",
              () => {
                renderSettingsLogs();
              },
            );
          }
        }
        const pause = document.getElementById("settingsLogsPauseBtn");
        if (pause && pause.dataset.bound !== "1") {
          pause.dataset.bound = "1";
          pause.addEventListener("click", () => {
            settingsLogsPaused = !settingsLogsPaused;
            refreshSettingsLogsText();
            setSettingsDataStatus(
              "settingsLogsStatus",
              settingsLogsPaused
                ? tUi("settings.logs.paused", "Live updates paused.")
                : `${tUi("settings.logs.live", "Live")}: ${getSettingsLogSourceLabel(document.getElementById("settingsLogsSourceSelect")?.value || "")}`,
            );
          });
        }
        const clear = document.getElementById("settingsLogsClearBtn");
        if (clear && clear.dataset.bound !== "1") {
          clear.dataset.bound = "1";
          clear.addEventListener("click", () => {
            settingsLogsLines = [];
            renderSettingsLogs();
          });
        }
        const openFolder = document.getElementById("settingsLogsOpenFolderBtn");
        if (openFolder && openFolder.dataset.bound !== "1") {
          openFolder.dataset.bound = "1";
          openFolder.addEventListener("click", async () => {
            const result = await window.api?.openLogsFolder?.();
            if (!result?.ok) {
              showNotification(
                result?.error ||
                  tUi(
                    "settings.logs.openFolderFailed",
                    "Could not open the logs folder.",
                  ),
                "#f44336",
              );
            }
          });
        }

        if (!window.__settingsLogsAppendUnsubscribe) {
          window.__settingsLogsAppendUnsubscribe =
            window.api?.onSettingsLogAppend?.((payload) => {
              if (!settingsLogsActive || !payload) return;
              const sourceId = document.getElementById(
                "settingsLogsSourceSelect",
              )?.value;
              if (payload.sourceId !== sourceId) return;
              const incoming = Array.isArray(payload.lines)
                ? payload.lines
                : [];
              settingsLogsLines = payload.reset
                ? incoming
                : settingsLogsLines.concat(incoming);
              if (settingsLogsLines.length > SETTINGS_LOG_MAX_LINES) {
                settingsLogsLines = settingsLogsLines.slice(
                  -SETTINGS_LOG_MAX_LINES,
                );
              }
              if (!settingsLogsPaused) renderSettingsLogs();
              if (!settingsLogsPaused) {
                setSettingsDataStatus(
                  "settingsLogsStatus",
                  `${tUi("settings.logs.live", "Live")}: ${getSettingsLogSourceLabel(sourceId)}`,
                );
              }
            });
        }

        if (!window.__settingsLogsSourcesUnsubscribe) {
          window.__settingsLogsSourcesUnsubscribe =
            window.api?.onSettingsLogSourcesChanged?.((payload) => {
              if (!settingsLogsActive || !payload) return;
              const sources = Array.isArray(payload.sources)
                ? payload.sources
                : [];
              settingsLogsSources = sources;
              const selectionChanged = populateSettingsLogSources();
              if (selectionChanged) {
                settingsLogsLines = [];
                renderSettingsLogs();
                void subscribeSettingsLogSource();
              }
            });
        }

        if (!window.__settingsStatsSummaryUnsubscribe) {
          window.__settingsStatsSummaryUnsubscribe = window.api?.on?.(
            "dashboard:summary-updated",
            (payload = {}) => {
              const nextEntries = {
                ...(settingsStatsSnapshot?.entries || {}),
              };
              for (const [name, entry] of Object.entries(
                payload.entries || {},
              )) {
                nextEntries[name] = entry;
              }
              for (const name of Array.isArray(payload.removed)
                ? payload.removed
                : []) {
                delete nextEntries[name];
              }
              settingsStatsSnapshot = {
                ...settingsStatsSnapshot,
                entries: nextEntries,
              };
              if (settingsStatsActive) renderSettingsStats();
            },
          );
        }
      }

      bindSettingsDataTabs();

      let __bodyOverflowPrev = "";

      const SETTINGS_MODAL_MIN_WIDTH = 560;
      const SETTINGS_MODAL_MIN_HEIGHT = 520;
      const SETTINGS_MODAL_DEFAULT_WIDTH = 960;
      const SETTINGS_MODAL_DEFAULT_HEIGHT = 760;
      const SETTINGS_MODAL_EDGE_GAP = 12;
      let activeSettingsResize = null;

      const clampSettingsDimension = (value, min, max) =>
        Math.min(Math.max(Number(value) || min, min), max);

      function getSettingsModalLimits(settingsMenu) {
        const titlebarHeight =
          document.getElementById("titlebar")?.offsetHeight || 36;
        const hostWidth = Math.max(
          0,
          settingsMenu?.clientWidth || window.innerWidth || 0,
        );
        const hostHeight = Math.max(
          0,
          settingsMenu?.clientHeight ||
            Math.max(0, (window.innerHeight || 0) - titlebarHeight),
        );
        const maxWidth = Math.max(0, hostWidth - SETTINGS_MODAL_EDGE_GAP * 2);
        const maxHeight = Math.max(0, hostHeight - SETTINGS_MODAL_EDGE_GAP * 2);
        return {
          hostWidth,
          hostHeight,
          minWidth: Math.min(SETTINGS_MODAL_MIN_WIDTH, maxWidth),
          minHeight: Math.min(SETTINGS_MODAL_MIN_HEIGHT, maxHeight),
          maxWidth,
          maxHeight,
        };
      }

      function normalizeSettingsModalSize(value, limits) {
        if (!limits?.maxWidth || !limits?.maxHeight) return null;
        const width = Number(value?.width);
        const height = Number(value?.height);
        if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
        return {
          width: Math.round(
            clampSettingsDimension(width, limits.minWidth, limits.maxWidth),
          ),
          height: Math.round(
            clampSettingsDimension(height, limits.minHeight, limits.maxHeight),
          ),
        };
      }

      function applySettingsModalLayout({ useSavedSize = false } = {}) {
        const settingsMenu = document.getElementById("settingsMenu");
        const content = settingsMenu?.querySelector(".settings-content");
        if (!settingsMenu || !content) return false;
        const limits = getSettingsModalLimits(settingsMenu);
        if (!limits.maxWidth || !limits.maxHeight) return false;

        const currentRect = content.getBoundingClientRect();
        const savedSize = useSavedSize
          ? normalizeSettingsModalSize(
              getCachedPreferences()?.settingsModalSize,
              limits,
            )
          : null;
        const compact = limits.hostWidth <= 720 || limits.hostHeight <= 700;
        const fallbackSize = {
          width: compact
            ? limits.hostWidth * 0.94
            : SETTINGS_MODAL_DEFAULT_WIDTH,
          height: compact
            ? limits.hostHeight * 0.9
            : SETTINGS_MODAL_DEFAULT_HEIGHT,
        };
        const requestedSize =
          savedSize ||
          (!useSavedSize && currentRect.width > 0 && currentRect.height > 0
            ? { width: currentRect.width, height: currentRect.height }
            : fallbackSize);
        const size = normalizeSettingsModalSize(requestedSize, limits);
        if (!size) return false;

        content.classList.add("settings-resize-positioned");
        content.style.width = `${size.width}px`;
        content.style.height = `${size.height}px`;
        content.style.maxWidth = `${limits.maxWidth}px`;
        content.style.maxHeight = `${limits.maxHeight}px`;
        content.style.left = `${Math.max(
          SETTINGS_MODAL_EDGE_GAP,
          Math.round((limits.hostWidth - size.width) / 2),
        )}px`;
        content.style.top = `${Math.max(
          SETTINGS_MODAL_EDGE_GAP,
          Math.round((limits.hostHeight - size.height) / 2),
        )}px`;
        return true;
      }

      function persistSettingsModalSize(content) {
        const rect = content?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        window.api
          ?.savePreferences?.({
            settingsModalSize: {
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
          })
          ?.catch?.((error) => {
            console.warn("settings-modal:size-save-failed", error);
          });
      }

      function finishSettingsModalResize({ persist = true } = {}) {
        const state = activeSettingsResize;
        if (!state) return;
        activeSettingsResize = null;
        state.handle.removeEventListener("pointermove", state.onMove);
        state.handle.removeEventListener("pointerup", state.onEnd);
        state.handle.removeEventListener("pointercancel", state.onEnd);
        try {
          if (state.handle.hasPointerCapture(state.pointerId)) {
            state.handle.releasePointerCapture(state.pointerId);
          }
        } catch {}
        state.content.classList.remove("settings-resizing");
        document.documentElement.style.cursor = "";
        if (persist) persistSettingsModalSize(state.content);
      }

      function beginSettingsModalResize(event) {
        if (event.button !== 0 || activeSettingsResize) return;
        const handle = event.currentTarget;
        const direction = String(handle?.dataset?.settingsResize || "");
        const settingsMenu = document.getElementById("settingsMenu");
        const content = settingsMenu?.querySelector(".settings-content");
        if (!settingsMenu || !content || !direction) return;

        const hostRect = settingsMenu.getBoundingClientRect();
        const rect = content.getBoundingClientRect();
        const limits = getSettingsModalLimits(settingsMenu);
        const start = {
          x: event.clientX,
          y: event.clientY,
          width: rect.width,
          height: rect.height,
          centerX: rect.left - hostRect.left + rect.width / 2,
          centerY: rect.top - hostRect.top + rect.height / 2,
        };

        const onMove = (moveEvent) => {
          if (moveEvent.pointerId !== event.pointerId) return;
          const dx = moveEvent.clientX - start.x;
          const dy = moveEvent.clientY - start.y;
          const horizontalDelta = direction.includes("w") ? -dx : dx;
          const verticalDelta = direction.includes("n") ? -dy : dy;
          const centeredMaxWidth = Math.max(
            0,
            Math.min(
              start.centerX - SETTINGS_MODAL_EDGE_GAP,
              limits.hostWidth - SETTINGS_MODAL_EDGE_GAP - start.centerX,
            ) * 2,
          );
          const centeredMaxHeight = Math.max(
            0,
            Math.min(
              start.centerY - SETTINGS_MODAL_EDGE_GAP,
              limits.hostHeight - SETTINGS_MODAL_EDGE_GAP - start.centerY,
            ) * 2,
          );
          const width = clampSettingsDimension(
            start.width + horizontalDelta * 2,
            Math.min(limits.minWidth, centeredMaxWidth),
            centeredMaxWidth,
          );
          const height = clampSettingsDimension(
            start.height + verticalDelta * 2,
            Math.min(limits.minHeight, centeredMaxHeight),
            centeredMaxHeight,
          );
          const left = start.centerX - width / 2;
          const top = start.centerY - height / 2;

          content.style.left = `${Math.round(left)}px`;
          content.style.top = `${Math.round(top)}px`;
          content.style.width = `${Math.round(width)}px`;
          content.style.height = `${Math.round(height)}px`;
          moveEvent.preventDefault();
        };
        const onEnd = (endEvent) => {
          if (endEvent.pointerId !== event.pointerId) return;
          finishSettingsModalResize({ persist: true });
        };

        activeSettingsResize = {
          handle,
          content,
          pointerId: event.pointerId,
          onMove,
          onEnd,
        };
        content.classList.add(
          "settings-resize-positioned",
          "settings-resizing",
        );
        document.documentElement.style.cursor = getComputedStyle(handle).cursor;
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onEnd);
        handle.addEventListener("pointercancel", onEnd);
        try {
          handle.setPointerCapture(event.pointerId);
        } catch (error) {
          console.warn("settings-modal:pointer-capture-failed", error);
          finishSettingsModalResize({ persist: false });
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      }

      document
        .querySelectorAll("[data-settings-resize]")
        .forEach((handle) =>
          handle.addEventListener("pointerdown", beginSettingsModalResize),
        );

      window.addEventListener("resize", () => {
        if (!isSettingsOpen() || activeSettingsResize) return;
        applySettingsModalLayout({ useSavedSize: false });
      });

      function openSettingsModal() {
        window.__closeDashboardFloatingSelect?.();
        if (isStatsModalOpen()) closeStatsModal();
        const settingsMenu = document.getElementById("settingsMenu");
        const content = document.querySelector(".settings-content");

        window.__dsPrepareSettingsOpen?.();
        applySettingsModalLayout({ useSavedSize: true });
        setInertExcept(["settingsMenu", "titlebar"]);
        settingsMenu.classList.remove("hidden");
        document.documentElement.classList.add("settings-open");
        document.body.classList.add("settings-open");
        window.__dsSyncSettingsIndicator?.({ instant: true });
        void loadAppThemeRegistry({ reload: false }).then(() => {
          const prefs = getCachedPreferences();
          const targetTheme = prefs.appTheme || "dracula";
          populateAppThemeSelect(targetTheme);
          if (
            document.documentElement.dataset.theme &&
            document.documentElement.dataset.theme !== targetTheme
          ) {
            applyAppTheme(targetTheme);
          }
        });

        installBgScrollBlockers();

        const stopOutside = (e) => {
          if (!settingsMenu || settingsMenu.classList.contains("hidden"))
            return;
          const isInsideOnboardingModal = e.target?.closest?.(
            "#bootOnboardingModal:not(.hidden), #profileRestoreOnboardingModal:not(.hidden)",
          );
          const isInsideConfirmModal = e.target?.closest?.(
            "#appConfirmModal:not(.hidden), #achievementEnablerModal:not(.hidden), #achievementMediaModal:not(.hidden), #onScreenKeyboardModal:not([hidden]), #gameArtworkModal[open], #steamCloudSyncDialog[open]",
          );
          if (
            !content.contains(e.target) &&
            !isInsideOnboardingModal &&
            !isInsideConfirmModal
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        };
        if (!window.__settingsWheelGuards) {
          document.addEventListener("wheel", stopOutside, {
            passive: false,
            capture: true,
          });
          document.addEventListener("touchmove", stopOutside, {
            passive: false,
            capture: true,
          });
          window.__settingsWheelGuards = true;
        }

        trapFocus(content);
        settingsEnterTabsMode();
        document.addEventListener("keydown", escGateWhileSettings, {
          capture: true,
        });
        void syncEpicOfficialAccountStatus();
        void syncXboxPcStatus();
        void syncRetroAchievementsStatus();
        const activeSettingsTab = document
          .querySelector(".settings-tab.active")
          ?.getAttribute("data-tab");
        if (activeSettingsTab === "logs") {
          void activateSettingsLogs();
        } else if (activeSettingsTab === "backupRestore") {
          void refreshSaveBackupSettingsPanel();
          void refreshMobileSyncSettingsPanel();
        } else if (activeSettingsTab === "customisation") {
          void renderThemeCustomisationEditor?.();
          void openNotificationCustomisationEditor?.();
        }
      }

      let settingsOpenPreparationPromise = null;

      async function retrySettingsOptionLoad(loader) {
        try {
          return await loader();
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 150));
          return loader();
        }
      }

      function showSettingsOptionLoadError(selectId, message) {
        const select = document.getElementById(selectId);
        if (!select) return;
        select.innerHTML = "";
        const option = document.createElement("option");
        option.value = "";
        option.textContent = message;
        option.disabled = true;
        option.selected = true;
        select.appendChild(option);
      }

      function openSettingsWithReadyOptions() {
        if (isSettingsOpen()) {
          return Promise.resolve();
        }
        if (settingsOpenPreparationPromise) {
          return settingsOpenPreparationPromise;
        }

        const prefs = getCachedPreferences() || {};
        const mainPresetReady =
          (document.getElementById("presetDropdown")?.options?.length || 0) > 0;
        const mainSoundReady =
          (document.getElementById("soundSelect")?.options?.length || 0) > 0;
        if (
          window.__settingsOptionsHydrated === true &&
          mainPresetReady &&
          mainSoundReady
        ) {
          syncSettingsToModal({ skipSanPresetLoad: true });
          openSettingsModal();
          return Promise.resolve();
        }

        settingsOpenPreparationPromise = Promise.allSettled([
          retrySettingsOptionLoad(() => ensurePresetOptionsLoaded()),
          retrySettingsOptionLoad(() =>
            ensureSoundOptionsLoaded(prefs.sound || ""),
          ),
          populateSanPresetControls(prefs),
        ])
          .then((results) => {
            if (results.every((result) => result.status === "fulfilled")) {
              window.__settingsOptionsHydrated = true;
            }
            syncSettingsToModal({ skipSanPresetLoad: true });
            const labels = ["presets", "sounds", "SAN presets"];
            results.forEach((result, index) => {
              if (result.status !== "rejected") return;
              console.error(
                `Failed to prepare Settings ${labels[index]}:`,
                result.reason,
              );
              if (index === 0) {
                showSettingsOptionLoadError(
                  "settings-presetDropdown",
                  tUi("log.presetsLoadError", "Error loading presets"),
                );
              } else if (index === 1) {
                showSettingsOptionLoadError(
                  "settings-soundSelect",
                  tUi("log.soundLoadError", "Sound Load Error"),
                );
              }
            });
            openSettingsModal();
            logUiEvent("info", "ui:settings:options-ready", {
              presets: document.getElementById("settings-presetDropdown")?.options.length || 0,
              sanPresets: cachedSanPresets.length,
              failedLoads: results.flatMap((result, index) =>
                result.status === "rejected" ? [labels[index]] : []),
            });
          })
          .finally(() => {
            settingsOpenPreparationPromise = null;
          });

        return settingsOpenPreparationPromise;
      }

      if (window.api?.on) {
        window.api.on("tray:open-settings", () => {
          if (typeof openSettingsWithReadyOptions === "function") {
            void openSettingsWithReadyOptions();
          } else {
            document.getElementById("settingsBtn")?.click();
          }
        });
      }

      function closeSettingsModal() {
        window.api.previewOverlayOpacity(null);
        window.api.previewOverlayBackgroundTransparency(null);
        const opacitySlider = document.getElementById("settings-overlayOpacitySlider");
        if (opacitySlider) opacitySlider.dataset.opacityDirty = "0";
        hydrateOverlayOpacity(getCachedPreferences()?.overlayOpacity);
        const backgroundSlider = document.getElementById("settings-overlayBackgroundTransparencySlider");
        if (backgroundSlider) backgroundSlider.dataset.opacityDirty = "0";
        hydrateOverlayBackgroundTransparency(getCachedPreferences()?.overlayBackgroundTransparency);
        window.dispatchEvent(
          new Event("notification-customisation:settings-closed"),
        );
        void window.api?.closeLivePresetPreview?.();
        finishSettingsModalResize({ persist: true });
        if (typeof clearSettingsSearch === "function") clearSettingsSearch();
        window.__settingsMode = null;
        deactivateSettingsLogs();

        const settingsMenu = document.getElementById("settingsMenu");
        const content = document.querySelector(".settings-content");

        untrapFocus(content);
        settingsMenu.classList.add("hidden");

        document.documentElement.classList.remove("settings-open");
        document.body.classList.remove("settings-open");

        document.removeEventListener("keydown", escGateWhileSettings, {
          capture: true,
        });

        removeBgScrollBlockers();

        if (window.__dashboardOpen) {
          try {
            setBackgroundInert(true);
          } catch {}
          refocusDashboard();
        } else {
          clearInertAll();
        }
      }

      document
        .getElementById("settingsBtn")
        .addEventListener("click", (event) => {
          event.stopPropagation();
          void openSettingsWithReadyOptions();
        });

      document
        .getElementById("closeSettingsBtn")
        .addEventListener("click", async () => {
          syncSettingsFromModal();
          await persistSettingsPreferences();
          closeSettingsModal();
        });

      document
        .getElementById("settingsMenu")
        .addEventListener("click", async (event) => {
          const settingsContent = document.querySelector(".settings-content");
          if (!settingsContent.contains(event.target)) {
            syncSettingsFromModal();
            await persistSettingsPreferences();
            closeSettingsModal();
          }
        });

      function isStatsModalOpen() {
        const modal = document.getElementById("statsModal");
        return Boolean(modal && !modal.classList.contains("hidden"));
      }

      function escGateWhileStats(event) {
        if (event.key !== "Escape" || !isStatsModalOpen()) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        closeStatsModal();
      }

      function openStatsModal() {
        const modal = document.getElementById("statsModal");
        if (!modal) return;
        window.__closeDashboardFloatingSelect?.();
        if (isSettingsOpen()) closeSettingsModal();
        setInertExcept(["statsModal", "titlebar"]);
        modal.classList.remove("hidden");
        document.documentElement.classList.add("stats-open");
        document.body.classList.add("stats-open");
        installBgScrollBlockers();
        document.addEventListener("keydown", escGateWhileStats, {
          capture: true,
        });
        document.getElementById("statsBtn")?.setAttribute("aria-expanded", "true");
        activateSettingsStats();
        const closeBtn = document.getElementById("closeStatsBtn");
        const content = modal.querySelector(".stats-modal-content");
        (closeBtn || content || modal).focus?.({ preventScroll: true });
      }

      function closeStatsModal() {
        const modal = document.getElementById("statsModal");
        if (!modal || modal.classList.contains("hidden")) return;
        deactivateSettingsStats();
        modal.classList.add("hidden");
        document.documentElement.classList.remove("stats-open");
        document.body.classList.remove("stats-open");
        document.removeEventListener("keydown", escGateWhileStats, {
          capture: true,
        });
        document.getElementById("statsBtn")?.setAttribute("aria-expanded", "false");
        removeBgScrollBlockers();
        if (window.__dashboardOpen) {
          try {
            setBackgroundInert(true);
          } catch {}
          refocusDashboard();
        } else {
          clearInertAll();
        }
      }

      window.isStatsModalOpen = isStatsModalOpen;
      window.openStatsModal = openStatsModal;
      window.closeStatsModal = closeStatsModal;

      document.getElementById("statsBtn")?.addEventListener("click", (event) => {
        event.stopPropagation();
        if (isStatsModalOpen()) closeStatsModal();
        else openStatsModal();
      });

      document.getElementById("closeStatsBtn")?.addEventListener("click", () => {
        closeStatsModal();
      });

      document.getElementById("statsModal")?.addEventListener("click", (event) => {
        const content = event.currentTarget?.querySelector?.(".stats-modal-content");
        if (content && !content.contains(event.target)) {
          closeStatsModal();
        }
      });

      const dashboardStatsStrip = document.getElementById("dashboardStats");
      if (dashboardStatsStrip) {
        dashboardStatsStrip.addEventListener("click", () => {
          openStatsModal();
        });
        dashboardStatsStrip.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openStatsModal();
          }
        });
      }

      function formatProfileBackupBytes(value) {
        const bytes = Math.max(0, Number(value) || 0);
        if (bytes < 1024) return `${bytes} B`;
        const units = ["KB", "MB", "GB", "TB"];
        let amount = bytes / 1024;
        let unit = units[0];
        for (
          let index = 1;
          index < units.length && amount >= 1024;
          index += 1
        ) {
          amount /= 1024;
          unit = units[index];
        }
        return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${unit}`;
      }

      function buildProfileBackupPreviewNotes(preview = {}) {
        const summary = preview?.summary || {};
        let createdAt = tUi("settings.backup.unknown", "Unknown");
        try {
          if (preview?.createdAt) {
            createdAt = new Date(preview.createdAt).toLocaleString();
          }
        } catch {}
        return [
          tUiFmt(
            "settings.backup.previewCreated",
            { value: createdAt },
            `Created: ${createdAt}`,
          ),
          tUiFmt(
            "settings.backup.previewVersion",
            {
              value: String(
                preview?.appVersion ||
                  tUi("settings.backup.unknown", "Unknown"),
              ),
            },
            `App version: ${preview?.appVersion || "Unknown"}`,
          ),
          tUiFmt(
            "settings.backup.previewConfigs",
            { count: String(Number(summary.configCount || 0)) },
            `Configs: ${Number(summary.configCount || 0)}`,
          ),
          tUiFmt(
            "settings.backup.previewCache",
            { count: String(Number(summary.cacheCount || 0)) },
            `Cache files: ${Number(summary.cacheCount || 0)}`,
          ),
          tUiFmt(
            "settings.backup.previewPresets",
            { count: String(Number(summary.presetCount || 0)) },
            `Presets: ${Number(summary.presetCount || 0)}`,
          ),
          tUiFmt(
            "settings.backup.previewSize",
            { value: formatProfileBackupBytes(summary.totalBytes) },
            `Uncompressed data: ${formatProfileBackupBytes(summary.totalBytes)}`,
          ),
        ].join("\n");
      }

      async function chooseAndRestoreProfileBackup(
        statusElement = null,
        options = {},
      ) {
        if (
          !window.api?.chooseProfileBackupRestore ||
          !window.api?.restoreProfileBackup
        ) {
          if (statusElement) {
            statusElement.textContent = tUi(
              "settings.backup.restoreFailed",
              "The backup could not be restored.",
            );
          }
          return false;
        }
        if (statusElement) {
          statusElement.textContent = tUi(
            "settings.backup.inspecting",
            "Checking backup…",
          );
        }
        const selected = await window.api.chooseProfileBackupRestore();
        if (selected?.canceled) {
          if (statusElement) statusElement.textContent = "";
          return false;
        }
        if (!selected?.ok || !selected?.token) {
          if (statusElement) {
            statusElement.textContent =
              selected?.error ||
              tUi(
                "settings.backup.restoreFailed",
                "The backup could not be restored.",
              );
          }
          return false;
        }
        const confirmed = await showAppConfirm({
          title: tUi(
            "settings.backup.restoreConfirmTitle",
            "Restore profile backup?",
          ),
          message: tUi(
            "settings.backup.restoreConfirmMessage",
            "The current Novium profile will be replaced by this backup.",
          ),
          detail: tUi(
            "settings.backup.restoreConfirmDetail",
            "Novium will restart. Notifications remain suppressed while the backup is applied.",
          ),
          notesTitle: tUi("settings.backup.previewTitle", "Backup contents"),
          notes: buildProfileBackupPreviewNotes(selected.preview),
          okText: tUi(
            "settings.backup.restoreConfirmButton",
            "Restore and Restart",
          ),
          cancelText: tUi("appConfirmCancelBtn", "Cancel"),
        });
        if (!confirmed) {
          if (statusElement) statusElement.textContent = "";
          return false;
        }
        if (statusElement) {
          statusElement.textContent = tUi(
            "settings.backup.restoring",
            "Preparing restore and restarting…",
          );
        }
        const showImportLoading = options.showImportLoading === true;
        const onboardingModal = document.getElementById(
          "profileRestoreOnboardingModal",
        );
        const onboardingWasVisible = Boolean(
          showImportLoading &&
          onboardingModal &&
          !onboardingModal.classList.contains("hidden"),
        );
        if (onboardingWasVisible) {
          setProfileRestoreOnboardingVisible(false, { restoreFocus: false });
        }
        if (showImportLoading) {
          window.__setProfileImportLoading?.(true);
        }
        let restored;
        try {
          restored = await window.api.restoreProfileBackup(selected.token);
        } catch (error) {
          if (showImportLoading) {
            window.__setProfileImportLoading?.(false);
          }
          if (onboardingWasVisible) {
            setProfileRestoreOnboardingVisible(true);
            setTimeout(() => {
              document
                .getElementById("profileRestoreOnboardingImportBtn")
                ?.focus({ preventScroll: true });
            }, 0);
          }
          throw error;
        }
        if (!restored?.ok) {
          if (showImportLoading) {
            window.__setProfileImportLoading?.(false);
          }
          if (onboardingWasVisible) {
            setProfileRestoreOnboardingVisible(true);
            setTimeout(() => {
              document
                .getElementById("profileRestoreOnboardingImportBtn")
                ?.focus({ preventScroll: true });
            }, 0);
          }
          if (statusElement) {
            statusElement.textContent =
              restored?.error ||
              tUi(
                "settings.backup.restoreFailed",
                "The backup could not be restored.",
              );
          }
          return false;
        }
        return true;
      }

      const settingsBackupStatus = document.getElementById(
        "settingsBackupStatus",
      );
      const settingsBackupExportBtn = document.getElementById(
        "settingsBackupExportBtn",
      );
      const settingsBackupRestoreBtn = document.getElementById(
        "settingsBackupRestoreBtn",
      );
      settingsBackupExportBtn?.addEventListener("click", async () => {
        if (settingsBackupExportBtn.disabled) return;
        settingsBackupExportBtn.disabled = true;
        if (settingsBackupStatus) {
          settingsBackupStatus.textContent = tUi(
            "settings.backup.exporting",
            "Creating backup…",
          );
        }
        try {
          const result = await window.api?.exportProfileBackup?.();
          if (result?.canceled) {
            if (settingsBackupStatus) settingsBackupStatus.textContent = "";
          } else if (result?.ok) {
            if (settingsBackupStatus) {
              settingsBackupStatus.textContent = tUiFmt(
                "settings.backup.exportSuccess",
                { path: String(result.filePath || "") },
                `Backup saved to ${result.filePath || ""}`,
              );
            }
          } else if (settingsBackupStatus) {
            settingsBackupStatus.textContent =
              result?.error ||
              tUi(
                "settings.backup.exportFailed",
                "The backup could not be created.",
              );
          }
        } catch (error) {
          if (settingsBackupStatus) {
            settingsBackupStatus.textContent =
              error?.message ||
              tUi(
                "settings.backup.exportFailed",
                "The backup could not be created.",
              );
          }
        } finally {
          settingsBackupExportBtn.disabled = false;
        }
      });
      settingsBackupRestoreBtn?.addEventListener("click", async () => {
        if (settingsBackupRestoreBtn.disabled) return;
        settingsBackupRestoreBtn.disabled = true;
        try {
          await chooseAndRestoreProfileBackup(settingsBackupStatus, {
            showImportLoading: true,
          });
        } finally {
          settingsBackupRestoreBtn.disabled = false;
        }
      });

      const settingsSaveBackupSummary = document.getElementById("settingsSaveBackupSummary");
      const settingsSaveBackupStatus = document.getElementById("settingsSaveBackupStatus");
      const settingsAutoSaveBackupCheckbox = document.getElementById("settings-autoSaveBackupCheckbox");
      const settingsIncludeCloudSavesCheckbox = document.getElementById("settings-includeCloudSavesCheckbox");
      const settingsSaveBackupMaxSlots = document.getElementById("settings-saveBackupMaxSlots");
      const settingsSaveBackupAllBtn = document.getElementById("settingsSaveBackupAllBtn");
      const settingsSaveCloudUploadBtn = document.getElementById("settingsSaveCloudUploadBtn");
      const settingsSaveCloudDownloadBtn = document.getElementById("settingsSaveCloudDownloadBtn");
      const settingsSaveBackupOpenFolderBtn = document.getElementById("settingsSaveBackupOpenFolderBtn");
      const settingsSteamCloudConnectBtn = document.getElementById("settingsSteamCloudConnectBtn");
      let saveBackupActionBusy = false;
      let saveBackupActiveBtn = null;
      let steamCloudConnectedState = false;

      function setSaveBackupButtonsBusy(busy, installed = true, cloudReady = true, activeBtn = null) {
        saveBackupActionBusy = busy;
        saveBackupActiveBtn = busy ? (activeBtn || saveBackupActiveBtn) : null;
        const buttons = [
          [settingsSaveBackupAllBtn, !installed],
          [settingsSaveCloudUploadBtn, !installed || !cloudReady],
          [settingsSaveCloudDownloadBtn, !installed || !cloudReady],
        ];
        for (const [btn, disabledState] of buttons) {
          if (!btn) continue;
          btn.disabled = busy || disabledState;
          if (busy && btn === saveBackupActiveBtn) {
            btn.setAttribute("aria-busy", "true");
          } else {
            btn.removeAttribute("aria-busy");
          }
        }
        if (settingsSaveBackupOpenFolderBtn) settingsSaveBackupOpenFolderBtn.disabled = !installed;
      }

      async function refreshSaveBackupSettingsPanel() {
        if (!window.api?.getSaveBackupStatus) return;
        try {
          const st = await window.api.getSaveBackupStatus();
          if (settingsAutoSaveBackupCheckbox) {
            settingsAutoSaveBackupCheckbox.checked = st?.autoSaveBackupOnExit !== false;
          }
          if (settingsIncludeCloudSavesCheckbox) {
            settingsIncludeCloudSavesCheckbox.checked = st?.cloudFilterExcluded !== true;
          }
          if (settingsSteamCloudConnectBtn && window.api?.getSteamCloudStatus) {
            const sc = await window.api.getSteamCloudStatus().catch(() => null);
            steamCloudConnectedState = sc?.connected === true;
            settingsSteamCloudConnectBtn.textContent = steamCloudConnectedState
              ? tUi("settings.saveBackup.steamCloudDisconnect", "Disconnect Steam Cloud")
              : tUi("settings.saveBackup.steamCloudConnect", "Connect Steam Cloud");
          }
          if (settingsSaveBackupMaxSlots) {
            const rawMax = Number(getCachedPreferences()?.saveBackupMaxSlots ?? 50);
            settingsSaveBackupMaxSlots.value = String(Math.min(200, Math.max(5, Number.isFinite(rawMax) ? rawMax : 50)));
          }
          if (!st?.installed) {
            if (settingsSaveBackupSummary) {
              settingsSaveBackupSummary.textContent = tUi(
                "settings.saveBackup.notInstalled",
                "Ludusavi was not detected on this PC.",
              );
            }
            setSaveBackupButtonsBusy(false, false, false);
            return;
          }
          const backedUpCount = st.localBackups && typeof st.localBackups === "object"
            ? Object.keys(st.localBackups).length
            : 0;
          const cloudReady = !!(st.cloudSynchronize && st.cloudRemote);
          const parts = [
            st.version || "Ludusavi",
            st.backupPath ? `Folder: ${st.backupPath}` : "",
            cloudReady ? `Cloud: ${st.cloudRemote}` : "Cloud: Not configured",
            `${backedUpCount} backed-up game${backedUpCount === 1 ? "" : "s"}`,
          ].filter(Boolean);
          if (settingsSaveBackupSummary) {
            settingsSaveBackupSummary.textContent = parts.join(" · ");
          }
          setSaveBackupButtonsBusy(saveBackupActionBusy, true, cloudReady);
        } catch (err) {
          if (settingsSaveBackupSummary) {
            settingsSaveBackupSummary.textContent = err?.message || "Failed to inspect Ludusavi status.";
          }
        }
      }

      settingsAutoSaveBackupCheckbox?.addEventListener("change", async (e) => {
        const autoSaveBackupOnExit = e.target.checked === true;
        await window.api?.savePreferences?.({ autoSaveBackupOnExit });
      });
      settingsIncludeCloudSavesCheckbox?.addEventListener("change", async (e) => {
        const includeCloud = e.target.checked === true;
        const res = await window.api?.setSaveBackupCloudFilter?.({ exclude: !includeCloud });
        if (!res?.ok) {
          e.target.checked = !includeCloud;
          setSettingsDataStatus("settingsSaveBackupStatus", res?.error || "Could not update Ludusavi cloud filter.", true);
        } else {
          setSettingsDataStatus(
            "settingsSaveBackupStatus",
            includeCloud ? "Steam & Epic cloud-synced folders included in backups." : "Steam & Epic cloud-synced folders excluded.",
          );
        }
      });
      settingsSteamCloudConnectBtn?.addEventListener("click", async () => {
        if (settingsSteamCloudConnectBtn.disabled) return;
        settingsSteamCloudConnectBtn.disabled = true;
        settingsSteamCloudConnectBtn.setAttribute("aria-busy", "true");
        try {
          if (steamCloudConnectedState) {
            await window.api?.disconnectSteamCloud?.();
            setSettingsDataStatus("settingsSaveBackupStatus", "Disconnected Steam Cloud session.");
            void refreshSaveBackupSettingsPanel();
            return;
          }
          setSettingsDataStatus("settingsSaveBackupStatus", "Opening Steam Cloud sign-in window…");
          const res = await window.api?.connectSteamCloud?.();
          if (res?.connected) {
            setSettingsDataStatus("settingsSaveBackupStatus", "Steam Cloud connected.");
            void refreshSaveBackupSettingsPanel();
            void openSteamCloudSyncDialog({ askPermission: true });
          } else if (!res?.canceled) {
            setSettingsDataStatus("settingsSaveBackupStatus", res?.error || "Steam Cloud sign-in failed.", true);
            void refreshSaveBackupSettingsPanel();
          } else {
            void refreshSaveBackupSettingsPanel();
          }
        } finally {
          settingsSteamCloudConnectBtn.disabled = false;
          settingsSteamCloudConnectBtn.removeAttribute("aria-busy");
        }
      });

      const settingsSteamCloudSyncBtn = document.getElementById("settingsSteamCloudSyncBtn");
      const steamCloudSyncDialog = document.getElementById("steamCloudSyncDialog");
      const steamCloudSyncList = document.getElementById("steamCloudSyncList");
      const steamCloudSyncStatus = document.getElementById("steamCloudSyncStatus");
      const steamCloudSelectedCount = document.getElementById("steamCloudSelectedCount");
      const steamCloudSyncRunBtn = document.getElementById("steamCloudSyncRunBtn");
      const steamCloudSelectAllBtn = document.getElementById("steamCloudSelectAllBtn");
      const steamCloudUnselectAllBtn = document.getElementById("steamCloudUnselectAllBtn");
      const steamCloudSyncCloseBtn = document.getElementById("steamCloudSyncCloseBtn");
      const steamCloudSyncCancelBtn = document.getElementById("steamCloudSyncCancelBtn");
      let steamCloudSyncRunning = false;

      function updateSteamCloudSelectionCount() {
        if (!steamCloudSyncList || !steamCloudSelectedCount || !steamCloudSyncRunBtn) return;
        const boxes = [...steamCloudSyncList.querySelectorAll('input[type="checkbox"]:not(:disabled)')];
        const checked = boxes.filter((b) => b.checked);
        steamCloudSelectedCount.textContent = `${checked.length} of ${boxes.length} selected`;
        steamCloudSyncRunBtn.disabled = steamCloudSyncRunning || checked.length === 0;
        steamCloudSyncRunBtn.textContent = checked.length > 0
          ? `Sync Selected Saves (${checked.length})`
          : "Sync Selected Saves";
      }

      async function openSteamCloudSyncDialog(options = {}) {
        if (!steamCloudSyncDialog || !steamCloudSyncList) return;
        if (options.askPermission) {
          const allowed = await safeConfirm({
            title: "Sync Steam Cloud Saves?",
            message: "Steam Cloud is connected. Would you like to choose which games to pull from Steam Cloud and back up to Google Drive?",
          });
          if (!allowed) return;
        }
        const excludeName = String(options.excludeConfigName || "").trim().toLowerCase();
        steamCloudSyncList.innerHTML = "";
        if (steamCloudSyncStatus) {
          steamCloudSyncStatus.textContent = "Loading games with Steam Cloud saves…";
        }
        if (steamCloudSyncRunBtn) steamCloudSyncRunBtn.disabled = true;
        setElementModalInert(steamCloudSyncDialog, false);
        if (!steamCloudSyncDialog.open && typeof steamCloudSyncDialog.showModal === "function") {
          steamCloudSyncDialog.showModal();
        }
        const listRes = await window.api?.listSteamCloudGames?.().catch(() => null);
        if (listRes?.needsAuth && window.api?.connectSteamCloud) {
          if (steamCloudSyncDialog.open) steamCloudSyncDialog.close();
          const authRes = await window.api.connectSteamCloud();
          if (authRes?.connected) {
            void refreshSaveBackupSettingsPanel();
            return openSteamCloudSyncDialog({ askPermission: false, excludeConfigName: excludeName });
          }
          return;
        }
        const games = Array.isArray(listRes?.games) ? listRes.games : [];
        steamCloudSyncList.innerHTML = "";
        if (!listRes?.ok || games.length === 0) {
          if (steamCloudSyncStatus) {
            steamCloudSyncStatus.textContent = listRes?.error || "No games with Steam Cloud save files were found on your Steam account.";
          }
          updateSteamCloudSelectionCount();
          return;
        }
        for (const item of games) {
          const row = document.createElement("label");
          row.className = "ds-steam-cloud-row";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          const cfgName = String(item.configName || "");
          const playableInLib = Boolean(item.inLibrary && cfgName);
          if (!playableInLib) {
            row.classList.add("is-disabled");
            cb.disabled = true;
            cb.checked = false;
          } else {
            cb.checked = !excludeName || cfgName.toLowerCase() !== excludeName;
            cb.dataset.configName = cfgName;
          }
          cb.addEventListener("change", updateSteamCloudSelectionCount);
          const meta = document.createElement("div");
          meta.className = "ds-steam-cloud-row-meta";
          const title = document.createElement("span");
          title.className = "ds-steam-cloud-row-title";
          title.textContent = item.displayName || `App ${item.appid}`;
          const sub = document.createElement("span");
          sub.className = "ds-steam-cloud-row-sub";
          const fileCount = Number(item.fileCount || 0);
          const sizeTxt = item.totalSize ? ` · ${item.totalSize}` : "";
          const libNote = playableInLib ? "" : " · Not in Novium library";
          sub.textContent = `${fileCount} file${fileCount === 1 ? "" : "s"}${sizeTxt}${libNote}`;
          meta.append(title, sub);
          row.append(cb, meta);
          steamCloudSyncList.append(row);
        }
        if (steamCloudSyncStatus) {
          steamCloudSyncStatus.textContent = "Select or unselect games below, then click Sync Selected Saves.";
        }
        updateSteamCloudSelectionCount();
      }
      window.openSteamCloudSyncDialog = openSteamCloudSyncDialog;

      steamCloudSelectAllBtn?.addEventListener("click", () => {
        if (!steamCloudSyncList) return;
        steamCloudSyncList.querySelectorAll('input[type="checkbox"]:not(:disabled)').forEach((cb) => {
          cb.checked = true;
        });
        updateSteamCloudSelectionCount();
      });
      steamCloudUnselectAllBtn?.addEventListener("click", () => {
        if (!steamCloudSyncList) return;
        steamCloudSyncList.querySelectorAll('input[type="checkbox"]:not(:disabled)').forEach((cb) => {
          cb.checked = false;
        });
        updateSteamCloudSelectionCount();
      });
      const closeSteamCloudDialog = () => {
        if (steamCloudSyncRunning) return;
        if (steamCloudSyncDialog?.open) steamCloudSyncDialog.close();
      };
      steamCloudSyncCloseBtn?.addEventListener("click", closeSteamCloudDialog);
      steamCloudSyncCancelBtn?.addEventListener("click", closeSteamCloudDialog);

      if (window.api?.on) {
        window.api.on("steam-cloud:sync-progress", (ev) => {
          if (!steamCloudSyncStatus || !ev) return;
          if (ev.status === "syncing") {
            steamCloudSyncStatus.textContent = `Syncing (${ev.current}/${ev.total}): ${ev.configName}…`;
          }
        });
      }

      steamCloudSyncRunBtn?.addEventListener("click", async () => {
        if (steamCloudSyncRunning || !steamCloudSyncList) return;
        const selected = [...steamCloudSyncList.querySelectorAll('input[type="checkbox"]:checked')]
          .map((cb) => cb.dataset.configName)
          .filter(Boolean);
        if (selected.length === 0) return;
        steamCloudSyncRunning = true;
        updateSteamCloudSelectionCount();
        if (steamCloudSyncStatus) {
          steamCloudSyncStatus.textContent = `Syncing 0/${selected.length} selected games…`;
        }
        try {
          const res = await window.api?.pullSelectedSteamCloudSaves?.({ configNames: selected });
          if (res?.ok) {
            const msg = `Synced ${res.syncedCount || 0} game(s) (${res.filesDownloaded || 0} file(s)) from Steam Cloud.`;
            if (steamCloudSyncStatus) steamCloudSyncStatus.textContent = msg;
            setSettingsDataStatus("settingsSaveBackupStatus", msg);
            window.showNotification?.(msg, "#4CAF50");
            void refreshSaveBackupSettingsPanel();
            steamCloudSyncRunning = false;
            if (steamCloudSyncDialog?.open) steamCloudSyncDialog.close();
          } else {
            const errMsg = res?.error || "Steam Cloud sync finished with errors.";
            if (steamCloudSyncStatus) steamCloudSyncStatus.textContent = errMsg;
            setSettingsDataStatus("settingsSaveBackupStatus", errMsg, true);
          }
        } finally {
          steamCloudSyncRunning = false;
          updateSteamCloudSelectionCount();
        }
      });

      settingsSteamCloudSyncBtn?.addEventListener("click", () => {
        void openSteamCloudSyncDialog({ askPermission: false });
      });
      settingsSaveBackupMaxSlots?.addEventListener("change", async (e) => {
        const n = Math.min(200, Math.max(5, Math.round(Number(e.target.value) || 50)));
        e.target.value = String(n);
        await window.api?.savePreferences?.({ saveBackupMaxSlots: n });
      });

      settingsSaveBackupAllBtn?.addEventListener("click", async () => {
        if (saveBackupActionBusy) return;
        setSaveBackupButtonsBusy(true, true, true, settingsSaveBackupAllBtn);
        setSettingsDataStatus("settingsSaveBackupStatus", tUi("settings.saveBackup.runningAll", "Backing up all game saves…"));
        try {
          const res = await window.api?.runSaveBackup?.({ all: true });
          if (res?.ok) {
            const total = res.summary?.totalGames ?? 0;
            const changed = (res.summary?.newGames ?? 0) + (res.summary?.differentGames ?? 0);
            const cloudNote = res.cloudSynced ? " and synced to cloud" : "";
            setSettingsDataStatus("settingsSaveBackupStatus", `Save backup complete (${total} games checked, ${changed} updated${cloudNote}).`);
          } else {
            setSettingsDataStatus("settingsSaveBackupStatus", res?.error || "Save backup failed.", true);
          }
        } catch (err) {
          setSettingsDataStatus("settingsSaveBackupStatus", err?.message || "Save backup failed.", true);
        } finally {
          setSaveBackupButtonsBusy(false);
          void refreshSaveBackupSettingsPanel();
        }
      });

      settingsSaveCloudUploadBtn?.addEventListener("click", async () => {
        if (saveBackupActionBusy) return;
        setSaveBackupButtonsBusy(true, true, true, settingsSaveCloudUploadBtn);
        setSettingsDataStatus("settingsSaveBackupStatus", tUi("settings.saveBackup.uploading", "Uploading local save backups to cloud…"));
        try {
          const res = await window.api?.syncSaveBackupsCloud?.({ direction: "upload" });
          setSettingsDataStatus(
            "settingsSaveBackupStatus",
            res?.ok ? "Cloud upload complete." : (res?.error || "Cloud upload failed."),
            !res?.ok,
          );
        } catch (err) {
          setSettingsDataStatus("settingsSaveBackupStatus", err?.message || "Cloud upload failed.", true);
        } finally {
          setSaveBackupButtonsBusy(false);
          void refreshSaveBackupSettingsPanel();
        }
      });

      settingsSaveCloudDownloadBtn?.addEventListener("click", async () => {
        if (saveBackupActionBusy) return;
        const confirmed = await showAppConfirm({
          title: tUi("settings.saveBackup.downloadConfirmTitle", "Download cloud backups?"),
          message: tUi("settings.saveBackup.downloadConfirmMessage", "This downloads backups from your cloud remote and overwrites matching local Ludusavi backup files."),
          okText: tUi("settings.saveBackup.cloudDownload", "Download from Cloud"),
          cancelText: tUi("appConfirmCancelBtn", "Cancel"),
        });
        if (!confirmed) return;
        setSaveBackupButtonsBusy(true, true, true, settingsSaveCloudDownloadBtn);
        setSettingsDataStatus("settingsSaveBackupStatus", tUi("settings.saveBackup.downloading", "Downloading save backups from cloud…"));
        try {
          const res = await window.api?.syncSaveBackupsCloud?.({ direction: "download" });
          setSettingsDataStatus(
            "settingsSaveBackupStatus",
            res?.ok ? "Cloud download complete." : (res?.error || "Cloud download failed."),
            !res?.ok,
          );
        } catch (err) {
          setSettingsDataStatus("settingsSaveBackupStatus", err?.message || "Cloud download failed.", true);
        } finally {
          setSaveBackupButtonsBusy(false);
          void refreshSaveBackupSettingsPanel();
        }
      });

      settingsSaveBackupOpenFolderBtn?.addEventListener("click", async () => {
        const res = await window.api?.openSaveBackupFolder?.();
        if (!res?.ok) {
          setSettingsDataStatus("settingsSaveBackupStatus", res?.error || "Could not open backup folder.", true);
        }
      });

      window.backupGameSavesForConfig = async (configName) => {
        const name = String(configName || "").trim();
        if (!name || !window.api?.runSaveBackup) return { ok: false };
        showNotification(tUi("saveBackup.backingUp", `Backing up saves for ${name}…`), "#2196F3");
        try {
          const res = await window.api.runSaveBackup({ configName: name });
          if (res?.ok) {
            const title = res.entry?.ludusaviTitle || name;
            if (res.entry?.cloudError) {
              showNotification(`Local saves backed up for ${title}, but Google Drive sync failed: ${res.entry.cloudError}`, "#ff9800");
            } else if (res.entry?.unchanged) {
              const cloud = res.entry?.cloudSynced ? " and synced to Google Drive" : "";
              showNotification(`Local saves for ${title} are already backed up (unchanged${cloud}).`, "#78909c");
            } else {
              const cloud = res.entry?.cloudSynced ? " (synced to cloud)" : "";
              showNotification(`Saves backed up for ${title}${cloud}.`, "#4CAF50");
            }
          } else {
            showNotification(res?.error || res?.entry?.error || "Save backup failed.", "#ff9800");
          }
          return res;
        } catch (err) {
          showNotification(err?.message || "Save backup failed.", "#f44336");
          return { ok: false };
        }
      };

      window.restoreGameSavesForConfig = async (configName) => {
        const name = String(configName || "").trim();
        if (!name || !window.api?.restoreSaveBackup) return { ok: false };
        const confirmed = await showAppConfirm({
          title: tUi("saveBackup.restoreConfirmTitle", "Restore game saves?"),
          message: tUiFmt("saveBackup.restoreConfirmMessage", { name }, `Restore the latest Ludusavi save backup for ${name}?`),
          detail: tUi("saveBackup.restoreConfirmDetail", "Existing save files on disk for this game will be overwritten by the backup."),
          okText: tUi("saveBackup.menuRestore", "Restore Saves"),
          cancelText: tUi("appConfirmCancelBtn", "Cancel"),
        });
        if (!confirmed) return { ok: false, canceled: true };
        showNotification(tUi("saveBackup.restoring", `Restoring saves for ${name}…`), "#2196F3");
        try {
          const res = await window.api.restoreSaveBackup({ configName: name });
          if (res?.ok) {
            showNotification(`Saves restored for ${res.ludusaviTitle || name}.`, "#4CAF50");
          } else {
            showNotification(res?.error || "No matching save backup found.", "#ff9800");
          }
          return res;
        } catch (err) {
          showNotification(err?.message || "Save restore failed.", "#f44336");
          return { ok: false };
        }
      };

      window.api?.onSaveBackupUpdated?.((payload) => {
        void refreshSaveBackupSettingsPanel();
        if (payload?.source === "auto-exit" && payload?.entry?.ok) {
          const title = payload.entry.ludusaviTitle || payload.entry.configName || "Game";
          const cloud = payload.entry.cloudSynced ? " & synced to cloud" : "";
          showNotification(`Auto-backed up saves for ${title}${cloud}.`, "#4CAF50");
        }
      });

      const settingsMobileSyncSummary = document.getElementById("settingsMobileSyncSummary");
      const settingsMobileSyncNowBtn = document.getElementById("settingsMobileSyncNowBtn");
      const settingsMobileSyncConnectBtn = document.getElementById("settingsMobileSyncConnectBtn");
      const settingsMobileSyncDisconnectBtn = document.getElementById("settingsMobileSyncDisconnectBtn");
      let mobileSyncBusy = false;
      let mobileSyncConnectedState = false;

      function formatMobileSyncTime(iso) {
        if (!iso) return "";
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return "";
        try {
          return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        } catch {
          return date.toLocaleString();
        }
      }

      function applyMobileSyncStatus(st) {
        mobileSyncConnectedState = st?.connected === true;
        const needsReconnect = st?.needsReconnect === true;
        if (settingsMobileSyncSummary) {
          if (mobileSyncConnectedState) {
            const email = st.email || "Google account";
            const parts = [
              tUiFmt("settings.mobileSync.connectedAs", { email }, `Connected as ${email}.`),
            ];
            if (needsReconnect) {
              parts.push(
                tUi(
                  "settings.mobileSync.needsReconnect",
                  "Reconnect Google Drive once to upgrade sign-in.",
                ),
              );
            } else if (!st.lastSyncAt) {
              parts.push(tUi("settings.mobileSync.neverSynced", "No sync has been sent yet."));
            } else if (st.lastSyncOk === false) {
              parts.push(
                tUiFmt(
                  "settings.mobileSync.lastSyncFailed",
                  {
                    time: formatMobileSyncTime(st.lastSyncAt),
                    message: st.lastSyncMessage || "unknown error",
                  },
                  `Last sync failed ${formatMobileSyncTime(st.lastSyncAt)}: ${st.lastSyncMessage || "unknown error"}`,
                ),
              );
            } else {
              const count = Number(st.gamesCount || 0);
              const time = formatMobileSyncTime(st.lastSyncAt);
              parts.push(
                tUiFmt(
                  "settings.mobileSync.lastSyncOk",
                  { time, message: `${count} game${count === 1 ? "" : "s"}` },
                  `Last sync ${time}: ${count} games`,
                ),
              );
            }
            settingsMobileSyncSummary.textContent = parts.join(" ");
          } else {
            settingsMobileSyncSummary.textContent = tUi(
              "settings.mobileSync.notConnected",
              "Not connected. Sign in with Google once to sync your library to your phone.",
            );
          }
        }
        if (settingsMobileSyncNowBtn) {
          settingsMobileSyncNowBtn.hidden = !mobileSyncConnectedState || needsReconnect;
          settingsMobileSyncNowBtn.disabled = mobileSyncBusy;
        }
        if (settingsMobileSyncConnectBtn) {
          settingsMobileSyncConnectBtn.textContent = mobileSyncConnectedState
            ? tUi("settings.mobileSync.reconnect", "Reconnect Google Drive")
            : tUi("settings.mobileSync.connect", "Connect Google Drive");
          settingsMobileSyncConnectBtn.disabled = mobileSyncBusy;
        }
        if (settingsMobileSyncDisconnectBtn) {
          settingsMobileSyncDisconnectBtn.hidden = !mobileSyncConnectedState;
          settingsMobileSyncDisconnectBtn.disabled = mobileSyncBusy;
        }
      }

      async function refreshMobileSyncSettingsPanel() {
        if (!window.api?.getMobileSyncStatus) return;
        try {
          const st = await window.api.getMobileSyncStatus();
          applyMobileSyncStatus(st || {});
        } catch (err) {
          if (settingsMobileSyncSummary) {
            settingsMobileSyncSummary.textContent =
              err?.message || "Failed to read Google Drive sync status.";
          }
        }
      }

      function setMobileSyncBusy(busy, activeBtn = null) {
        mobileSyncBusy = busy;
        for (const btn of [
          settingsMobileSyncNowBtn,
          settingsMobileSyncConnectBtn,
          settingsMobileSyncDisconnectBtn,
        ]) {
          if (!btn) continue;
          btn.disabled = busy;
          if (busy && btn === activeBtn) {
            btn.setAttribute("aria-busy", "true");
          } else {
            btn.removeAttribute("aria-busy");
          }
        }
      }

      settingsMobileSyncNowBtn?.addEventListener("click", async () => {
        if (mobileSyncBusy) return;
        setMobileSyncBusy(true, settingsMobileSyncNowBtn);
        try {
          setSettingsDataStatus(
            "settingsMobileSyncStatus",
            tUi("settings.mobileSync.syncing", "Syncing your library to Google Drive…"),
          );
          const res = await window.api?.syncMobileNow?.();
          if (res?.success) {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              res.message || "Synced library to Google Drive.",
            );
            if (res.status) applyMobileSyncStatus(res.status);
          } else {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              res?.error || "Google Drive sync failed.",
              true,
            );
          }
          await refreshMobileSyncSettingsPanel();
        } catch (err) {
          setSettingsDataStatus(
            "settingsMobileSyncStatus",
            err?.message || "Google Drive sync failed.",
            true,
          );
        } finally {
          setMobileSyncBusy(false);
        }
      });

      settingsMobileSyncConnectBtn?.addEventListener("click", async () => {
        if (mobileSyncBusy) return;
        setMobileSyncBusy(true, settingsMobileSyncConnectBtn);
        try {
          setSettingsDataStatus(
            "settingsMobileSyncStatus",
            tUi("settings.mobileSync.openingBrowser", "Opening Google sign-in in your browser…"),
          );
          const res = await window.api?.connectMobileSync?.({});
          if (res?.success) {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              res.message || "Connected to Google Drive.",
              Boolean(res.warning),
            );
            if (res.status) applyMobileSyncStatus(res.status);
          } else if (res?.canceled) {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              tUi("settings.mobileSync.canceled", "Google sign-in was canceled."),
            );
          } else {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              res?.error || "Google Drive connection failed.",
              true,
            );
          }
          await refreshMobileSyncSettingsPanel();
        } catch (err) {
          setSettingsDataStatus(
            "settingsMobileSyncStatus",
            err?.message || "Google Drive connection failed.",
            true,
          );
        } finally {
          setMobileSyncBusy(false);
        }
      });

      settingsMobileSyncDisconnectBtn?.addEventListener("click", async () => {
        if (mobileSyncBusy) return;
        setMobileSyncBusy(true, settingsMobileSyncDisconnectBtn);
        try {
          const res = await window.api?.disconnectMobileSync?.();
          if (res?.success) {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              tUi(
                "settings.mobileSync.disconnected",
                "Disconnected Google Drive. Your phone will keep the games it already has.",
              ),
            );
          } else {
            setSettingsDataStatus(
              "settingsMobileSyncStatus",
              res?.error || "Could not disconnect Google Drive.",
              true,
            );
          }
          await refreshMobileSyncSettingsPanel();
        } catch (err) {
          setSettingsDataStatus(
            "settingsMobileSyncStatus",
            err?.message || "Could not disconnect Google Drive.",
            true,
          );
        } finally {
          setMobileSyncBusy(false);
        }
      });

      let profileRestoreOnboardingPromise = null;
      let profileRestoreOnboardingResolved = false;
      let profileRestoreOnboardingResolve = null;
      let profileRestoreOnboardingHandlersBound = false;
      let profileRestoreOnboardingLastFocus = null;
      let profileRestoreOnboardingContinueAction = null;

      function setProfileRestoreOnboardingVisible(visible, options = {}) {
        const modal = document.getElementById("profileRestoreOnboardingModal");
        const bootModal = document.getElementById("bootOnboardingModal");
        if (!modal) return false;
        if (visible) {
          if (modal.classList.contains("hidden")) {
            profileRestoreOnboardingLastFocus = document.activeElement;
          }
          if (bootModal && !bootModal.classList.contains("hidden")) {
            bootModal.inert = true;
            bootModal.setAttribute("aria-hidden", "true");
          }
          modal.inert = false;
          modal.classList.remove("hidden");
          modal.setAttribute("aria-hidden", "false");
          document.body.classList.add("modal-open");
          return true;
        }
        modal.classList.add("hidden");
        modal.setAttribute("aria-hidden", "true");
        modal.inert = true;
        if (bootModal && !bootModal.classList.contains("hidden")) {
          bootModal.inert = false;
          bootModal.setAttribute("aria-hidden", "false");
        }
        if (
          !document.querySelector(
            "#bootOnboardingModal:not(.hidden), #appConfirmModal:not(.hidden)",
          )
        ) {
          document.body.classList.remove("modal-open");
        }
        const focusTarget = profileRestoreOnboardingLastFocus;
        profileRestoreOnboardingLastFocus = null;
        if (
          options.restoreFocus !== false &&
          focusTarget &&
          focusTarget !== document.body &&
          typeof focusTarget.focus === "function"
        ) {
          setTimeout(() => {
            try {
              focusTarget.focus({ preventScroll: true });
            } catch {}
          }, 0);
        }
        return true;
      }

      function bindProfileRestoreOnboardingHandlers() {
        if (profileRestoreOnboardingHandlersBound) return true;
        const modal = document.getElementById("profileRestoreOnboardingModal");
        const importBtn = document.getElementById(
          "profileRestoreOnboardingImportBtn",
        );
        const newBtn = document.getElementById(
          "profileRestoreOnboardingNewBtn",
        );
        const status = document.getElementById(
          "profileRestoreOnboardingStatus",
        );
        if (!modal || !importBtn || !newBtn) return false;

        newBtn.addEventListener("click", () => {
          const continueAction = profileRestoreOnboardingContinueAction;
          profileRestoreOnboardingContinueAction = null;
          setProfileRestoreOnboardingVisible(false);
          if (!profileRestoreOnboardingResolved) {
            profileRestoreOnboardingResolved = true;
            const resolve = profileRestoreOnboardingResolve;
            profileRestoreOnboardingResolve = null;
            resolve?.(true);
          }
          try {
            continueAction?.();
          } catch {}
        });
        importBtn.addEventListener("click", async () => {
          importBtn.disabled = true;
          newBtn.disabled = true;
          try {
            const restoring = await chooseAndRestoreProfileBackup(status, {
              showImportLoading: true,
            });
            if (!restoring) {
              importBtn.disabled = false;
              newBtn.disabled = false;
            }
          } catch (error) {
            if (status) status.textContent = error?.message || String(error);
            importBtn.disabled = false;
            newBtn.disabled = false;
          }
        });
        profileRestoreOnboardingHandlersBound = true;
        return true;
      }

      function reopenProfileRestoreOnboarding(continueAction = null) {
        const importBtn = document.getElementById(
          "profileRestoreOnboardingImportBtn",
        );
        const newBtn = document.getElementById(
          "profileRestoreOnboardingNewBtn",
        );
        const status = document.getElementById(
          "profileRestoreOnboardingStatus",
        );
        if (!bindProfileRestoreOnboardingHandlers()) return false;
        profileRestoreOnboardingContinueAction =
          typeof continueAction === "function" ? continueAction : null;
        if (status) status.textContent = "";
        if (importBtn) importBtn.disabled = false;
        if (newBtn) newBtn.disabled = false;
        setProfileRestoreOnboardingVisible(true);
        setTimeout(() => importBtn?.focus(), 0);
        return true;
      }

      function promptProfileRestoreOnboarding() {
        if (profileRestoreOnboardingResolved) return Promise.resolve(true);
        if (profileRestoreOnboardingPromise)
          return profileRestoreOnboardingPromise;
        const modal = document.getElementById("profileRestoreOnboardingModal");
        if (!modal || !bindProfileRestoreOnboardingHandlers()) {
          profileRestoreOnboardingResolved = true;
          return Promise.resolve(true);
        }
        profileRestoreOnboardingPromise = new Promise((resolve) => {
          profileRestoreOnboardingResolve = resolve;
        });
        reopenProfileRestoreOnboarding();
        return profileRestoreOnboardingPromise;
      }
