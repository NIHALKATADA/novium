
      const ACHIEVEMENT_TABLE_STATUS_SEQUENCE = ["all", "locked", "unlocked"];
      const ACHIEVEMENT_TABLE_SORT_SEQUENCE = ["off", "asc", "desc"];
      const ACHIEVEMENT_TABLE_STORE = {
        status: "achTable:status",
        nameSort: "achTable:nameSort",
        timeSort: "achTable:timeSort",
        raritySort: "achTable:raritySort",
      };
      const achievementTableViewState = {
        status: "all",
        nameSort: "off",
        timeSort: "off",
        raritySort: "off",
      };

      function readAchievementTableStore(key) {
        try {
          return localStorage.getItem(key);
        } catch {
          return null;
        }
      }

      function writeAchievementTableStore(key, value) {
        try {
          localStorage.setItem(key, value);
        } catch {}
      }

      function normalizeAchievementTableStatus(status) {
        return ACHIEVEMENT_TABLE_STATUS_SEQUENCE.includes(status)
          ? status
          : "all";
      }

      function normalizeAchievementTableSort(sortState) {
        return ACHIEVEMENT_TABLE_SORT_SEQUENCE.includes(sortState)
          ? sortState
          : "off";
      }

      function hydrateAchievementTableViewStateFromStorage() {
        achievementTableViewState.status = normalizeAchievementTableStatus(
          readAchievementTableStore(ACHIEVEMENT_TABLE_STORE.status),
        );
        achievementTableViewState.nameSort = normalizeAchievementTableSort(
          readAchievementTableStore(ACHIEVEMENT_TABLE_STORE.nameSort),
        );
        achievementTableViewState.timeSort = normalizeAchievementTableSort(
          readAchievementTableStore(ACHIEVEMENT_TABLE_STORE.timeSort),
        );
        achievementTableViewState.raritySort = normalizeAchievementTableSort(
          readAchievementTableStore(ACHIEVEMENT_TABLE_STORE.raritySort),
        );
      }

      let achievementTableViewStateVersion = 0;

      function persistAchievementTableViewStateToStorage({ sync = true } = {}) {
        achievementTableViewStateVersion += 1;
        writeAchievementTableStore(
          ACHIEVEMENT_TABLE_STORE.status,
          achievementTableViewState.status,
        );
        writeAchievementTableStore(
          ACHIEVEMENT_TABLE_STORE.nameSort,
          achievementTableViewState.nameSort,
        );
        writeAchievementTableStore(
          ACHIEVEMENT_TABLE_STORE.timeSort,
          achievementTableViewState.timeSort,
        );
        writeAchievementTableStore(
          ACHIEVEMENT_TABLE_STORE.raritySort,
          achievementTableViewState.raritySort,
        );
        if (!sync) return;
        try {
          window.api?.syncAchievementTableViewState?.({
            status: achievementTableViewState.status,
            nameSort: achievementTableViewState.nameSort,
            timeSort: achievementTableViewState.timeSort,
            raritySort: achievementTableViewState.raritySort,
          });
        } catch {}
      }

      function receiveAchievementTableViewState(payload) {
        if (!payload || typeof payload !== "object") return;
        achievementTableViewState.status = normalizeAchievementTableStatus(payload.status);
        for (const key of ["nameSort", "timeSort", "raritySort"]) {
          achievementTableViewState[key] = normalizeAchievementTableSort(payload[key]);
        }
        window.__achTableViewStateHydrated = true;
        persistAchievementTableViewStateToStorage({ sync: false });
        updateAchievementsToolbarUi();
        applyAchievementsSearchFilter();
      }

      window.api?.on?.("ach-table:view-state", receiveAchievementTableViewState);

      function getAchievementDefaultRowIndex(row) {
        const n = Number(row?.dataset?.defaultIndex);
        return Number.isFinite(n) ? n : 0;
      }

      function getAchievementRowNumericValue(row, key) {
        const raw = row?.dataset?.[key];
        if (raw === undefined || raw === null || raw === "") return null;
        const n = Number(raw);
        return Number.isFinite(n) ? n : null;
      }

      function compareNullableAchievementValues(a, b, direction = "asc") {
        if (a === null && b === null) return 0;
        if (a === null) return 1;
        if (b === null) return -1;
        return direction === "desc" ? b - a : a - b;
      }

      function compareAchievementRowsByCurrentSort(rowA, rowB) {
        const pinOrder = Number(rowB?.dataset?.pinned === "1") - Number(rowA?.dataset?.pinned === "1");
        if (pinOrder) return pinOrder;
        const fallback =
          getAchievementDefaultRowIndex(rowA) -
          getAchievementDefaultRowIndex(rowB);

        if (achievementTableViewState.nameSort !== "off") {
          const aName = String(rowA?.dataset?.sortName || "");
          const bName = String(rowB?.dataset?.sortName || "");
          const cmp = aName.localeCompare(bName, undefined, {
            sensitivity: "base",
          });
          if (cmp !== 0) {
            return achievementTableViewState.nameSort === "desc" ? -cmp : cmp;
          }
          return fallback;
        }

        if (achievementTableViewState.timeSort !== "off") {
          const aValue = getAchievementRowNumericValue(rowA, "sortEarnedTime");
          const bValue = getAchievementRowNumericValue(rowB, "sortEarnedTime");
          const cmp = compareNullableAchievementValues(
            aValue,
            bValue,
            achievementTableViewState.timeSort,
          );
          if (cmp !== 0) return cmp;
          return fallback;
        }

        if (achievementTableViewState.raritySort !== "off") {
          const aPlatinum = rowA?.dataset?.platinum === "1";
          const bPlatinum = rowB?.dataset?.platinum === "1";
          if (aPlatinum || bPlatinum) {
            return AchievementOrder.comparePlatinumRarity(aPlatinum, bPlatinum, achievementTableViewState.raritySort) || fallback;
          }
          const aValue = getAchievementRowNumericValue(rowA, "sortRarity");
          const bValue = getAchievementRowNumericValue(rowB, "sortRarity");
          const cmp = compareNullableAchievementValues(
            aValue,
            bValue,
            achievementTableViewState.raritySort,
          );
          if (cmp !== 0) return cmp;
          return fallback;
        }

        return fallback;
      }

      function setAchievementsSort(sortKey, state) {
        if (!["nameSort", "timeSort", "raritySort"].includes(sortKey)) return;
        const next = normalizeAchievementTableSort(state);
        achievementTableViewState.nameSort = "off";
        achievementTableViewState.timeSort = "off";
        achievementTableViewState.raritySort = "off";
        achievementTableViewState[sortKey] = next;
        persistAchievementTableViewStateToStorage();
        updateAchievementsToolbarUi();
        applyAchievementsSearchFilter();
      }

      function updateAchievementsToolbarUi() {
        const platinumButton = document.getElementById("achievementsFindPlatinumBtn");
        const platinumLabel = document.getElementById("achievementsFindPlatinumBtnLabel");
        if (platinumButton) {
          const supported = platinumButton.dataset.supported === "1" &&
            platinumButton.dataset.configName === document.getElementById("configList")?.value;
          platinumButton.classList.toggle("hidden", !supported);
          platinumButton.disabled = !supported || platinumButton.dataset.loading === "1";
        }
        if (platinumLabel) platinumLabel.textContent = tUi(platinumButton?.dataset.loading === "1" ? "platinum.searching" : "platinum.find", "Find Platinum");
        for (const [id, value, defaultValue] of [
          ["achFilterStatusBtn", achievementTableViewState.status, "all"],
          ["achSortNameBtn", achievementTableViewState.nameSort, "off"],
          ["achSortTimeBtn", achievementTableViewState.timeSort, "off"],
          ["achSortRarityBtn", achievementTableViewState.raritySort, "off"],
        ]) {
          const select = document.getElementById(id);
          if (!select) continue;
          select.value = value;
          select
            .closest(".ach-toolbar-select")
            ?.classList.toggle("active", value !== defaultValue);
        }
      }

      let mainHeroHeaderRequestSeq = 0;

      function mainLocalImageUrl(filePath) {
        const raw = String(filePath || "").trim();
        if (!raw) return "";
        if (typeof window.api?.toMediaUrl === "function") {
          return window.api.toMediaUrl(raw);
        }
        return "";
      }

      window.closeCustomHeaderEditor = function (restoreFocus = false) {
        const frame = document.getElementById("heroHeaderFrame");
        frame?.classList.remove("is-editing");
        if (restoreFocus) document.getElementById("heroHeaderEditBtn")?.focus();
      };

      window.showCustomHeaderEditor = async function () {
        const configName = String(
          document.getElementById("configList")?.value || "",
        ).trim();
        if (!configName) return;
        const frame = document.getElementById("heroHeaderFrame");
        frame?.classList.add("is-editing");
        document.getElementById("customHeaderChooseBtn")?.focus();
        const field = document.getElementById("customHeaderPath");
        if (!field) return;
        field.value = "";
        try {
          const config = await window.api.getConfigByName(configName);
          if (
            frame?.classList.contains("is-editing") &&
            document.getElementById("configList")?.value === configName
          ) {
            field.value = String(
              config?.custom_header_source_path ||
                config?.custom_header_path ||
                "",
            ).trim();
          }
        } catch {}
      };

      async function saveSelectedCustomHeader(headerPath) {
        const configName = String(
          document.getElementById("configList")?.value || "",
        ).trim();
        if (!configName) return;
        const result = await window.api.setCustomHeaderPath(
          configName,
          headerPath,
        );
        if (!result?.success) {
          showNotification?.(
            result?.error || "Failed to save custom header image.",
            "#f44336",
          );
          return;
        }
        window.__clearDashboardCachesFor?.(configName);
        window.__dashboardNeedsRebuild = true;
        const stillSelected = () =>
          String(document.getElementById("configList")?.value || "").trim() ===
          configName;
        if (!stillSelected()) return;
        const field = document.getElementById("customHeaderPath");
        if (field) field.value = String(result?.sourceHeaderPath || "").trim();
        window.closeCustomHeaderEditor();
        const config = await window.api.getConfigByName(configName);
        if (stillSelected() && config && !config.__failed) {
          void updateMainHeroHeader(
            config,
            configMetaIndex.get(configName) || null,
            configName,
            () => !stillSelected(),
          );
        }
      }

      window.chooseCustomHeaderImage = async function () {
        const configName = String(
          document.getElementById("configList")?.value || "",
        ).trim();
        if (!configName) return;
        const picked =
          (await window.api.selectImageFile?.()) ||
          (await window.api.selectFile?.());
        if (
          !picked ||
          document.getElementById("configList")?.value !== configName
        )
          return;
        await saveSelectedCustomHeader(picked);
      };

      window.clearCustomHeaderImage = async function () {
        await saveSelectedCustomHeader("");
      };

      window.redownloadSelectedGameHeader = async function () {
        const button = document.getElementById("heroHeaderRedownloadBtn");
        if (button?.disabled) return;
        const configName = String(
          document.getElementById("configList")?.value || "",
        ).trim();
        if (configName) {
          await window.redownloadGameLandscapeCoverForConfig?.(configName);
        }
      };

      async function updateMainHeroHeader(
        config,
        cachedMeta,
        configName,
        isStaleSelection,
      ) {
        const heroImg = document.getElementById("heroHeaderImage");
        if (!heroImg) return;
        window.closeCustomHeaderEditor?.();
        const redownloadBtn = document.getElementById(
          "heroHeaderRedownloadBtn",
        );
        if (redownloadBtn) redownloadBtn.disabled = true;
        const requestSeq = ++mainHeroHeaderRequestSeq;
        const stillSelected = () =>
          requestSeq === mainHeroHeaderRequestSeq && !isStaleSelection();
        const fallback = new URL(
          "./assets/novium-wallpaper.png",
          window.location.href,
        ).toString();
        heroImg.onerror = null;
        heroImg.classList.add("ms-hero-placeholder");
        heroImg.src = fallback;

        const appid = String(config?.appid || cachedMeta?.appid || "").trim();
        if (!appid) return;
        const platform = config?.platform || cachedMeta?.platform || null;
        let headerPath = "";
        let headerMtime = 0;
        try {
          const headerMeta = await window.api.checkLocalGameHeaderMeta?.(
            appid,
            platform,
            configName,
          );
          headerPath = String(headerMeta?.path || "").trim();
          headerMtime = Number(headerMeta?.mtimeMs) || 0;
          if (stillSelected() && redownloadBtn) {
            redownloadBtn.disabled = headerMeta?.custom === true;
            const label = headerMeta?.custom
              ? tUi(
                  "title.redownload-cover-btn.customBlocked",
                  "Custom local image is active. Clear it to redownload the default cover.",
                )
              : tUi(
                  "dashboardMenuRedownloadLandscapeCover",
                  "Redownload Landscape Cover",
                );
            redownloadBtn.title = label;
            redownloadBtn.setAttribute("aria-label", label);
          }
          if (!headerPath && stillSelected()) {
            headerPath = String(
              (await window.api.ensureGameHeader?.(
                appid,
                platform,
                configName,
                config?.displayName || config?.name || "",
              )) || "",
            ).trim();
            if (headerPath && stillSelected()) {
              const afterMeta = await window.api.checkLocalGameHeaderMeta?.(
                appid,
                platform,
              );
              headerMtime = Number(afterMeta?.mtimeMs) || 0;
            }
          }
        } catch {}
        if (!stillSelected() || !headerPath) return;
        heroImg.onerror = () => {
          if (stillSelected()) {
            heroImg.classList.add("ms-hero-placeholder");
            heroImg.src = fallback;
          }
          heroImg.onerror = null;
        };
        heroImg.classList.remove("ms-hero-placeholder");
        const heroSrc = mainLocalImageUrl(headerPath);
        heroImg.src = headerMtime
          ? `${heroSrc}${heroSrc.includes("?") ? "&" : "?"}_m=${headerMtime}`
          : heroSrc;
      }

      function setMainConfigSelectionVisual(selected) {
        window.dispatchEvent(new CustomEvent("main:config-visual", { detail: selected ? document.getElementById("configList")?.value || "" : "" }));
        if (!selected) {
          mainHeroHeaderRequestSeq += 1;
          window.closeCustomHeaderEditor?.();
        }
        document
          .getElementById("mainScroll")
          ?.classList.toggle("ms-has-selection", !!selected);
        const heroIdentity = document.getElementById("heroIdentity");
        if (heroIdentity)
          heroIdentity.style.display = selected ? "flex" : "none";
        const emptyState = document.getElementById("configEmptyState");
        if (emptyState) emptyState.style.display = selected ? "none" : "flex";
      }

      function setAchievementsHeaderVisible(visible) {
        const header = document.getElementById("achievementsHeader");
        if (!header) return;
        header.style.display = visible ? "flex" : "none";
        const card = document.getElementById("achievementsCard");
        if (card) card.style.display = visible ? "block" : "none";
        if (!visible) {
          const input = document.getElementById("achievementsSearchInput");
          if (input) input.value = "";
          const wrap = document.getElementById("achievementsSearch");
          if (wrap) wrap.classList.remove("open");
        }
      }

      function setAchievementsSearchOpen(open, selectAll = true) {
        const header = document.getElementById("achievementsHeader");
        const wrap = document.getElementById("achievementsSearch");
        const input = document.getElementById("achievementsSearchInput");
        if (!header || !wrap || !input) return;
        if (header.style.display === "none") return;
        wrap.classList.toggle("open", open);
        if (open) {
          input.focus({ preventScroll: true });
          if (selectAll) input.select();
        } else {
          input.value = "";
          applyAchievementsSearchFilter();
          input.blur();
        }
      }

      function applyAchievementsSearchFilter() {
        const tableBody = document.getElementById("achievementsTableBody");
        if (!tableBody) return;
        const input = document.getElementById("achievementsSearchInput");
        const query = String(input?.value || "")
          .trim()
          .toLowerCase();
        const rows = Array.from(tableBody.querySelectorAll("tr"));
        if (!rows.length) return;

        rows.sort(compareAchievementRowsByCurrentSort);
        const frag = document.createDocumentFragment();
        rows.forEach((row) => frag.appendChild(row));
        tableBody.appendChild(frag);

        rows.forEach((row) => {
          const hay = String(row?.dataset?.search || "");
          const searchMatches = !query || hay.includes(query);
          const isUnlocked = row?.dataset?.sortUnlocked === "1";
          const statusMatches =
            achievementTableViewState.status === "all" ||
            (achievementTableViewState.status === "locked" && !isUnlocked) ||
            (achievementTableViewState.status === "unlocked" && isUnlocked);
          const isNavigationTarget = row.classList.contains(
            "achievement-row-navigation-target",
          );
          row.style.display =
            isNavigationTarget || (searchMatches && statusMatches)
              ? ""
              : "none";
        });
      }

      function ensureAchievementsSearchAttached() {
        if (!window.__achTableViewStateHydrated) {
          hydrateAchievementTableViewStateFromStorage();
          window.__achTableViewStateHydrated = true;
          const version = achievementTableViewStateVersion;
          // A reloaded main renderer adopts the session's latest filters;
          // first startup publishes the existing persisted selection instead.
          Promise.resolve(window.api?.getAchievementTableViewState?.()).then((state) => {
            if (version !== achievementTableViewStateVersion) return;
            if (state) receiveAchievementTableViewState(state);
            else persistAchievementTableViewStateToStorage();
          }).catch(() => {
            if (version === achievementTableViewStateVersion) persistAchievementTableViewStateToStorage();
          });
        }
        if (window.__achSearchAttached) {
          updateAchievementsToolbarUi();
          return;
        }
        const wrap = document.getElementById("achievementsSearch");
        const input = document.getElementById("achievementsSearchInput");
        const toggle = document.getElementById("achievementsSearchToggle");
        const refreshRarityBtn = document.getElementById(
          "achievementsRefreshRarityBtn",
        );
        const statusFilterBtn = document.getElementById("achFilterStatusBtn");
        const sortNameBtn = document.getElementById("achSortNameBtn");
        const sortTimeBtn = document.getElementById("achSortTimeBtn");
        const sortRarityBtn = document.getElementById("achSortRarityBtn");
        if (!wrap || !input || !toggle) return;
        toggle.addEventListener("click", () => {
          const open = !wrap.classList.contains("open");
          setAchievementsSearchOpen(open, true);
        });
        if (refreshRarityBtn) {
          refreshRarityBtn.addEventListener("click", () => {
            refreshSelectedConfigRarity();
          });
        }
        document.getElementById("achievementsFindPlatinumBtn")?.addEventListener("click", findSelectedConfigPlatinum);
        if (statusFilterBtn) {
          statusFilterBtn.addEventListener("change", () => {
            achievementTableViewState.status = normalizeAchievementTableStatus(
              statusFilterBtn.value,
            );
            persistAchievementTableViewStateToStorage();
            updateAchievementsToolbarUi();
            applyAchievementsSearchFilter();
          });
        }
        if (sortNameBtn) {
          sortNameBtn.addEventListener("change", () => {
            setAchievementsSort("nameSort", sortNameBtn.value);
          });
        }
        if (sortTimeBtn) {
          sortTimeBtn.addEventListener("change", () => {
            setAchievementsSort("timeSort", sortTimeBtn.value);
          });
        }
        if (sortRarityBtn) {
          sortRarityBtn.addEventListener("change", () => {
            setAchievementsSort("raritySort", sortRarityBtn.value);
          });
        }
        if (!input) return;
        input.addEventListener("input", applyAchievementsSearchFilter);
        input.addEventListener("blur", () => {
          if (!input.value.trim()) setAchievementsSearchOpen(false);
        });
        input.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setAchievementsSearchOpen(false);
          }
        });
        updateAchievementsToolbarUi();
        window.__achSearchAttached = true;
      }

      async function findSelectedConfigPlatinum() {
        const configName = String(document.getElementById("configList")?.value || "").trim();
        if (!configName) { showNotification(tUi("alert.selectConfig", "Select a config!"), "#f44336"); return; }
        const button = document.getElementById("achievementsFindPlatinumBtn");
        const rarityButton = document.getElementById("achievementsRefreshRarityBtn");
        if (button.dataset.supported !== "1" || button.dataset.configName !== configName) return;
        if (button.dataset.loading === "1" || rarityButton?.dataset.loading === "1") return;
        const label = document.getElementById("achievementsFindPlatinumBtnLabel");
        button.dataset.loading = "1"; button.disabled = true; button.classList.add("is-loading");
        if (rarityButton) rarityButton.disabled = true;
        label.textContent = tUi("platinum.searching", "Searching…");
        try {
          const result = await window.api.findSelectedConfigPlatinum(configName);
          const key = result?.success ? "platinum.found" : result?.code === "ambiguous" ? "platinum.ambiguous" : result?.code === "not-found" ? "platinum.notFound" : "platinum.failed";
          showNotification(tUi(key, key), result?.success ? "#4CAF50" : "#ff9800");
          if (result?.success && document.getElementById("configList")?.value === configName) {
            await buildMainAchievementsTable(configName, getCurrentAchievementLanguage(), { skipPlatinumCheck: true });
          }
        } catch (error) { showNotification(tUi("platinum.failed", "Platinum search failed."), "#f44336"); }
        finally {
          button.dataset.loading = ""; button.classList.remove("is-loading");
          updateAchievementsToolbarUi();
          if (rarityButton) rarityButton.disabled = false;
          label.textContent = tUi("platinum.find", "Find Platinum");
        }
      }

      async function refreshSelectedConfigRarity() {
        if (document.getElementById("achievementsFindPlatinumBtn")?.dataset.loading === "1") return;
        const configName = String(
          document.getElementById("configList")?.value || "",
        ).trim();
        if (!configName) {
          showNotification(
            tUi("alert.selectConfig", "Select a config!"),
            "#f44336",
          );
          return;
        }
        const refreshBtn = document.getElementById(
          "achievementsRefreshRarityBtn",
        );
        const refreshBtnLabel = document.getElementById(
          "achievementsRefreshRarityBtnLabel",
        );
        if (refreshBtn?.dataset?.loading === "1") return;
        const idleLabel = tUi(
          "achievementsRefreshRarityBtnLabel",
          "Refresh Rarity",
        );
        const loadingLabel = tUi(
          "achievementsRefreshRarityBtnLoading",
          "Refreshing…",
        );
        try {
          if (refreshBtn) {
            refreshBtn.dataset.loading = "1";
            refreshBtn.disabled = true;
            refreshBtn.classList.add("is-loading");
          }
          if (refreshBtnLabel) refreshBtnLabel.textContent = loadingLabel;
          const result =
            await window.api?.refreshSelectedConfigRarity?.(configName);
          if (!result?.success) {
            showNotification(
              result?.message ||
                tUi("notify.rarityRefreshFailed", "Failed to refresh rarity."),
              "#f44336",
            );
            return;
          }
          const fetched = Number(result?.fetchedCount) || 0;
          const matched = Number(result?.matchedCount) || 0;
          showNotification(
            tUiFmt(
              "notify.rarityRefreshDone",
              { matched, fetched },
              `Rarity refreshed: ${matched}/${fetched} matched.`,
            ),
            "#4CAF50",
          );
          const activeConfig = String(
            document.getElementById("configList")?.value || "",
          ).trim();
          if (activeConfig === configName) {
            const lang = getCurrentAchievementLanguage();
            await buildMainAchievementsTable(configName, lang, {
              skipPlatinumCheck: true,
            });
          }
        } catch (err) {
          console.error(
            tUi("log.rarityRefreshFailed", "Rarity refresh failed:"),
            err,
          );
          showNotification(
            tUi("notify.rarityRefreshFailed", "Failed to refresh rarity."),
            "#f44336",
          );
        } finally {
          if (refreshBtn) {
            refreshBtn.dataset.loading = "";
            refreshBtn.disabled = false;
            refreshBtn.classList.remove("is-loading");
          }
          if (refreshBtnLabel) refreshBtnLabel.textContent = idleLabel;
        }
      }

      function focusAchievementsSearch(selectAll = true) {
        const configList = document.getElementById("configList");
        if (!configList || !configList.value) return;
        setAchievementsSearchOpen(true, selectAll);
      }
      window.focusAchievementsSearch = focusAchievementsSearch;

      let achievementManualContextTarget = null;
      let achievementControllerMenuReturnName = "";
      let achievementSelectionAnchor = "";
      const achievementSelection = new Set();
      const achievementPinsView = window.createAchievementPinsView({
        api: window.api,
        getConfig: () => document.getElementById("configList")?.value || "",
        rows: () => getAchievementRows(),
        sort: () => applyAchievementsSearchFilter(),
        t: (key, fallback) => tUi(key, fallback),
        preserveFocus: true,
      });

      function getAchievementRows() {
        const tableBody = document.getElementById("achievementsTableBody");
        return tableBody
          ? Array.from(tableBody.querySelectorAll("tr[data-achievement-name]"))
          : [];
      }

      function setAchievementRowSelected(row, selected) {
        if (!row?.dataset?.achievementName) return;
        const name = row.dataset.achievementName;
        if (selected) {
          achievementSelection.add(name);
        } else {
          achievementSelection.delete(name);
        }
        row.classList.toggle("achievement-row-selected", !!selected);
        row.setAttribute("aria-selected", selected ? "true" : "false");
      }

      function clearAchievementSelection() {
        achievementSelection.clear();
        achievementSelectionAnchor = "";
        getAchievementRows().forEach((row) => {
          row.classList.remove("achievement-row-selected");
          row.setAttribute("aria-selected", "false");
        });
      }

      function syncAchievementSelectionToRenderedRows() {
        const rows = getAchievementRows();
        const rendered = new Set(
          rows.map((row) => row.dataset.achievementName).filter(Boolean),
        );
        for (const name of Array.from(achievementSelection)) {
          if (!rendered.has(name)) achievementSelection.delete(name);
        }
        rows.forEach((row) => {
          const selected = achievementSelection.has(
            row.dataset.achievementName,
          );
          row.classList.toggle("achievement-row-selected", selected);
          row.setAttribute("aria-selected", selected ? "true" : "false");
        });
      }

      function selectAchievementRange(targetRow) {
        const rows = getAchievementRows().filter(
          (row) => row.style.display !== "none",
        );
        const targetName = targetRow?.dataset?.achievementName || "";
        const anchorName = achievementSelectionAnchor || targetName;
        const start = rows.findIndex(
          (row) => row.dataset.achievementName === anchorName,
        );
        const end = rows.findIndex(
          (row) => row.dataset.achievementName === targetName,
        );
        if (start < 0 || end < 0) {
          setAchievementRowSelected(targetRow, true);
          achievementSelectionAnchor = targetName;
          return;
        }
        const [from, to] = start <= end ? [start, end] : [end, start];
        for (let i = from; i <= to; i += 1) {
          setAchievementRowSelected(rows[i], true);
        }
      }

      function handleAchievementRowSelection(row, event) {
        const name = row?.dataset?.achievementName || "";
        if (!name) return;
        if (event.shiftKey) {
          selectAchievementRange(row);
          return;
        }
        if (event.ctrlKey || event.metaKey) {
          setAchievementRowSelected(row, !achievementSelection.has(name));
          achievementSelectionAnchor = name;
          return;
        }
        if (achievementSelection.size === 1 && achievementSelection.has(name)) {
          clearAchievementSelection();
          return;
        }
        clearAchievementSelection();
        setAchievementRowSelected(row, true);
        achievementSelectionAnchor = name;
      }

      function getAchievementManualTargets(row) {
        const selectedRows = getAchievementRows().filter((candidate) =>
          achievementSelection.has(candidate.dataset.achievementName),
        );
        if (
          row &&
          achievementSelection.has(row.dataset.achievementName) &&
          selectedRows.length > 1
        ) {
          return selectedRows;
        }
        return row ? [row] : [];
      }

      function getAchievementManualContextMenu() {
        let menu = document.getElementById("achievementManualContextMenu");
        if (menu) return menu;
        menu = document.createElement("div");
        menu.id = "achievementManualContextMenu";
        menu.className = "dash-context-menu achievement-manual-context hidden";
        menu.setAttribute("role", "menu");
        menu.setAttribute("aria-hidden", "true");
        menu.style.position = "fixed";
        menu.style.zIndex = "100000";
        const actionBtn = document.createElement("button");
        actionBtn.type = "button";
        actionBtn.className = "dash-menu-item";
        actionBtn.dataset.action = "manual-achievement-state";
        menu.appendChild(actionBtn);
        for (const action of ["pin-achievements", "unpin-achievements", "manual-achievement-lock", "manual-achievement-restore", "show-screenshot", "show-record", "media-loading"]) {
          const button = document.createElement("button");
          button.type = "button"; button.className = "dash-menu-item hidden";
          button.dataset.action = action; menu.appendChild(button);
        }
        menu.querySelector('[data-action="media-loading"]').disabled = true;
        menu.tabIndex = -1;
        menu.addEventListener("keydown", event => {
          if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
          const items = Array.from(menu.querySelectorAll(".dash-menu-item:not(.hidden):not(:disabled)"));
          if (!items.length) return;
          event.preventDefault(); event.stopPropagation();
          const index = items.indexOf(document.activeElement);
          items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
            (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length].focus();
        });
        document.body.appendChild(menu);
        return menu;
      }

      function closeAchievementManualContextMenu() {
        const menu = document.getElementById("achievementManualContextMenu");
        if (!menu) return;
        menu.classList.add("hidden");
        menu.setAttribute("aria-hidden", "true");
        achievementManualContextTarget = null;
      }
      function focusAchievementRowByName(name) {
        getAchievementRows()
          .find((row) => row.dataset.achievementName === name)
          ?.focus({ preventScroll: true });
      }

      window.openAchievementContextMenuFromFocus = () => {
        const row = document.activeElement?.closest?.(
          "#achievementsTableBody tr[data-achievement-name]",
        );
        if (!row) return false;
        const rect = row.getBoundingClientRect();
        row.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: rect.right - 12,
            clientY: rect.top + 12,
          }),
        );
        const menu = document.getElementById("achievementManualContextMenu");
        const opened = !!menu && !menu.classList.contains("hidden");
        achievementControllerMenuReturnName = opened
          ? row.dataset.achievementName || ""
          : "";
        return opened;
      };
      window.closeAchievementContextMenuForController = () => {
        const name = achievementControllerMenuReturnName;
        achievementControllerMenuReturnName = "";
        closeAchievementManualContextMenu();
        if (name) focusAchievementRowByName(name);
      };

      function positionAchievementManualContextMenu(menu, x, y) {
        const pad = 8;
        menu.style.left = "0px";
        menu.style.top = "0px";
        const rect = menu.getBoundingClientRect();
        const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
        const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
        const left = Math.min(Math.max(pad, x), maxLeft);
        const top = Math.min(Math.max(pad, y), maxTop);
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
      }

      function openAchievementManualContextMenu(row, event) {
        const rows = getAchievementManualTargets(row);
        const names = rows
          .map((item) => String(item?.dataset?.achievementName || ""))
          .filter(Boolean);
        if (!names.length) return false;
        const manualRows = rows.filter((item) => item.dataset.manual === "1");
        const unlockableRows = rows.filter(
          (item) => item.dataset.earned !== "1" && item.dataset.manual !== "1" && item.dataset.syntheticPlatinum !== "1",
        );
        const clickedManual = row?.dataset?.manual === "1";
        const clickedUnlockable =
          row?.dataset?.earned !== "1" && row?.dataset?.manual !== "1";
        const action = clickedManual
          ? "clear-manual"
          : clickedUnlockable
            ? "mark-unlocked"
            : manualRows.length > 0
              ? "clear-manual"
              : "mark-unlocked";
        const actionableNames =
          action === "clear-manual"
            ? manualRows.map((item) => item.dataset.achievementName)
            : unlockableRows.map((item) => item.dataset.achievementName);
        const lockableNames = rows.filter(item => item.dataset.earned === "1" && item.dataset.lockSupported === "1")
          .map(item => item.dataset.achievementName);
        const restorable = rows.some(item => item.dataset.lockRestorable === "1");
        const clickedEarned = row?.dataset.earned === "1";
        const pinNames = rows.filter(item => item.dataset.earned !== "1" && item.dataset.manual !== "1" && item.dataset.pinned !== "1").map(item => item.dataset.achievementName);
        const unpinNames = rows.filter(item => item.dataset.pinned === "1").map(item => item.dataset.achievementName);
        if (!actionableNames.length && !lockableNames.length && !restorable && !clickedEarned && !pinNames.length && !unpinNames.length) return false;
        const configName = document.getElementById("configList")?.value || "";
        if (!configName) return false;
        const menu = getAchievementManualContextMenu();
        const actionBtn = menu.querySelector(
          '.dash-menu-item[data-action="manual-achievement-state"]',
        );
        if (!actionBtn) return false;
        achievementManualContextTarget = {
          configName,
          achievementNames: actionableNames,
          action,
          lockableNames,
          pinNames, unpinNames,
          focusName: row?.dataset.achievementName || "",
        };
        for (const [action, ids, key, fallback] of [
          ["pin-achievements", pinNames, "achievementPins.pin", "Pin Achievement to Top ({count})"],
          ["unpin-achievements", unpinNames, "achievementPins.unpin", "Unpin Achievement ({count})"],
        ]) {
          const button = menu.querySelector(`[data-action="${action}"]`);
          button.classList.toggle("hidden", !ids.length);
          button.textContent = tUiFmt(key, { count: ids.length }, fallback.replace("{count}", ids.length));
        }
        actionBtn.classList.toggle("hidden", !actionableNames.length);
        const lockBtn = menu.querySelector('[data-action="manual-achievement-lock"]');
        lockBtn.classList.toggle("hidden", !lockableNames.length);
        lockBtn.textContent = tUiFmt("achievementManualLock", { count: lockableNames.length },
          `Mark as Manually Locked (${lockableNames.length})`);
        const restoreBtn = menu.querySelector('[data-action="manual-achievement-restore"]');
        restoreBtn.classList.toggle("hidden", !restorable);
        restoreBtn.textContent = tUi("achievementManualLockRestore", "Restore Last Achievement Backup");
        const screenshotButton = menu.querySelector('[data-action="show-screenshot"]');
        const recordButton = menu.querySelector('[data-action="show-record"]');
        const loadingButton = menu.querySelector('[data-action="media-loading"]');
        screenshotButton.classList.add("hidden"); recordButton.classList.add("hidden");
        screenshotButton.textContent = tUi("achievementMedia.screenshot", "Show Screenshot");
        recordButton.textContent = tUi("achievementMedia.record", "Show Record");
        loadingButton.textContent = tUi("achievementMedia.checking", "Checking saved captures…");
        loadingButton.classList.toggle("hidden", !clickedEarned);
        const count = actionableNames.length;
        actionBtn.textContent =
          action === "clear-manual"
            ? count > 1
              ? tUiFmt(
                  "achievementManualClearSelected",
                  { count },
                  `Clear Manual Unlock (${count})`,
                )
              : tUi("achievementManualClear", "Clear Manual Unlock")
            : count > 1
              ? tUiFmt(
                  "achievementManualUnlockSelected",
                  { count },
                  `Mark Selected as Manually Unlocked (${count})`,
                )
              : tUi("achievementManualUnlock", "Mark as Manually Unlocked");
        actionBtn.title = actionBtn.textContent;
        menu.classList.remove("hidden");
        menu.setAttribute("aria-hidden", "false");
        positionAchievementManualContextMenu(
          menu,
          event.clientX,
          event.clientY,
        );
        (menu.querySelector(".dash-menu-item:not(.hidden):not(:disabled)") || menu).focus({ preventScroll: true });
        if (clickedEarned) {
          const target = achievementManualContextTarget;
          window.api.listAchievementMedia({ configName, achievementId: target.focusName }).catch(() => ({})).then(media => {
            if (achievementManualContextTarget !== target || menu.classList.contains("hidden")) return;
            loadingButton.classList.add("hidden");
            screenshotButton.classList.toggle("hidden", !(media.screenshot > 0));
            recordButton.classList.toggle("hidden", !(media.record > 0));
            const first = menu.querySelector(".dash-menu-item:not(.hidden):not(:disabled)");
            if (!first) { const focused = menu.contains(document.activeElement); closeAchievementManualContextMenu(); if (focused) focusAchievementRowByName(target.focusName); return; }
            positionAchievementManualContextMenu(menu, event.clientX, event.clientY);
            if (document.activeElement === menu) first.focus({ preventScroll: true });
          });
        }
        return true;
      }

      async function runAchievementSourceLock(target, action) {
        const restoring = action === "restore-locked";
        let result;
        try {
          const prepared = await window.api.setAchievementManualState({ configName: target.configName,
            achievementNames: target.lockableNames, action: restoring ? "prepare-restore" : "prepare-lock" });
          if (!prepared?.success) throw new Error(prepared?.error || "Unable to prepare achievement edit");
          const confirmed = await showAppConfirm({
            title: tUi(restoring ? "achievementManualLockRestore" : "achievementManualLockTitle",
              restoring ? "Restore Last Achievement Backup" : "Lock achievements"),
            message: restoring ? tUi("achievementManualLockRestoreConfirm", "Restore the achievement files and cache from the last backup? Changes made since that backup will be replaced.") :
              tUiFmt("achievementManualLockConfirm", { count: prepared.updatedCount }, `Lock ${prepared.updatedCount} selected achievement(s) in the local save?`),
            detail: [...(prepared.achievements || []).map(name => `• ${name}`), "", ...(prepared.files || []).map(file => `• ${file}`)].join("\n"),
            preformattedDetail: true,
            notes: tUi("achievementManualLockNotes", "Close the game first. A backup is created before editing. Game saves and shared progress counters are preserved; the game may unlock an achievement again."),
          });
          if (!confirmed) return;
          result = await window.api.setAchievementManualState({ configName: target.configName, action, token: prepared.token });
          if (!result?.success) throw new Error(result?.error || "Unable to update achievement state");
          showNotification(tUi(restoring ? "achievementManualLockRestored" : "achievementManualLockDone",
            restoring ? "Achievement backup restored." : "Selected achievements locked. A backup was saved."), "#4CAF50");
          if (document.getElementById("configList")?.value === target.configName) {
            await buildMainAchievementsTable(target.configName, getCurrentAchievementLanguage(), { skipPlatinumCheck: true });
          }
        } catch (error) {
          console.error("Achievement source edit failed:", error);
          showNotification(tUi("achievementManualLockFailed", "The achievement files could not be updated. No successful reset was applied. Check the logs for details."), "#f44336");
        } finally {
          if (target.focusName) focusAchievementRowByName(target.focusName);
        }
      }

      function ensureAchievementManualContextMenuAttached() {
        if (window.__achievementManualContextMenuAttached) return;
        const tableBody = document.getElementById("achievementsTableBody");
        if (!tableBody) return;
        window.__achievementManualContextMenuAttached = true;
        tableBody.addEventListener("click", (event) => {
          const row = event.target.closest("tr[data-achievement-name]");
          if (!row) return;
          const wasNavigationTarget = row.classList.contains(
            "achievement-row-navigation-target",
          );
          clearAppNavigationAchievementTarget();
          if (
            wasNavigationTarget &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey
          ) {
            clearAchievementSelection();
            return;
          }
          handleAchievementRowSelection(row, event);
        });
        tableBody.addEventListener("contextmenu", (event) => {
          const row = event.target.closest("tr[data-achievement-name]");
          if (!row) return;
          clearAppNavigationAchievementTarget();
          if (!achievementSelection.has(row.dataset.achievementName)) {
            clearAchievementSelection();
            setAchievementRowSelected(row, true);
            achievementSelectionAnchor = row.dataset.achievementName || "";
          }
          if (!openAchievementManualContextMenu(row, event)) return;
          event.preventDefault();
          event.stopPropagation();
        });
        document.addEventListener(
          "pointerdown",
          (event) => {
            const menu = document.getElementById(
              "achievementManualContextMenu",
            );
            if (!menu || menu.classList.contains("hidden")) return;
            if (event.target.closest("#achievementManualContextMenu")) return;
            closeAchievementManualContextMenu();

          },
          true,
        );
        document.addEventListener("keydown", (event) => {
          const menu = document.getElementById("achievementManualContextMenu");
          if (
            event.key !== "Escape" ||
            !menu ||
            menu.classList.contains("hidden")
          ) {
            return;
          }
          event.preventDefault();
          event.stopImmediatePropagation();
          window.closeAchievementContextMenuForController?.();
        });
        getAchievementManualContextMenu().addEventListener(
          "click",
          async (event) => {
            const btn = event.target.closest(".dash-menu-item");
            if (!btn || !achievementManualContextTarget) return;
            event.preventDefault();
            event.stopPropagation();
            const target = achievementManualContextTarget;
            const returnName = achievementControllerMenuReturnName;
            achievementControllerMenuReturnName = "";
            closeAchievementManualContextMenu();
            if (["pin-achievements", "unpin-achievements"].includes(btn.dataset.action)) {
              try {
                const pinned = btn.dataset.action === "pin-achievements";
                const result = await window.api.setAchievementPins({ configName: target.configName,
                  achievementNames: pinned ? target.pinNames : target.unpinNames, pinned });
                if (!result?.success) throw new Error(result?.error);
                achievementPinsView.setData(target.configName, result);
                if (document.getElementById("configList")?.value === target.configName) {
                  achievementPinsView.refresh();
                  if (returnName) focusAchievementRowByName(returnName);
                }
              } catch (error) {
                console.error("Achievement pin action failed:", error);
                showNotification(tUi("achievementPins.failed", "Failed to update pinned achievements."), "#f44336");
              }
              return;
            }
            if (btn.dataset.action === "show-screenshot" || btn.dataset.action === "show-record") {
              const result = await window.api.openAchievementMedia({ configName: target.configName, achievementId: target.focusName, kind: btn.dataset.action === "show-record" ? "record" : "screenshot" });
              if (!result?.success) showNotification(tUi("achievementMedia.unavailable", "This saved file is unavailable or cannot be played."), "#ff9800");
              return;
            }
            if (btn.dataset.action === "manual-achievement-lock" || btn.dataset.action === "manual-achievement-restore") {
              await runAchievementSourceLock(target, btn.dataset.action === "manual-achievement-lock" ? "mark-locked" : "restore-locked");
              return;
            }
            const result = await window.api?.setAchievementManualState?.({
              configName: target.configName,
              achievementNames: target.achievementNames,
              action: target.action,
            });
            if (!result?.success) {
              showNotification(
                result?.error ||
                  tUi(
                    "achievementManualFailed",
                    "Failed to update achievement state.",
                  ),
                "#f44336",
              );
              if (returnName) focusAchievementRowByName(returnName);
              return;
            }
            showNotification(
              target.action === "clear-manual"
                ? Number(result?.updatedCount || 0) > 1
                  ? tUiFmt(
                      "achievementManualClearSelectedDone",
                      { count: result.updatedCount },
                      `${result.updatedCount} manual unlocks cleared.`,
                    )
                  : tUi("achievementManualClearDone", "Manual unlock cleared.")
                : Number(result?.updatedCount || 0) > 1
                  ? tUiFmt(
                      "achievementManualUnlockSelectedDone",
                      { count: result.updatedCount },
                      `${result.updatedCount} achievements marked as manually unlocked.`,
                    )
                  : tUi(
                      "achievementManualUnlockDone",
                      "Achievement marked as manually unlocked.",
                    ),
              "#4CAF50",
            );
            const activeConfig =
              document.getElementById("configList")?.value || "";
            if (activeConfig === target.configName) {
              const lang = getCurrentAchievementLanguage();
              await buildMainAchievementsTable(target.configName, lang, {
                skipPlatinumCheck: true,
              });
            }
            if (returnName) focusAchievementRowByName(returnName);
          },
        );
      }

      async function buildMainAchievementsTable(
        selectedConfig,
        lang = "english",
        options = {},
      ) {
        ensureAchievementsSearchAttached();
        ensureAchievementManualContextMenuAttached();
        if (!selectedConfig) {
          setAchievementsHeaderVisible(false);
          return;
        }
        const skipPlatinumCheck = options?.skipPlatinumCheck === true;
        const getActiveSelectedConfig = () =>
          document.getElementById("configList")?.value || "";
        const isSelectionStale = () =>
          getActiveSelectedConfig() !== selectedConfig;
        if (isSelectionStale()) return;
        const achSearchInput = document.getElementById(
          "achievementsSearchInput",
        );
        if (achSearchInput && window.__achSearchConfig !== selectedConfig) {
          achSearchInput.value = "";
          window.__achSearchConfig = selectedConfig;
        }
        if (window.__achievementSelectionConfig !== selectedConfig) {
          clearAchievementSelection();
          window.__achievementSelectionConfig = selectedConfig;
        }

        const achievementsDataObj = await window.api.loadAchievementData(
          selectedConfig,
          {
            includeRarity: true,
          },
        );
        if (isSelectionStale()) return;
        const platinumButton = document.getElementById("achievementsFindPlatinumBtn");
        if (platinumButton) {
          platinumButton.dataset.supported = achievementsDataObj?.platinumSearchSupported === true ? "1" : "0";
          platinumButton.dataset.configName = selectedConfig;
          updateAchievementsToolbarUi();
        }
        if (
          !achievementsDataObj ||
          !Array.isArray(achievementsDataObj.achievements)
        ) {
          const body = document.getElementById("achievementsTableBody");
          if (body) body.innerHTML = "";
          setAchievementsHeaderVisible(false);
          await showEmptyAchievementStats(selectedConfig);
          return;
        }
        const currentConfig = await window.api.getConfigByName(selectedConfig);
        if (isSelectionStale()) return;
        let manualLockCapability = { supported: false, restorable: false };
        if (["steam", "uplay", "gog", "epic", "rpcs3", "shadps4", "xenia", "kytyps5", "x360recomp"].includes(String(currentConfig?.platform || "").toLowerCase())) {
          try { manualLockCapability = await window.api.setAchievementManualState({ configName: selectedConfig, action: "lock-capabilities" }); }
          catch { /* Existing read-only table actions remain available. */ }
          if (isSelectionStale()) return;
        }
        const cacheOnlyEpicOfficial =
          String(currentConfig?.platform || "")
            .trim()
            .toLowerCase() === "epic-official" &&
          !!currentConfig?.appid &&
          isAppIdInBlacklist(
            String(currentConfig.appid),
            currentConfig?.platform || null,
          );
        const savedAchievementsObj = await window.api.loadSavedAchievements(
          selectedConfig,
          cacheOnlyEpicOfficial ? { cacheOnly: true } : {},
        );
        if (isSelectionStale()) return;
        if (String(currentConfig?.platform || "").trim().toLowerCase() === "kytyps5") {
          window.__setEmbeddedPlatinumBadgeByConfig?.(
            currentConfig,
            achievementsDataObj.achievements,
            savedAchievementsObj,
          );
        }
        if (!skipPlatinumCheck) {
          await maybeRequestPlatinum(
            { name: selectedConfig, ...(currentConfig || {}) },
            achievementsDataObj?.achievements || [],
            savedAchievementsObj,
          );
          if (isSelectionStale()) return;
        }

        const tableBody = document.getElementById("achievementsTableBody");
        if (!tableBody) return;
        const focusedAchievementName =
          document.activeElement?.closest?.(
            "#achievementsTableBody tr[data-achievement-name]",
          )?.dataset?.achievementName || "";
        const focusedHiddenDescription =
          document.activeElement?.classList?.contains(
            "hidden-description-toggle",
          ) === true;
        tableBody.innerHTML = "";

        if (
          achievementsDataObj?.error ||
          !Array.isArray(achievementsDataObj?.achievements)
        )
          return;

        // Preserve schema order while removing duplicate IDs.
        const seen = new Set();
        const unique = [];
        for (const a of achievementsDataObj.achievements) {
          if (!a?.name || seen.has(a.name)) continue;
          seen.add(a.name);
          unique.push(a);
        }

        // Source-order Platinum first within each normal unlocked/locked group.
        const isUnlocked = (name) =>
          !!savedAchievementsObj?.achievements?.[name]?.earned;
        unique.sort(
          (a, b) => AchievementOrder.compareDefaultOrder(a, b, isUnlocked(a.name), isUnlocked(b.name)),
        );

        function tsToLocal(ts) {
          if (!ts) return "N/A";
          const d = new Date(String(ts).length === 10 ? ts * 1000 : Number(ts));
          return isNaN(d) ? "N/A" : d.toLocaleString();
        }

        function parseRarityPercent(raw) {
          if (raw === null || raw === undefined) return null;
          if (typeof raw === "number" && Number.isFinite(raw)) {
            return Math.min(100, Math.max(0, raw));
          }
          if (typeof raw === "string") {
            const normalized = raw.replace(",", ".").trim();
            if (!normalized) return null;
            const m = normalized.match(/-?\d+(?:\.\d+)?/);
            if (!m) return null;
            const n = Number(m[0]);
            if (!Number.isFinite(n)) return null;
            return Math.min(100, Math.max(0, n));
          }
          return null;
        }

        function resolveRarityPercent(achievement) {
          const rarityObj = achievement?.rarity;
          if (rarityObj && typeof rarityObj === "object") {
            const nested =
              parseRarityPercent(rarityObj.pct) ??
              parseRarityPercent(rarityObj.percent) ??
              parseRarityPercent(rarityObj.value);
            if (nested !== null) return nested;
          }
          const candidates = [
            achievement?.rarityPct,
            achievement?.rarity_percent,
            achievement?.unlockRate,
            achievement?.unlock_rate,
            achievement?.globalPercent,
            achievement?.global_percent,
            achievement?.percent,
            typeof achievement?.rarity === "number" ||
            typeof achievement?.rarity === "string"
              ? achievement.rarity
              : null,
          ];
          for (const candidate of candidates) {
            const parsed = parseRarityPercent(candidate);
            if (parsed !== null) return parsed;
          }
          return null;
        }

        function mapTrophyTypeToRaritySortValue(rawType) {
          const normalized = String(rawType || "")
            .trim()
            .toLowerCase();
          if (!normalized || normalized === "unknown") return null;
          if (normalized === "p" || normalized === "platinum") return 0;
          if (normalized === "g" || normalized === "gold") return 1;
          if (normalized === "s" || normalized === "silver") return 2;
          if (normalized === "b" || normalized === "bronze") return 3;
          return null;
        }

        function resolveRaritySortValue(
          achievement,
          { useTrophyTypeRaritySortFallback = false } = {},
        ) {
          const rarityPercent = resolveRarityPercent(achievement);
          if (rarityPercent !== null) return rarityPercent;
          if (!useTrophyTypeRaritySortFallback) return null;
          return mapTrophyTypeToRaritySortValue(
            achievement?.trophyType || achievement?.trophy_type,
          );
        }

        function resolveTrophyModeDisplayTier(
          achievement,
          { useNativeTrophyType = false } = {},
        ) {
          if (mapTrophyTypeToRaritySortValue(achievement?.trophyType || achievement?.trophy_type) === 0) return "platinum";
          if (useNativeTrophyType) {
            const nativeTier = formatTrophyTypeAsRarity(
              achievement?.trophyType || achievement?.trophy_type,
            ).toLowerCase();
            if (["bronze", "silver", "gold", "platinum"].includes(nativeTier)) {
              return nativeTier;
            }
          }
          return TrophyMode.resolveTrophyModeTier({
            rarityPct: resolveRarityPercent(achievement),
            ...TrophyMode.normalizeTrophyModeThresholds(getCachedPreferences() || {}),
          }).tier;
        }

        function getTrophyModeTierLabel(tier) {
          const labels = {
            gold: ["trophyTier.gold", "Gold"],
            silver: ["trophyTier.silver", "Silver"],
            bronze: ["trophyTier.bronze", "Bronze"],
          };
          const entry = labels[tier];
          return entry ? tUi(entry[0], entry[1]) : "";
        }

        function resolveRarityGlowTierClass(
          achievement,
          { trophyModeEnabled = false, useNativeTrophyType = false } = {},
        ) {
          if (mapTrophyTypeToRaritySortValue(achievement?.trophyType || achievement?.trophy_type) === 0) {
            return "rarity-tier-platinum";
          }
          if (trophyModeEnabled) {
            const tier = resolveTrophyModeDisplayTier(achievement, {
              useNativeTrophyType,
            });
            return `rarity-tier-${tier}`;
          }
          const rarityPct = resolveRarityPercent(achievement);
          if (rarityPct === null) return "";
          if (rarityPct <= 1) return "rarity-tier-gold";
          if (rarityPct <= 5) return "rarity-tier-silver";
          if (rarityPct <= 10) return "rarity-tier-bronze";
          return "";
        }

        function formatTrophyTypeAsRarity(rawType) {
          const normalized = String(rawType || "")
            .trim()
            .toLowerCase();
          if (!normalized || normalized === "unknown") return "";
          if (normalized === "p" || normalized === "platinum")
            return "Platinum";
          if (normalized === "g" || normalized === "gold") return "Gold";
          if (normalized === "s" || normalized === "silver") return "Silver";
          if (normalized === "b" || normalized === "bronze") return "Bronze";
          return normalized.charAt(0).toUpperCase() + normalized.slice(1);
        }

        function formatRarityPercent(
          achievement,
          { includeNativeTrophyType = true } = {},
        ) {
          const rarityPct = resolveRarityPercent(achievement);
          const trophyType = includeNativeTrophyType
            ? formatTrophyTypeAsRarity(
                achievement?.trophyType || achievement?.trophy_type,
              )
            : "";
          if (rarityPct !== null) {
            const rounded = Number.isInteger(rarityPct)
              ? String(rarityPct)
              : String(rarityPct.toFixed(2)).replace(/\.?0+$/, "");
            if (trophyType) return `${trophyType} · ${rounded}%`;
            return `${rounded}%`;
          }
          if (trophyType) return trophyType;
          return "N/A";
        }

        setAchievementsHeaderVisible(true);
        updateAchievementsToolbarUi();
        const tablePreferences = getCachedPreferences() || {};
        const trophyModeEnabled = tablePreferences.trophyModeEnabled === true;
        let defaultRowIndex = 0;
        const platformForRaritySort = String(currentConfig?.platform || "")
          .trim()
          .toLowerCase();
        const useTrophyTypeRaritySortFallback =
          platformForRaritySort === "rpcs3" ||
          platformForRaritySort === "shadps4" ||
          platformForRaritySort === "ps3recomp" || platformForRaritySort === "ps4recomp" ||
          platformForRaritySort === "kytyps5";

        for (const achievement of unique) {
          const displayName = getSafeLocalizedText(
            achievement.displayName,
            lang,
          );
          const description = getSafeLocalizedText(
            achievement.description,
            lang,
          );
          const iconGray = achievement.icon_gray || achievement.icongray;
          const icon = achievement.icon || iconGray;

          const saved = savedAchievementsObj?.achievements?.[achievement.name];
          const imgRel = saved?.earned ? icon : iconGray;
          const rawImagePath = `${achievementsDataObj.config_path}\\${imgRel}`;
          const imagePath = window.api?.toMediaUrl
            ? window.api.toMediaUrl(rawImagePath)
            : "";

          const statusLocked =
            (window.i18nUi &&
              typeof window.i18nUi.getString === "function" &&
              window.i18nUi.getString("overlay.statusLocked", "Locked")) ||
            "Locked";
          const statusUnlocked =
            (window.i18nUi &&
              typeof window.i18nUi.getString === "function" &&
              window.i18nUi.getString("overlay.statusUnlocked", "Unlocked")) ||
            "Unlocked";
          const rarityLabel =
            (window.i18nUi &&
              typeof window.i18nUi.getString === "function" &&
              window.i18nUi.getString("overlay.rarityLabel", "Rarity")) ||
            "Rarity";
          const progressLabel =
            (window.i18nUi &&
              typeof window.i18nUi.getString === "function" &&
              window.i18nUi.getString("overlay.progressLabel", "Progress")) ||
            "Progress";
          const hiddenLabel =
            (window.i18nUi &&
              typeof window.i18nUi.getString === "function" &&
              window.i18nUi.getString("overlay.hiddenFallback", "Hidden")) ||
            "Hidden";
          const effectiveProgress = getEffectiveAchievementProgress(saved);
          const statusHTML = saved?.earned
            ? `<span class="unlocked">${statusUnlocked}</span>`
            : `<span class="locked">${statusLocked}</span>`;

          const earnedTimeText = saved?.earned_time
            ? `<br>${tsToLocal(saved.earned_time)}`
            : "";

          const row = document.createElement("tr");
          const rarityPercentValue = resolveRarityPercent(achievement);
          const raritySortValue = resolveRaritySortValue(achievement, {
            useTrophyTypeRaritySortFallback,
          });
          row.dataset.defaultIndex = String(defaultRowIndex++);
          row.tabIndex = -1;
          row.dataset.sortName = String(
            displayName || achievement.name || hiddenLabel,
          )
            .trim()
            .replace(/\s+/g, " ")
            .toLowerCase();
          row.dataset.sortUnlocked = saved?.earned ? "1" : "0";
          row.dataset.achievementName = achievement.name || "";
          row.dataset.platinum = AchievementOrder.isPlatinum(achievement) ? "1" : "0";
          row.dataset.syntheticPlatinum = achievement.synthetic_platinum === true ? "1" : "0";
          row.dataset.earned = saved?.earned ? "1" : "0";
          row.dataset.manual = saved?.manual === true ? "1" : "0";
          row.dataset.lockSupported = manualLockCapability?.supported && !achievement.synthetic_platinum ? "1" : "0";
          row.dataset.lockRestorable = achievement.synthetic_platinum !== true && manualLockCapability?.restorable ? "1" : "0";
          row.setAttribute(
            "aria-selected",
            achievementSelection.has(achievement.name) ? "true" : "false",
          );
          if (achievementSelection.has(achievement.name)) {
            row.classList.add("achievement-row-selected");
          }
          const earnedTimeValue = Number(saved?.earned_time);
          row.dataset.sortEarnedTime =
            Number.isFinite(earnedTimeValue) && earnedTimeValue > 0
              ? String(earnedTimeValue)
              : "";
          row.dataset.sortRarity =
            raritySortValue === null ? "" : String(raritySortValue);

          // col image
          const tdImg = document.createElement("td");
          tdImg.className = "image";
          const achImg = document.createElement("img");
          achImg.className = "ach-icon";
          achImg.loading = "lazy";
          achImg.decoding = "async";
          const trophyModeTier = trophyModeEnabled
            ? resolveTrophyModeDisplayTier(achievement, {
                useNativeTrophyType: useTrophyTypeRaritySortFallback,
              })
            : "";
          const rarityGlowTierClass = resolveRarityGlowTierClass(achievement, {
            trophyModeEnabled,
            useNativeTrophyType: useTrophyTypeRaritySortFallback,
          });
          if (rarityGlowTierClass) {
            achImg.classList.add(rarityGlowTierClass);
          }
          achImg.alt = "Icon";
          tdImg.appendChild(achImg);

          // col text
          const tdText = document.createElement("td");
          tdText.className = "displayName";
          const strong = document.createElement("strong");
          strong.textContent = displayName || hiddenLabel;
          const descWrap = document.createElement("span");
          descWrap.className = "description";
          descWrap.style.display = "block";
          const prefs = getCachedPreferences() || {};
          const isHiddenInSchema = Number(achievement.hidden) === 1;
          const isUnlockedState = !!saved?.earned;
          const canShowHiddenDesc =
            isUnlockedState && description
              ? true
              : prefs.showHiddenDescription === true;
          const isDescriptionMasked = isHiddenInSchema && !canShowHiddenDesc;
          const hasDescription =
            typeof achievement.description === "string"
              ? achievement.description.trim().length > 0
              : achievement.description &&
                typeof achievement.description === "object" &&
                Object.values(achievement.description).some(
                  (value) =>
                    typeof value === "string" && value.trim().length > 0,
                );
          const descText = isDescriptionMasked
            ? hiddenLabel
            : description || "";
          const hasNativeTrophyType = (useTrophyTypeRaritySortFallback || mapTrophyTypeToRaritySortValue(achievement?.trophyType || achievement?.trophy_type) === 0) &&
            mapTrophyTypeToRaritySortValue(
              achievement?.trophyType || achievement?.trophy_type,
            ) !== null;
          const rarityText = formatRarityPercent(achievement, {
            includeNativeTrophyType: !trophyModeEnabled || hasNativeTrophyType,
          });
          const trophyModeLabel = trophyModeEnabled && !hasNativeTrophyType
            ? getTrophyModeTierLabel(trophyModeTier)
            : "";
          row.dataset.search =
            `${displayName || ""} ${descText || ""} ${achievement.name || ""} ${rarityText || ""} ${trophyModeLabel}`
              .toLowerCase()
              .trim();
          if (isDescriptionMasked && hasDescription) {
            const toggle = document.createElement("button");
            toggle.type = "button";
            toggle.className = "hidden-description-toggle";
            toggle.textContent = hiddenLabel;
            toggle.setAttribute("aria-pressed", "false");
            toggle.addEventListener("click", (event) => {
              event.stopPropagation();
              const revealed = toggle.getAttribute("aria-pressed") === "true";
              toggle.setAttribute("aria-pressed", revealed ? "false" : "true");
              toggle.textContent = revealed ? hiddenLabel : description;
            });
            descWrap.appendChild(toggle);
          } else {
            descWrap.appendChild(document.createElement("em")).textContent =
              descText;
          }
          tdText.appendChild(strong);
          tdText.appendChild(document.createElement("br"));
          tdText.appendChild(descWrap);

          // progress
          if (effectiveProgress.show) {
            const progWrap = document.createElement("div");
            progWrap.className = "achievement-progress";
            progWrap.textContent = `${progressLabel}: ${formatAchievementProgressValue(effectiveProgress.progress, effectiveProgress.isFloat)} / ${formatAchievementProgressValue(effectiveProgress.max, effectiveProgress.isFloat)}`;
            const bar = document.createElement("div");
            bar.className = "progress-bar";
            const fill = document.createElement("div");
            fill.className = "progress-fill";
            fill.style.width = `${effectiveProgress.percent}%`;
            bar.appendChild(fill);
            const meter = document.createElement("div");
            meter.className = "achievement-progress-meter";
            const percentage = document.createElement("span");
            percentage.className = "achievement-progress-percent";
            percentage.textContent = `${effectiveProgress.percent}%`;
            meter.append(bar, percentage);
            progWrap.appendChild(meter);
            tdText.appendChild(progWrap);
          }

          // col status
          const tdStatus = document.createElement("td");
          tdStatus.className = "status";
          const statusContent = document.createElement("div");
          statusContent.className = "achievement-status-content";
          const statusIcon = document.createElement("span");
          statusIcon.className = "achievement-status-icon";
          statusIcon.setAttribute("aria-hidden", "true");
          const statusFaIcon = document.createElement("i");
          statusFaIcon.className = saved?.earned
            ? "fas fa-unlock fa-icon"
            : "fas fa-lock fa-icon";
          const statusFallback = document.createElement("span");
          statusFallback.className = "fa-fallback";
          statusFallback.textContent = saved?.earned ? "🔓" : "🔒";
          statusIcon.append(statusFaIcon, statusFallback);
          statusContent.appendChild(statusIcon);
          const statusDetails = document.createElement("div");
          statusDetails.className = "achievement-status-details";
          const st = document.createElement("span");
          st.className = saved?.earned ? "unlocked" : "locked";
          st.textContent = saved?.earned ? statusUnlocked : statusLocked;
          statusDetails.appendChild(st);
          if (saved?.manual === true) {
            const manualLine = document.createElement("div");
            manualLine.className = "status-manual";
            manualLine.textContent = tUi("achievementManualBadge", "Manual");
            statusDetails.appendChild(manualLine);
          }
          if (saved?.earned_time) {
            const earnedDate = document.createElement("div");
            earnedDate.className = "achievement-status-date";
            earnedDate.textContent = tsToLocal(saved.earned_time);
            statusDetails.appendChild(earnedDate);
          }
          statusContent.appendChild(statusDetails);
          tdStatus.appendChild(statusContent);

          // Keep status and rarity in separate columns, as in the card layout.
          const tdRarity = document.createElement("td");
          tdRarity.className = "rarity";
          const rarityHeading = document.createElement("span");
          rarityHeading.className = "rarity-label";
          rarityHeading.textContent = rarityLabel;
          tdRarity.appendChild(rarityHeading);
          const rarityLine = document.createElement("div");
          rarityLine.className = "status-rarity";
          rarityLine.textContent = rarityText;
          if (hasNativeTrophyType) {
            const nativeTrophyTier = resolveTrophyModeDisplayTier(achievement, {
              useNativeTrophyType: true,
            });
            rarityLine.classList.add("trophy-tier-label", `trophy-tier-${nativeTrophyTier}`);
          }
          if (trophyModeLabel) {
            rarityLine.appendChild(document.createTextNode(" · "));
            const trophyTierLine = document.createElement("span");
            trophyTierLine.className = `trophy-tier-label trophy-tier-${trophyModeTier}`;
            trophyTierLine.textContent = trophyModeLabel;
            rarityLine.appendChild(trophyTierLine);
          }
          tdRarity.appendChild(rarityLine);

          row.append(tdImg, tdText, tdStatus, tdRarity);
          tableBody.appendChild(row);
          const imgEl = row.querySelector("img.ach-icon");
          resolveAchievementIcon(
            imgEl,
            achievementsDataObj.config_path,
            imgRel,
          );
        }
        syncAchievementSelectionToRenderedRows();
        achievementPinsView.setData(selectedConfig, savedAchievementsObj?.achievementPins);
        applyAchievementsSearchFilter();
        if (focusedAchievementName && !isSelectionStale()) {
          const restoredRow = Array.from(
            tableBody.querySelectorAll("tr[data-achievement-name]"),
          ).find(
            (row) => row.dataset.achievementName === focusedAchievementName,
          );
          if (restoredRow && restoredRow.style.display !== "none") {
            const target = focusedHiddenDescription
              ? restoredRow.querySelector(".hidden-description-toggle") ||
                restoredRow
              : restoredRow;
            target.focus({ preventScroll: true });
          }
        }

        // Main Progress Bar
        updateAchievementStats(
          unique.map((a) => ({ ...a, earned: isUnlocked(a.name) })),
        );
        const achStats = document.getElementById("achStats");
        if (achStats) achStats.style.display = "block";
        await updatePlaytimeLabel(selectedConfig);
      }

      (function attachRefreshAchievementsHandlerOnce() {
        if (window.__refreshAchievementsHandlerAttached) return;
        window.__refreshAchievementsHandlerAttached = true;

        window.api.on("refresh-achievements-table", async (payload) => {
          const configName =
            payload && typeof payload === "object"
              ? payload.configName || payload.name || ""
              : payload;
          const refreshOptions =
            payload && typeof payload === "object"
              ? {
                  skipPlatinumCheck: payload.skipPlatinumCheck === true,
                }
              : {};
          const cfg =
            configName || document.getElementById("configList")?.value;
          if (cfg) {
            const lang = getCurrentAchievementLanguage();
            try {
              await buildMainAchievementsTable(cfg, lang, refreshOptions);
            } catch {}
          }

          if (
            window.__dashboardOpen &&
            typeof window.updateCardProgressUI === "function"
          ) {
            const name =
              configName || document.getElementById("configList")?.value;
            if (name) {
              if (typeof window.refreshDashboardCardProgress === "function") {
                try {
                  await window.refreshDashboardCardProgress(name, {
                    reason: "refresh-achievements-table",
                  });
                } catch {}
              } else {
                window.__clearDashboardSavedCache?.(name);
                const card = document.querySelector(
                  `.dash-card[data-name="${CSS.escape(name)}"]`,
                );
                if (card) {
                  try {
                    await window.updateCardProgressUI(card, name);
                  } catch {}
                }
              }
            }
          }
        });
      })();

      function formatPlaytimeLabel(ms) {
        const totalSeconds = Math.max(0, Math.floor(Number(ms || 0) / 1000));
        if (!totalSeconds) return "0s";

        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        const parts = [];
        if (hours) parts.push(`${hours}h`);
        if (minutes) parts.push(`${minutes}m`);

        // always show seconds if nothing else rendered, or when <1h to match request
        if (!parts.length) {
          parts.push(`${seconds}s`);
        } else if (hours === 0 && seconds) {
          parts.push(`${seconds}s`);
        } else if (hours > 0 && seconds) {
          parts.push(`${seconds}s`);
        }
        return parts.join(" ").trim();
      }

      function formatLastPlayed(ts) {
        const value = Number(ts || 0);
        if (!Number.isFinite(value) || value <= 0) return "N/A";
        const d = new Date(value);
        return isNaN(d) ? "N/A" : d.toLocaleString();
      }

      async function updatePlaytimeLabel(configName) {
        const label = document.getElementById("achStatsPlaytime");
        const lastPlayedLabel = document.getElementById("achStatsLastPlayed");
        const editButton = document.getElementById("editPlaytimeBtn");
        if (editButton) editButton.disabled = !configName;
        if (!label || !configName) return;
        try {
          const res = await window.api.getTotalPlaytime(configName);
          if (sanitizeOptionalConfigName(document.getElementById("configList")?.value) !== sanitizeOptionalConfigName(configName)) return;
          const totalMs =
            typeof res === "number" ? res : Number(res?.totalMs || 0);
          const updatedAt =
            typeof res === "object" && res ? Number(res.updatedAt || 0) : 0;
          label.textContent = tUiFmt(
            "achStatsPlaytimeFmt",
            { value: formatPlaytimeLabel(totalMs) },
            `Playtime: ${formatPlaytimeLabel(totalMs)}`,
          );
          if (lastPlayedLabel) {
            lastPlayedLabel.textContent = tUiFmt(
              "achStatsLastPlayedFmt",
              { value: formatLastPlayed(updatedAt) },
              `Last Played: ${formatLastPlayed(updatedAt)}`,
            );
          }
        } catch {
          label.textContent = tUiFmt(
            "achStatsPlaytimeFmt",
            { value: "0m" },
            "Playtime: 0m",
          );
          if (lastPlayedLabel) {
            lastPlayedLabel.textContent = tUiFmt(
              "achStatsLastPlayedFmt",
              { value: "N/A" },
              "Last Played: N/A",
            );
          }
        }
      }

      let playtimeEditOpen = false;
      document.getElementById("editPlaytimeBtn")?.addEventListener("click", async () => {
        const select = document.getElementById("configList"), configName = select?.value;
        if (!configName || playtimeEditOpen) return;
        const button = document.getElementById("editPlaytimeBtn");
        const game = select.selectedOptions[0]?.textContent || configName;
        playtimeEditOpen = true;
        button.disabled = true;
        try {
          const info = await window.api.getTotalPlaytime(configName);
          if (select.value !== configName) return;
          const current = typeof info === "number" ? info : Number(info?.totalMs || 0);
          let value = PlaytimeDuration.formatInput(current);
          while (true) {
            button.disabled = false;
            const result = await showAppTextPrompt({
              title: tUi("playtime.editTitle", "Edit playtime"),
              message: tUiFmt("playtime.editMessage", { game }, 'Enter the total playtime for “{game}” as hours:minutes:seconds (for example, 12:30:00).'),
              inputLabel: tUi("playtime.editTitle", "Edit playtime"),
              inputValue: value, inputPlaceholder: "12:30:00", inputRequired: true,
              okText: tUi("settings-steamApiKeySave", "Save"),
            });
            if (!result.confirmed) return;
            value = result.value;
            const totalMs = PlaytimeDuration.parseInput(value);
            if (totalMs === null) {
              showNotification(tUi("playtime.editInvalid", "Enter a valid hours:minutes:seconds value. Minutes and seconds must be between 0 and 59."), "#f44336");
              continue;
            }
            if (totalMs === Math.floor(current / 1000) * 1000) return;
            button.disabled = true;
            const saved = await window.api.setTotalPlaytime(configName, totalMs);
            if (!saved?.ok) throw new Error("Playtime update failed");
            if (select.value === configName) await updatePlaytimeLabel(configName);
            return;
          }
        } catch {
          showNotification(tUi("playtime.editFailed", "Could not update playtime."), "#f44336");
        } finally {
          playtimeEditOpen = false;
          button.disabled = !select?.value;
        }
      });
