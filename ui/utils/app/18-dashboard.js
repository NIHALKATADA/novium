
      document.addEventListener("mousedown", (event) => {
        if (isListeningForShortcut && event.target !== overlayShortcutBtn) {
          cleanupShortcutRecording();
          restoreSavedShortcutLabel();
        }
        if (
          isListeningForInteractShortcut &&
          event.target !== overlayInteractShortcutBtn
        ) {
          cleanupInteractShortcutRecording();
          restoreSavedInteractShortcutLabel();
        }
      });

      // ==== DASHBOARD / GAMES LIST ====
      function setBackgroundInert(on) {
        const keep = new Set([
          "dashboardOverlay",
          "generationProgressRail",
          "configModal",
          "appSettingsDontHide",
          "titlebar",
          "appConfirmModal",
          "dashboardCollectionsModal",
          "dashboardCollectionCreateModal",
          "bootOnboardingModal",
          "profileRestoreOnboardingModal",
        ]);

        Array.from(document.body.children).forEach((el) => {
          if (!(el instanceof HTMLElement)) return;

          if (keep.has(el.id)) {
            if (el.id === "configModal") {
              setElementModalInert(el, el.classList.contains("hidden"));
              return;
            }
            setElementModalInert(el, false);
            return;
          }

          setElementModalInert(el, on);
        });
      }
      function focusDashboardSearch(selectAll = true) {
        const input = document.getElementById("dashboardSearchInput");
        if (!input) return;
        if (!window.__dashboardOpen) {
          window.openDashboard?.();
          setTimeout(() => focusDashboardSearch(selectAll), 0);
          return;
        }
        input.focus({ preventScroll: true });
        if (selectAll) input.select();
      }
      window.focusDashboardSearch = focusDashboardSearch;

      function refocusDashboard() {
        if (!window.__dashboardOpen) return;
        const dash = document.getElementById("dashboardOverlay");
        if (!dash) return;
        if (window.DashboardNavigation) {
          const details = document.getElementById("dashboardGameDetails");
          if (details && !details.hidden && details.contains(document.activeElement)) return;
          window.DashboardNavigation.focus(window.DashboardNavigation.initial(), { scroll: false });
          return;
        }

        const search = document.getElementById("dashboardSearchInput");
        const grid = document.getElementById("dashboardGrid");
        const collectionsOnly = document
          .getElementById("dashboardBody")
          ?.classList.contains("dashboard-collections-only-home");
        const firstCollection = Array.from(
          dash.querySelectorAll(".dashboard-collection-card"),
        ).find((card) => card.style.display !== "none");
        const activeCard = dash.querySelector(".dash-card.active");
        const firstCard = dash.querySelector(".dash-card");

        const target = collectionsOnly
          ? firstCollection ||
            document.querySelector("#dashboardViewMode summary") ||
            search
          : activeCard || firstCard || grid || search;

        requestAnimationFrame(() => {
          const usable = target?.getClientRects().length ? target : [...dash.querySelectorAll(".dashboard-shelf-card,.dashboard-collection-card")]
            .find(card => card.getClientRects().length) || document.querySelector("#dashboardViewMode summary") || search;
          usable?.focus?.({ preventScroll: true });
        });
      }

      (function () {
        const dashboard = document.getElementById("dashboardOverlay");
        const dashboardPanel = document.getElementById("dashboardPanel");
        const gridEl = document.getElementById("dashboardGrid");
        const btnToggle = document.getElementById("toggleDashboardBtn");
        const btnClose = document.getElementById("closeDashboard");
        const dashboardPlatformFilterSelect = document.getElementById(
          "dashboardPlatformFilter",
        );
        const dashboardCollectionFilter = document.getElementById(
          "dashboardCollectionFilter",
        );
        const dashboardViewModeSelect =
          document.getElementById("dashboardViewMode");
        const dashboardViewModeLabel = document.getElementById(
          "dashboardViewModeLabel",
        );
        const dashboardCardLayoutToggle = document.getElementById(
          "dashboardCardLayoutToggle",
        );
        const dashboardCollectionsHome = document.getElementById(
          "dashboardCollectionsHome",
        );
        const dashboardCollectionCards = document.getElementById(
          "dashboardCollectionCards",
        );
        const dashboardCollectionsHomeCreateBtn = document.getElementById(
          "dashboardCollectionsHomeCreate",
        );
        const dashboardCollectionsHomeManageBtn = document.getElementById(
          "dashboardCollectionsHomeManage",
        );
        const dashboardCreateNewConfigBtn = document.getElementById(
          "dashboardCreateNewConfigBtn",
        );
        const dashboardCollectionBreadcrumb = document.getElementById(
          "dashboardCollectionBreadcrumb",
        );
        const dashboardCollectionBackBtn = document.getElementById(
          "dashboardCollectionBack",
        );
        const dashboardCollectionActiveTitle = document.getElementById(
          "dashboardCollectionActiveTitle",
        );
        const dashboardVisibleCount = document.getElementById(
          "dashboardVisibleCount",
        );
        const dashboardResultsBar = document.getElementById(
          "dashboardResultsBar",
        );
        const dashboardClearFiltersBtn = document.getElementById(
          "dashboardClearFilters",
        );
        const dashboardSelectionBar = document.getElementById(
          "dashboardSelectionBar",
        );
        const dashboardSelectionSummary = document.getElementById(
          "dashboardSelectionSummary",
        );
        const dashboardSelectionIgnoreBtn = document.getElementById(
          "dashboardSelectionIgnore",
        );
        const dashboardSelectionDeleteBtn = document.getElementById(
          "dashboardSelectionDelete",
        );
        const dashboardSelectionClearBtn = document.getElementById(
          "dashboardSelectionClear",
        );
        const dashboardSelectionCollectionBtn = document.getElementById(
          "dashboardSelectionCollection",
        );
        const dashboardContextMenu = document.getElementById(
          "dashboardContextMenu",
        );
        const dashboardMenuRemoveCollectionChoices = document.getElementById(
          "dashboardMenuRemoveCollectionChoices",
        );
        const dashboardMenuLanguages = document.getElementById(
          "dashboardMenuLanguages",
        );
        const dashboardMenuLanguageControl = document.getElementById(
          "dashboardMenuLanguageControl",
        );
        const dashboardMenuLanguageSelect = document.getElementById(
          "dashboardMenuLanguage",
        );
        const dashboardMenuRedownloadCover = document.getElementById(
          "dashboardMenuRedownloadCover",
        );
        const dashboardMenuCoverChoices = document.getElementById(
          "dashboardMenuCoverChoices",
        );
        const dashboardMenuRedownloadPortrait = document.getElementById(
          "dashboardMenuRedownloadPortrait",
        );
        const dashboardMenuRedownloadLandscape = document.getElementById(
          "dashboardMenuRedownloadLandscape",
        );
        const dashboardCollectionsModal = document.getElementById(
          "dashboardCollectionsModal",
        );
        const dashboardCollectionCreateModal = document.getElementById(
          "dashboardCollectionCreateModal",
        );
        const dashboardCollectionCreateForm = document.getElementById(
          "dashboardCollectionCreateForm",
        );
        const dashboardCollectionCreateName = document.getElementById(
          "dashboardCollectionCreateName",
        );
        const dashboardCollectionCreateColor = document.getElementById(
          "dashboardCollectionCreateColor",
        );
        const dashboardCollectionCreatePreview = document.getElementById(
          "dashboardCollectionCreatePreview",
        );
        const dashboardCollectionCreatePreviewImage = document.getElementById(
          "dashboardCollectionCreatePreviewImage",
        );
        const dashboardCollectionCreateRemoveImage = document.getElementById(
          "dashboardCollectionCreateRemoveImage",
        );
        const dashboardCollectionsTitle = document.getElementById(
          "dashboardCollectionsTitle",
        );
        const dashboardCollectionsDescription = document.getElementById(
          "dashboardCollectionsDescription",
        );
        const dashboardCollectionsList = document.getElementById(
          "dashboardCollectionsList",
        );
        const dashboardCollectionsCreateBtn = document.getElementById(
          "dashboardCollectionsCreate",
        );
        const dashboardCollectionsApplyBtn = document.getElementById(
          "dashboardCollectionsApply",
        );
        const dashboardCollectionsCloseBtn = document.getElementById(
          "dashboardCollectionsClose",
        );
        let dashboardContextTarget = null;
        let dashboardMenuIndex = 0;
        window.__dashboardContextMenuOpen = false;
        window.__dashboardContextMenuIgnoreClick = false;
        if (window.__dashboardNeedsRebuild !== true) {
          window.__dashboardNeedsRebuild = false;
        }

        const fileUrl = (p) =>
          p && typeof window.api?.toMediaUrl === "function"
            ? window.api.toMediaUrl(String(p))
            : "";
        const headerFileUrl = (p) => {
          const raw = String(p || "").trim();
          if (!raw) return "";
          if (typeof window.api?.toMediaUrl === "function") {
            return window.api.toMediaUrl(raw);
          }
          return "";
        };
        const fallbackIcon = new URL(
          "./assets/novium-logo.png",
          window.location.href,
        ).toString();
        const LAZY_IMG_PLACEHOLDER =
          "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

        const scheduleIdle =
          typeof window.requestIdleCallback === "function"
            ? window.requestIdleCallback
            : (cb) => setTimeout(cb, 16);

        const runWithConcurrency = async (items, limit, worker) => {
          const list = Array.isArray(items) ? items : [];
          const max = Math.max(
            1,
            Math.min(Number(limit) || 1, list.length || 1),
          );
          const results = new Array(list.length);
          let nextIndex = 0;

          const runOne = async () => {
            for (;;) {
              const idx = nextIndex++;
              if (idx >= list.length) return;
              try {
                const value = await worker(list[idx], idx);
                results[idx] = { status: "fulfilled", value };
              } catch (err) {
                results[idx] = { status: "rejected", reason: err };
              }
            }
          };

          const workers = Array.from({ length: max }, () => runOne());
          await Promise.all(workers);
          return results;
        };

        const runWithBatching = async (items, batchSize, limit, worker) => {
          const list = Array.isArray(items) ? items : [];
          const size = Math.max(1, Number(batchSize) || 1);
          const out = [];
          for (let i = 0; i < list.length; i += size) {
            const batch = list.slice(i, i + size);
            const batchResults = await runWithConcurrency(batch, limit, worker);
            out.push(...batchResults);
            if (i + size < list.length && DASH_DETAIL_BATCH_PAUSE_MS > 0) {
              await new Promise((resolve) =>
                setTimeout(resolve, DASH_DETAIL_BATCH_PAUSE_MS),
              );
            }
          }
          return out;
        };

        const DASH_PROGRESS_PREFIX = "dashboard:lastProgress:";
        const dashboardConfigCache = new Map();
        const dashboardImageCache = new Map();
        const dashboardSummaryCache = new Map();
        let dashboardSummaryLoadPromise = null;
        let dashboardSummaryBootstrapPromise = null;
        let dashboardSummaryBootstrapped = false;
        const dashboardSummaryPendingWrites = new Map();
        let dashboardSummaryWriteTimer = null;
        const dashboardSummaryConfigRevisions = new Map();
        const dashboardSummaryPlatformRevisions = new Map();
        const dashboardSummaryValidationQueue = new Map();
        let dashboardValidationKickTimer = null;
        let dashboardLazyObserver = null;
        const IMG_CACHE_PREFIX = "dashboard:lastImage:";
        const DASH_PLATFORM_FILTER_STORE = "dashFilter:platform";
        const DASH_COLLECTION_FILTER_STORE = "dashFilter:collection";
        const DASH_VIEW_MODE_STORE = "dashView:mode";
        const DASH_VIEW_SECTIONS_STORE = "dashView:sections";
        const DASH_COLLECTION_NAME_SORT_STORE = "dashSort:collectionName";
        const DASH_SORT_PRIORITY_DEFAULT = ["lastPlayed", "updated", "progress", "name", "added"];
        const dashboardUiState = window.api?.getDashboardUiState?.() || {};
        const durableDashboardUiState = { ...dashboardUiState };
        const dashboardUiStorageKeys = {
          viewMode: DASH_VIEW_MODE_STORE,
          viewSections: DASH_VIEW_SECTIONS_STORE,
          collectionFilter: DASH_COLLECTION_FILTER_STORE,
          collectionNameSort: DASH_COLLECTION_NAME_SORT_STORE,
          platformFilter: DASH_PLATFORM_FILTER_STORE,
          nameSort: "dashSort:name",
          progressSort: "dashSort:progress",
          updatedSort: "dashSort:updated",
          lastPlayedSort: "dashSort:lastPlayed",
          addedSort: "dashSort:added",
          sortPriority: "dashSort:priority",
        };
        const isValidDashboardSetting = (field, value) => {
          if (typeof value !== "string") return false;
          if (field === "sortPriority") {
            const keys = value.split(",");
            return (keys.length === DASH_SORT_PRIORITY_DEFAULT.length || (keys.length === 4 && !keys.includes("added"))) &&
              new Set(keys).size === keys.length &&
              keys.every((key) => DASH_SORT_PRIORITY_DEFAULT.includes(key));
          }
          if (field === "viewMode") {
            return ["both", "configs", "collections"].includes(value);
          }
          if (field === "viewSections") return window.DashboardViewSettings.valid(value);
          if (field.endsWith("Sort")) {
            return ["off", "asc", "desc"].includes(value);
          }
          if (field === "platformFilter")
            return /^[a-z0-9-]{1,64}$/.test(value);
          return (
            field === "collectionFilter" &&
            value.length > 0 &&
            value.length <= 256
          );
        };
        const legacyDashboardUiState = {};
        for (const [field, storageKey] of Object.entries(
          dashboardUiStorageKeys,
        )) {
          const value = dashboardUiState[field];
          if (isValidDashboardSetting(field, value)) {
            localStorage.setItem(storageKey, value);
          } else {
            delete dashboardUiState[field];
            delete durableDashboardUiState[field];
            const legacyValue = localStorage.getItem(storageKey);
            if (isValidDashboardSetting(field, legacyValue)) {
              legacyDashboardUiState[field] = legacyValue;
            }
          }
        }
        if (Object.keys(legacyDashboardUiState).length) {
          try {
            if (window.api?.saveDashboardUiState?.(legacyDashboardUiState)) {
              Object.assign(dashboardUiState, legacyDashboardUiState);
              Object.assign(durableDashboardUiState, legacyDashboardUiState);
            }
          } catch (error) {
            console.warn("Failed to migrate Dashboard settings:", error);
          }
        }
        const getDashboardSetting = (field, storageKey) =>
          dashboardUiState[field] ?? localStorage.getItem(storageKey);
        const saveDashboardSettings = (patch, options = {}) => {
          const trackUserTouch = options?.auto !== true;
          for (const [field, value] of Object.entries(patch)) {
            localStorage.setItem(dashboardUiStorageKeys[field], value);
            dashboardUiState[field] = value;
            if (trackUserTouch && typeof window.__dashboardUiTouchedFields?.add === "function") {
              window.__dashboardUiTouchedFields.add(field);
            }
          }
          if (options?.auto === true && window.api?.isBootInitPending?.()) return;
          if (Object.entries(patch).every(([field, value]) => durableDashboardUiState[field] === value)) return;
          try {
            if (
              window.api?.saveDashboardUiState?.(patch) === true
            ) {
              Object.assign(durableDashboardUiState, patch);
            } else {
              console.warn("Failed to persist Dashboard settings:", Object.keys(patch));
            }
          } catch (error) {
            console.warn("Failed to persist Dashboard settings:", Object.keys(patch), error);
          }
        };
        const saveDashboardSetting = (field, _storageKey, value, options = {}) =>
          saveDashboardSettings({ [field]: value }, options);
        window.__dashboardUiTouchedFields = new Set();
        window.addEventListener("novium:boot-init", (event) => {
          const detail = event?.detail || {};
          const incomingUi =
            detail.dashboardUiState && typeof detail.dashboardUiState === "object"
              ? detail.dashboardUiState
              : null;
          let uiChanged = false;
          if (incomingUi) {
            for (const [field, storageKey] of Object.entries(dashboardUiStorageKeys)) {
              if (window.__dashboardUiTouchedFields.has(field)) continue;
              const value = incomingUi[field];
              if (isValidDashboardSetting(field, value) && dashboardUiState[field] !== value) {
                dashboardUiState[field] = value;
                durableDashboardUiState[field] = value;
                localStorage.setItem(storageKey, value);
                uiChanged = true;
              }
            }
          }
          if (detail.preferences && typeof detail.preferences === "object") {
            window.__preferencesCache = { ...(window.__preferencesCache || {}), ...detail.preferences };
            window.DashboardExperience?.hydrate?.(detail.preferences);
            if (typeof applyDashboard3dEffects === "function") {
              applyDashboard3dEffects(detail.preferences.dashboard3dEffects);
            }
          }
          if (uiChanged) {
            try { updateDashboardViewModeUi?.(); } catch {}
            try { updateDashboardCollectionFilterUi?.(); } catch {}
            try { updateSortIconsUI?.(); } catch {}
            try {
              if (window.__dashboardOpen) {
                requestDashboardSortAndFilter({ preserveScroll: true, reason: "boot-init-sync" });
              }
            } catch {}
          }
        });
        const DASH_DETAIL_CONCURRENCY = 3;
        const DASH_DETAIL_BATCH_SIZE = 24;
        const DASH_DETAIL_BATCH_PAUSE_MS = 25;
        const DASH_BOOT_IMG_BATCH = 10;
        const DASH_COVER_ENSURE_CONCURRENCY = 2;
        const dashboardSelection = new Set();
        let dashboardPlatformFilterOptions = ["all"];
        let dashboardPlatformOptionsReady = false;
        let dashboardCollections = [];
        let dashboardCollectionsLoaded = false;
        let dashboardCollectionsInitialLoad = null;
        let dashboardCollectionKeys = new Map();
        let dashboardCollectionsModalMode = "manage";
        let dashboardCollectionsModalGames = [];
        let dashboardCollectionsLastFocus = null;
        let dashboardCollectionCreateLastFocus = null;
        let dashboardCollectionCreateImagePath = "";
        let dashboardCollectionCreateImageRequest = 0;
        let dashboardCollectionCreateBusy = false;

        const normalizeDashboardCollectionPlatform = (value) =>
          String(value || "unknown")
            .trim()
            .toLowerCase() || "unknown";

        const makeDashboardCollectionGameKey = (value = {}) => {
          const configName = String(
            value.configName || value.name || value?.dataset?.name || "",
          ).trim();
          if (!configName) return "";
          const appid = String(value.appid || value?.dataset?.appid || "")
            .trim()
            .toLowerCase();
          const platform = normalizeDashboardCollectionPlatform(
            value.platform || value?.dataset?.platform,
          );
          return `${platform}::${appid}::${configName.toLocaleLowerCase("en-US")}`;
        };

        const rebuildDashboardCollectionKeys = () => {
          dashboardCollectionKeys = new Map(
            dashboardCollections.map((collection) => [
              collection.id,
              new Set(
                (Array.isArray(collection.games) ? collection.games : [])
                  .map(makeDashboardCollectionGameKey)
                  .filter(Boolean),
              ),
            ]),
          );
        };

        const getDashboardCollectionFilter = () => {
          const requested =
            getDashboardSetting(
              "collectionFilter",
              DASH_COLLECTION_FILTER_STORE,
            ) || "all";
          return requested === "all" ||
            dashboardCollections.some((entry) => entry.id === requested)
            ? requested
            : "all";
        };

        const isDashboardCardInActiveCollection = (
          card,
          collectionId = getDashboardCollectionFilter(),
        ) => {
          if (collectionId === "all") return true;
          return (
            dashboardCollectionKeys
              .get(collectionId)
              ?.has(makeDashboardCollectionGameKey(card)) === true
          );
        };
        const dashImgQueue = [];
        const dashImgQueued = new Set();
        let dashImgFlushScheduled = false;
        const dashboardCoverEnsureQueue = [];
        const dashboardCoverEnsureState = new Map();
        const dashboardHeaderRefreshTokens = new WeakMap();
        let dashboardCoverEnsureRunning = 0;
        let detailJobsSeedReady = window.__bootManualSeedComplete === true;
        const detailJobsSeedWaiters = [];

        const normalizeDashboardProgress = (raw = null) => {
          if (!raw || typeof raw !== "object") return null;
          const total = Math.max(0, Math.floor(Number(raw.total) || 0));
          const unlocked = Math.max(
            0,
            Math.min(
              total || Number.MAX_SAFE_INTEGER,
              Math.floor(Number(raw.unlocked) || 0),
            ),
          );
          const pct = Math.max(
            0,
            Math.min(
              100,
              Number.isFinite(Number(raw.pct))
                ? Number(raw.pct)
                : total > 0
                  ? Math.round((unlocked / total) * 100)
                  : 0,
            ),
          );
          return {
            pct,
            unlocked,
            total,
            updated: Math.max(0, Number(raw.updated) || 0),
            observedAt: Math.max(0, Number(raw.observedAt) || 0),
          };
        };

        const normalizeDashboardSummaryEntry = (raw = null) => {
          const progress = normalizeDashboardProgress(raw);
          if (!progress) return null;
          return {
            ...progress,
            platform: raw?.platform ? String(raw.platform) : null,
            appid: raw?.appid != null ? String(raw.appid) : null,
            verified: raw?.verified === true,
            source: String(raw?.source || ""),
          };
        };

        const getDashboardSummaryConfigRevision = (configName) =>
          Number(
            dashboardSummaryConfigRevisions.get(String(configName || "")),
          ) || 0;

        const bumpDashboardSummaryConfigRevision = (configName) => {
          const name = String(configName || "").trim();
          if (!name) return 0;
          const next = getDashboardSummaryConfigRevision(name) + 1;
          dashboardSummaryConfigRevisions.set(name, next);
          return next;
        };

        const getDashboardSummaryPlatformRevision = (platform) =>
          Number(
            dashboardSummaryPlatformRevisions.get(
              String(platform || "")
                .trim()
                .toLowerCase(),
            ),
          ) || 0;

        const bumpDashboardSummaryPlatformRevision = (platform) => {
          const key = String(platform || "")
            .trim()
            .toLowerCase();
          if (!key) return 0;
          const next = getDashboardSummaryPlatformRevision(key) + 1;
          dashboardSummaryPlatformRevisions.set(key, next);
          return next;
        };
        window.bumpDashboardSummaryPlatformRevision =
          bumpDashboardSummaryPlatformRevision;

        const beginDashboardSummaryObservation = (configName, platform) => ({
          observedAt: Date.now(),
          configRevision: getDashboardSummaryConfigRevision(configName),
          platformRevision: getDashboardSummaryPlatformRevision(platform),
        });

        const queueDashboardSummaryValidation = (configName, options = {}) => {
          const name = String(configName || "").trim();
          if (!name) return false;
          const previous = dashboardSummaryValidationQueue.get(name);
          dashboardSummaryValidationQueue.set(name, {
            clearSchema:
              options?.clearSchema === true || previous?.clearSchema === true,
            attempts:
              options?.resetAttempts === false
                ? Math.max(0, Number(previous?.attempts) || 0)
                : 0,
            nextAttemptAt:
              options?.resetAttempts === false
                ? Math.max(0, Number(previous?.nextAttemptAt) || 0)
                : 0,
          });
          return true;
        };

        const completeDashboardSummaryValidation = (configName) => {
          const name = String(configName || "").trim();
          if (!name) return false;
          return dashboardSummaryValidationQueue.delete(name);
        };

        const applyDashboardSummarySnapshot = (
          payload = {},
          replace = false,
        ) => {
          const entries = payload?.entries;
          if (!entries || typeof entries !== "object") return;
          if (replace) dashboardSummaryCache.clear();
          for (const [name, rawEntry] of Object.entries(entries)) {
            const entry = normalizeDashboardSummaryEntry(rawEntry);
            if (!entry) continue;
            dashboardSummaryCache.set(name, entry);
            if (entry.verified === true) {
              completeDashboardSummaryValidation(name);
            } else {
              queueDashboardSummaryValidation(name, { clearSchema: true });
            }
          }
          // A forced snapshot can race the small renderer write debounce. Keep
          // newer in-flight calculations visible until the main process stores
          // and broadcasts them.
          for (const [name, pendingEntry] of dashboardSummaryPendingWrites) {
            const storedEntry = dashboardSummaryCache.get(name);
            if (
              !storedEntry ||
              Number(pendingEntry?.observedAt || 0) >
                Number(storedEntry?.observedAt || 0)
            ) {
              dashboardSummaryCache.set(name, pendingEntry);
            } else {
              dashboardSummaryPendingWrites.delete(name);
            }
          }
        };

        const loadDashboardSummarySnapshot = async (force = false) => {
          if (!force && dashboardSummaryLoadPromise) {
            return dashboardSummaryLoadPromise;
          }
          dashboardSummaryLoadPromise = Promise.resolve()
            .then(() => window.api?.loadDashboardSummary?.())
            .then((payload) => {
              if (payload?.ok !== false) {
                applyDashboardSummarySnapshot(payload, true);
              }
              return payload || { entries: {} };
            })
            .catch(() => ({ ok: false, entries: {} }))
            .finally(() => {
              dashboardSummaryLoadPromise = null;
            });
          return dashboardSummaryLoadPromise;
        };

        const collectDashboardLocalStorageEntries = (items = []) => {
          const entries = {};
          for (const item of Array.isArray(items) ? items : []) {
            const name = String(item?.name || "").trim();
            if (!name) continue;
            let stored = null;
            try {
              stored = JSON.parse(
                localStorage.getItem(DASH_PROGRESS_PREFIX + name) || "null",
              );
            } catch {
              stored = null;
            }
            const progress = normalizeDashboardProgress(stored);
            if (!progress) continue;
            entries[name] = {
              ...progress,
              platform: item?.platform || null,
              appid: item?.appid != null ? String(item.appid) : null,
              verified: false,
              source: "localStorage-migration",
            };
          }
          return entries;
        };

        const ensureDashboardSummaryReady = async (items = []) => {
          const snapshot = await loadDashboardSummarySnapshot();
          if (dashboardSummaryBootstrapped) return;
          if (dashboardSummaryBootstrapPromise) {
            await dashboardSummaryBootstrapPromise;
            return;
          }
          const localEntries = collectDashboardLocalStorageEntries(items);
          if (snapshot?.ok !== false && Object.keys(localEntries).length === 0) {
            dashboardSummaryBootstrapped = true;
            return;
          }
          dashboardSummaryBootstrapPromise = Promise.resolve()
            .then(() => window.api?.bootstrapDashboardSummary?.(localEntries))
            .then((payload) => {
              if (payload?.ok !== false) applyDashboardSummarySnapshot(payload);
            })
            .catch(() => {})
            .finally(() => {
              dashboardSummaryBootstrapped = true;
              dashboardSummaryBootstrapPromise = null;
            });
          await dashboardSummaryBootstrapPromise;
        };

        const flushDashboardSummaryWrites = () => {
          dashboardSummaryWriteTimer = null;
          if (!dashboardSummaryPendingWrites.size) return;
          const entries = Object.fromEntries(dashboardSummaryPendingWrites);
          dashboardSummaryPendingWrites.clear();
          window.api
            ?.saveDashboardSummaryEntries?.(entries)
            ?.then?.((payload) => {
              if (payload?.ok !== false && payload?.entries) {
                applyDashboardSummarySnapshot({ entries: payload.entries });
              }
            })
            ?.catch?.(() => {});
        };

        const queueDashboardSummaryWrite = (
          configName,
          progress,
          meta = {},
        ) => {
          const name = String(configName || "").trim();
          const normalized = normalizeDashboardProgress(progress);
          // computeCardProgress intentionally falls back to an all-zero value
          // on read errors. Do not persist that fallback as authoritative.
          if (!name || !normalized || normalized.total <= 0) return false;
          if (
            meta?.configRevision != null &&
            Number(meta.configRevision) !==
              getDashboardSummaryConfigRevision(name)
          ) {
            return false;
          }
          if (
            meta?.platformRevision != null &&
            Number(meta.platformRevision) !==
              getDashboardSummaryPlatformRevision(meta?.platform)
          ) {
            return false;
          }
          const entry = {
            ...normalized,
            platform: meta?.platform || null,
            appid: meta?.appid != null ? String(meta.appid) : null,
            observedAt: Math.max(0, Number(meta?.observedAt) || Date.now()),
            verified: true,
            source: "dashboard-compute",
          };
          dashboardSummaryCache.set(name, entry);
          dashboardSummaryPendingWrites.set(name, entry);
          if (dashboardSummaryWriteTimer)
            clearTimeout(dashboardSummaryWriteTimer);
          dashboardSummaryWriteTimer = setTimeout(
            flushDashboardSummaryWrites,
            250,
          );
          return true;
        };

        function updateDashboardCardProgressCount(card, unlocked, total) {
          const value = card?.querySelector(".dash-stats-progress");
          if (value) value.textContent = `${Math.max(0, Math.trunc(Number(unlocked) || 0))}/${Math.max(0, Math.trunc(Number(total) || 0))}`;
        }

        const applyDashboardSummaryEntryToCard = (configName, rawEntry) => {
          const entry = normalizeDashboardSummaryEntry(rawEntry);
          if (!entry) return false;
          const name = String(configName || "").trim();
          if (!name) return false;
          dashboardSummaryCache.set(name, entry);
          if (entry.verified === true) {
            completeDashboardSummaryValidation(name);
          } else {
            queueDashboardSummaryValidation(name, { clearSchema: true });
          }
          try {
            localStorage.setItem(
              DASH_PROGRESS_PREFIX + name,
              JSON.stringify(normalizeDashboardProgress(entry)),
            );
          } catch {}
          const card = gridEl?.querySelector(
            `.dash-card[data-name="${CSS.escape(name)}"]`,
          );
          if (!card) return false;
          const bar = card.querySelector(".dash-progressbar > span");
          const pill = card.querySelector(".dash-progresspill");
          const prevUnlocked = card.dataset.unlocked;
          const prevTotal = card.dataset.total;
          const prevPct = card.dataset.pct;
          if (bar) bar.style.width = `${entry.pct}%`;
          if (pill) {
            pill.textContent = tUiFmt(
              "dashboardCompletePct",
              { pct: entry.pct },
              `${entry.pct}% Complete`,
            );
            pill.title = entry.total
              ? `Unlocked ${entry.unlocked} / ${entry.total}`
              : "No achievements found";
          }
          card.dataset.pct = String(entry.pct);
          card.dataset.unlocked = String(entry.unlocked);
          card.dataset.total = String(entry.total);
          card.dataset.updated = String(entry.updated || 0);
          updateDashboardCardProgressCount(card, entry.unlocked, entry.total);
          return (
            prevUnlocked !== card.dataset.unlocked ||
            prevTotal !== card.dataset.total ||
            prevPct !== card.dataset.pct
          );
        };

        const refreshDashboardCardsFromSummary = async (
          reason,
          options = {},
        ) => {
          const snapshot = options?.skipLoad
            ? options?.snapshot
            : await loadDashboardSummarySnapshot(true);
          if (snapshot?.ok === false) return false;
          if (!window.__dashboardOpen) {
            window.__dashboardNeedsRebuild = true;
            return false;
          }
          let changedVisibleCard = false;
          for (const [name, entry] of dashboardSummaryCache) {
            if (entry?.verified !== true) continue;
            if (applyDashboardSummaryEntryToCard(name, entry)) {
              changedVisibleCard = true;
            }
          }
          // A new or invalidated entry may not yet be represented by a verified
          // summary row. Queue only those missing cards for the existing
          // bounded poller instead of forcing one synchronous full pass.
          for (const card of Array.from(
            gridEl?.querySelectorAll(".dash-card") || [],
          )) {
            const name = String(card.getAttribute("data-name") || "").trim();
            if (!name) continue;
            const entry = dashboardSummaryCache.get(name);
            if (entry?.verified === true) continue;
            queueDashboardSummaryValidation(name, {
              resetAttempts: false,
            });
          }
          if (dashboardSummaryValidationQueue.size) {
            scheduleDashboardValidationPoll(0);
          }
          if (changedVisibleCard) {
            requestDashboardSortAndFilter({
              reason: reason || "dashboard-summary-refresh",
            });
          }
          return changedVisibleCard;
        };

        const refreshDashboardCardsTargeted = async (configNames, reason) => {
          const names = Array.from(
            new Set(
              (Array.isArray(configNames) ? configNames : [configNames])
                .map((name) => String(name || "").trim())
                .filter(Boolean),
            ),
          );
          if (!names.length) return false;
          if (!window.__dashboardOpen) {
            window.__dashboardNeedsRebuild = true;
            return false;
          }
          let changedVisibleCard = false;
          let processed = 0;
          for (const name of names) {
            try {
              const refreshed = await refreshDashboardCardProgress(name, {
                skipSort: true,
                reason: reason || "dashboard-targeted-refresh",
              });
              if (refreshed) {
                completeDashboardSummaryValidation(name);
                changedVisibleCard = true;
              } else {
                queueDashboardSummaryValidation(name, {
                  resetAttempts: false,
                });
              }
            } catch {
              queueDashboardSummaryValidation(name, {
                resetAttempts: false,
              });
            }
            processed += 1;
            if (processed % 20 === 0) {
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          }
          if (dashboardSummaryValidationQueue.size) {
            scheduleDashboardValidationPoll(0);
          }
          if (changedVisibleCard) {
            requestDashboardSortAndFilter({
              reason: reason || "dashboard-targeted-refresh",
            });
          }
          return changedVisibleCard;
        };

        window.api?.on?.("dashboard:summary-updated", (payload = {}) => {
          let changedVisibleCard = false;
          let hasInvalidatedNames = false;
          for (const [name, rawEntry] of Object.entries(
            payload?.entries || {},
          )) {
            const entry = normalizeDashboardSummaryEntry(rawEntry);
            if (!entry) continue;
            if (entry.verified !== true) {
              bumpDashboardSummaryConfigRevision(name);
            }
            const pendingEntry = dashboardSummaryPendingWrites.get(name);
            if (
              pendingEntry &&
              Number(pendingEntry.observedAt || 0) >
                Number(entry.observedAt || 0)
            ) {
              continue;
            }
            dashboardSummaryPendingWrites.delete(name);
            if (applyDashboardSummaryEntryToCard(name, entry)) {
              changedVisibleCard = true;
            }
            if (entry.verified !== true) hasInvalidatedNames = true;
          }
          for (const rawName of Array.isArray(payload?.removed)
            ? payload.removed
            : []) {
            const name = String(rawName || "").trim();
            bumpDashboardSummaryConfigRevision(name);
            dashboardSummaryCache.delete(name);
            dashboardSummaryPendingWrites.delete(name);
            completeDashboardSummaryValidation(name);
            try {
              localStorage.removeItem(DASH_PROGRESS_PREFIX + name);
            } catch {}
          }
          if (changedVisibleCard && window.__dashboardOpen) {
            refreshDashboardHeaderCountsFromGrid();
            requestDashboardSortAndFilter({
              reason: "dashboard-summary-updated",
            });
          }
          if (hasInvalidatedNames && window.__dashboardOpen) {
            scheduleDashboardValidationPoll(0);
          }
        });

        const resolveDetailJobsSeedWaiters = () => {
          while (detailJobsSeedWaiters.length) {
            const resolve = detailJobsSeedWaiters.shift();
            try {
              resolve?.();
            } catch {}
          }
        };

        window.__onBootManualSeedComplete = () => {
          if (detailJobsSeedReady) return;
          detailJobsSeedReady = true;
          resolveDetailJobsSeedWaiters();
        };

        const waitForDetailJobsSeedReady = async () => {
          if (detailJobsSeedReady || window.__bootManualSeedComplete === true) {
            detailJobsSeedReady = true;
            return;
          }
          await new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              const idx = detailJobsSeedWaiters.indexOf(finish);
              if (idx >= 0) detailJobsSeedWaiters.splice(idx, 1);
              resolve();
            };
            detailJobsSeedWaiters.push(finish);
          });
          if (window.__bootManualSeedComplete === true) {
            detailJobsSeedReady = true;
          }
        };

        const isDashboardBooting = () =>
          document.body.classList.contains("booting") ||
          window.__bootDone !== true;

        const loadedDashImgs = new Set();
        let dashboardEvictObserver = null;
        const DASH_IMG_EVICT_THRESHOLD = 24;

        const ensureEvictObserver = () => {
          if (dashboardEvictObserver) return dashboardEvictObserver;
          if ("IntersectionObserver" in window) {
            dashboardEvictObserver = new IntersectionObserver(
              (entries) => {
                if (loadedDashImgs.size <= DASH_IMG_EVICT_THRESHOLD) return;
                for (const entry of entries) {
                  if (entry.isIntersecting) continue;
                  const img = entry.target;
                  if (!img || !img.isConnected) {
                    loadedDashImgs.delete(img);
                    dashboardEvictObserver.unobserve(img);
                    continue;
                  }
                  if (loadedDashImgs.size <= DASH_IMG_EVICT_THRESHOLD) break;
                  const curSrc = img.getAttribute("src") || "";
                  if (curSrc && curSrc !== LAZY_IMG_PLACEHOLDER && img.dataset.src) {
                    img.src = LAZY_IMG_PLACEHOLDER;
                    loadedDashImgs.delete(img);
                    dashboardEvictObserver.unobserve(img);
                    ensureLazyObserver().observe(img);
                  }
                }
              },
              { rootMargin: "900px 0px" },
            );
          } else {
            dashboardEvictObserver = { observe() {}, unobserve() {} };
          }
          return dashboardEvictObserver;
        };

        const queueDashboardImageLoad = (img, src) => {
          if (!img || !src) return;
          if (img.dataset.src !== src) return;
          const nextSrc = src;
          if (!isDashboardBooting()) {
            if (img.src === nextSrc) return;
            img.src = nextSrc;
            if (nextSrc !== LAZY_IMG_PLACEHOLDER && nextSrc !== fallbackIcon) {
              loadedDashImgs.add(img);
              ensureEvictObserver().observe(img);
            }
            return;
          }
          if (dashImgQueued.has(img)) return;
          dashImgQueued.add(img);
          dashImgQueue.push(img);
          if (!dashImgFlushScheduled) {
            dashImgFlushScheduled = true;
            requestAnimationFrame(flushDashboardImageQueue);
          }
        };

        const flushDashboardImageQueue = (force = false) => {
          dashImgFlushScheduled = false;
          let count = 0;
          while (count < DASH_BOOT_IMG_BATCH && dashImgQueue.length) {
            const img = dashImgQueue.shift();
            dashImgQueued.delete(img);
            const src = img?.dataset?.src;
            if (src) {
              img.src = src;
              if (src !== LAZY_IMG_PLACEHOLDER && src !== fallbackIcon) {
                loadedDashImgs.add(img);
                ensureEvictObserver().observe(img);
              }
            }
            count += 1;
          }
          if (dashImgQueue.length && (force || isDashboardBooting())) {
            dashImgFlushScheduled = true;
            requestAnimationFrame(() => flushDashboardImageQueue(force));
          }
        };

        const drainDashboardImageQueue = () => {
          if (!dashImgQueue.length) return;
          if (dashImgFlushScheduled) return;
          dashImgFlushScheduled = true;
          requestAnimationFrame(() => flushDashboardImageQueue(true));
        };
        window.__drainDashboardImageQueue = drainDashboardImageQueue;

        const ensureLazyObserver = () => {
          if (dashboardLazyObserver) return dashboardLazyObserver;

          if ("IntersectionObserver" in window) {
            dashboardLazyObserver = new IntersectionObserver(
              (entries) => {
                for (const entry of entries) {
                  if (!entry.isIntersecting) continue;
                  const img = entry.target;
                  dashboardLazyObserver.unobserve(img);
                  const card = img?.closest?.(".dash-card") || null;
                  const src = img.dataset.src;
                  if (src) {
                    if (!isDashboardBooting()) {
                      queueDashboardImageLoad(img, src);
                    } else {
                      scheduleIdle(() => queueDashboardImageLoad(img, src));
                    }
                  }
                  scheduleIdle(() => queueDashboardCoverEnsureForCard(card));
                }
              },
              { rootMargin: "240px" },
            );
          } else {
            dashboardLazyObserver = {
              observe(img) {
                scheduleIdle(() => {
                  const src = img.dataset?.src;
                  if (src) queueDashboardImageLoad(img, src);
                  const card = img?.closest?.(".dash-card") || null;
                  queueDashboardCoverEnsureForCard(card);
                });
              },
              unobserve() {},
            };
          }
          return dashboardLazyObserver;
        };

        async function getConfigCached(name) {
          if (dashboardConfigCache.has(name))
            return dashboardConfigCache.get(name);
          try {
            const cfg = await window.api.getConfigByName(name);
            dashboardConfigCache.set(name, cfg);
            return cfg;
          } catch {
            dashboardConfigCache.set(name, null);
            return null;
          }
        }

        const normalizeDashboardImagePlatform = (value) =>
          String(value || "")
            .trim()
            .toLowerCase();

        const makeDashboardImageCacheKey = (appid, platform) => {
          const id = String(appid || "").trim();
          if (!id) return "";
          return `${id}::${normalizeDashboardImagePlatform(platform)}`;
        };

        const makeDashboardCoverEnsureKey = (appid, platform) =>
          makeDashboardImageCacheKey(appid, platform);

        const clearDashboardCoverEnsureState = (appid, platformHint = null) => {
          const id = String(appid || "").trim();
          if (!id) return;
          const hintedPlatform = normalizeDashboardImagePlatform(platformHint);
          if (hintedPlatform) {
            dashboardCoverEnsureState.delete(
              makeDashboardCoverEnsureKey(id, hintedPlatform),
            );
            return;
          }
          const prefix = `${id}::`;
          for (const key of Array.from(dashboardCoverEnsureState.keys())) {
            if (key === id || key.startsWith(prefix)) {
              dashboardCoverEnsureState.delete(key);
            }
          }
        };

        const clearDashboardImageCacheByAppId = (appid) => {
          const id = String(appid || "").trim();
          if (!id) return;
          const prefix = `${id}::`;
          for (const key of Array.from(dashboardImageCache.keys())) {
            if (key === id || key.startsWith(prefix)) {
              dashboardImageCache.delete(key);
            }
          }
        };

        const withDashboardImageMtime = (src, mtimeMs) => {
          if (!src || !mtimeMs || !/^(?:file:|achmedia:|https?:\/\/achmedia\.localhost\/)/i.test(src)) return src;
          const url = new URL(src);
          url.searchParams.set("_m", String(mtimeMs));
          return url.href;
        };

        const withDashThumbWidth = (src, variant = "portrait") => {
          const safeSrc = String(src || "").trim();
          if (!safeSrc || safeSrc === fallbackIcon) return safeSrc;
          const maxW = variant === "landscape" ? 440 : 256;
          return window.api?.withMediaWidth?.(safeSrc, maxW) || safeSrc;
        };

        const resolveDashboardPortraitSrc = async (appid, platform, configName = "") => {
          const meta = await window.api.checkLocalGameImageMeta(appid, platform, configName);
          if (!meta?.path) return null;
          if (meta.custom) {
            const customSrc = (await window.__resolveRenderableCustomCoverSrc?.(meta.path, {
              mtimeMs: meta.mtimeMs,
            })) || null;
            return customSrc ? withDashThumbWidth(customSrc, "portrait") : null;
          }
          return withDashThumbWidth(withDashboardImageMtime(fileUrl(meta.path), meta.mtimeMs), "portrait");
        };

        const dashboardPortraitRefreshTokens = new WeakMap();
        const beginDashboardPortraitRefresh = (img) => {
          if (!img) return () => false;
          const token = (dashboardPortraitRefreshTokens.get(img) || 0) + 1;
          dashboardPortraitRefreshTokens.set(img, token);
          return () => img.isConnected && dashboardPortraitRefreshTokens.get(img) === token;
        };
        const dashboardLandscapeRecoveryAttempts = new WeakMap();
        let dashboardImageCacheBustSeq = 0;
        const withDashboardImageCacheBuster = (src) => {
          const safeSrc = String(src || "").trim();
          if (!safeSrc || safeSrc === fallbackIcon || /^data:/i.test(safeSrc)) {
            return safeSrc;
          }
          const baseSrc = safeSrc.replace(/[?&]_=dash-[^&#]*/g, "");
          dashboardImageCacheBustSeq += 1;
          const token = `dash-${Date.now()}-${dashboardImageCacheBustSeq}`;
          return `${baseSrc}${baseSrc.includes("?") ? "&" : "?"}_=${token}`;
        };

        const applyDashboardCardImage = (img, src, options = {}) => {
          if (!img || !src) return;
          const forceReload = options?.forceReload === true;
          const variant =
            options?.variant === "landscape" ? "landscape" : "portrait";
          const sizedSrc = withDashThumbWidth(src, variant);
          const nextSrc =
            forceReload && /^(?:file:|achmedia:|https?:\/\/achmedia\.localhost\/)/i.test(String(sizedSrc || ""))
              ? withDashboardImageCacheBuster(sizedSrc)
              : sizedSrc;
          if (variant === "landscape") {
            img.dataset.landscapeSrc = nextSrc;
          } else {
            img.dataset.portraitSrc = nextSrc;
          }
          const useLandscape =
            dashboardPanel?.dataset?.cardLayout === "landscape";
          const activeSrc = useLandscape
            ? img.dataset.landscapeSrc || fallbackIcon
            : img.dataset.portraitSrc || nextSrc;
          const previousSrc = img.dataset.src || "";
          img.dataset.activeVariant = useLandscape ? "landscape" : "portrait";
          img.dataset.src = activeSrc;
          const card = img.closest(".dash-card");
          if (
            (previousSrc !== activeSrc || forceReload) &&
            (forceReload || card?.dataset?.platform === "kytyps5")
          ) {
            try {
              window.api?.logCoverEvent?.("info", "dashboard:image:source-applied", {
                configName: card?.dataset?.name || "",
                appid: card?.dataset?.appid || "",
                platform: card?.dataset?.platform || "",
                variant,
                activeVariant: img.dataset.activeVariant,
                source: nextSrc,
                activeSource: activeSrc,
                connected: img.isConnected,
                bootDeferred: isDashboardBooting(),
              });
            } catch {}
          }
          const alreadyLoadedRealSrc =
            img.src &&
            img.src !== LAZY_IMG_PLACEHOLDER &&
            img.src !== fallbackIcon;
          if (!isDashboardBooting() && (forceReload || alreadyLoadedRealSrc)) {
            if (!forceReload && img.src === activeSrc) return;
            img.src = activeSrc;
          } else {
            ensureLazyObserver().observe(img);
          }
        };

        const syncDashboardCardImageVariant = (img) => {
          if (!img) return;
          const useLandscape =
            dashboardPanel?.dataset?.cardLayout === "landscape";
          const src = useLandscape
            ? img.dataset.landscapeSrc || fallbackIcon
            : img.dataset.portraitSrc || fallbackIcon;
          img.dataset.activeVariant = useLandscape ? "landscape" : "portrait";
          img.dataset.src = src;
          const alreadyLoadedRealSrc =
            img.src &&
            img.src !== LAZY_IMG_PLACEHOLDER &&
            img.src !== fallbackIcon;
          if (!isDashboardBooting() && alreadyLoadedRealSrc && img.src !== src) {
            img.src = src;
          } else {
            ensureLazyObserver().observe(img);
          }
        };

        const ensureDashboardLandscapeHeaderForCard = async (card) => {
          const img = card?.querySelector?.(".dash-thumb");
          const appid = String(card?.dataset?.appid || "").trim();
          if (
            !img ||
            !appid ||
            String(img.dataset.landscapeSrc || "").includes("_m=") ||
            img.dataset.headerEnsureRunning === "1" ||
            !window.api?.ensureGameHeader
          ) {
            return;
          }
          img.dataset.headerEnsureRunning = "1";
          try {
            const platform = normalizeDashboardImagePlatform(
              card.dataset.platform,
            );
            const configName = String(card.dataset.name || "").trim();
            const displayName = String(card.dataset.display || "").trim();
            let headerPath = "";
            try {
              const headerMeta = await window.api.checkLocalGameHeaderMeta?.(
                appid,
                platform || null,
                configName,
              );
              headerPath = String(headerMeta?.path || "").trim();
            } catch {}
            if (!headerPath) {
              headerPath = String(
                (await window.api.ensureGameHeader(
                  appid,
                  platform || null,
                  configName,
                  displayName,
                )) || "",
              ).trim();
            }
            if (!headerPath) return;
            // Recapture local metadata after waiting. A custom image or a newer
            // download may have replaced the initial source in the meantime.
            await refreshDashboardHeaderByAppId(appid, platform || null, {
              forceReload: false,
            });
          } catch {
            // Keep the neutral fallback; a later layout toggle can retry.
          } finally {
            delete img.dataset.headerEnsureRunning;
          }
        };

        const attachDashboardCardImageErrorHandler = (img, card, name = "") => {
          if (!img || img.dataset.dashboardErrorHandlerAttached === "1") return;
          img.dataset.dashboardErrorHandlerAttached = "1";
          img.addEventListener("load", () => {
            if (img.dataset.activeVariant === "landscape" && img.dataset.landscapeSrc &&
                img.dataset.landscapeSrc !== fallbackIcon && img.currentSrc === img.src &&
                img.src !== fallbackIcon) {
              dashboardLandscapeRecoveryAttempts.delete(img);
            }
          });
          img.addEventListener("error", () => {
            try {
              window.api?.logCoverEvent?.("warn", "dashboard:image:load-failed", {
                configName: name,
                appid: card?.dataset?.appid || "",
                platform: card?.dataset?.platform || "",
                variant: img.dataset.activeVariant,
                source: img.currentSrc || img.src,
              });
            } catch {}
            if (img.dataset.activeVariant === "landscape") {
              const failedSrc = img.dataset.landscapeSrc || "";
              delete img.dataset.landscapeSrc;
              syncDashboardCardImageVariant(img);
              if (!failedSrc || failedSrc === fallbackIcon || !/^(?:file:|achmedia:|https?:\/\/achmedia\.localhost\/)/i.test(failedSrc)) return;
              // One recovery per path/version. A persistent decoding error must
              // not keep the downloader or the image element in a retry loop.
              const failedUrl = new URL(failedSrc);
              failedUrl.searchParams.delete("_");
              const recoveryKey = failedUrl.href;
              const attempts = dashboardLandscapeRecoveryAttempts.get(img) || new Set();
              if (attempts.has(recoveryKey) || attempts.size >= 2) return;
              attempts.add(recoveryKey);
              dashboardLandscapeRecoveryAttempts.set(img, attempts);
              const appid = String(card?.dataset?.appid || "").trim();
              const platform = normalizeDashboardImagePlatform(card?.dataset?.platform) || null;
              const configName = String(card?.dataset?.name || "").trim();
              scheduleIdle(async () => {
                try {
                  if (!appid || !img.isConnected) return;
                  const meta = await window.api.checkLocalGameHeaderMeta(appid, platform, configName);
                  if (meta?.path && !meta.custom) {
                    const currentSrc = withDashboardImageMtime(headerFileUrl(meta.path), meta.mtimeMs);
                    const currentUrl = new URL(currentSrc);
                    currentUrl.searchParams.delete("_");
                    if (currentUrl.href === recoveryKey) {
                      await window.api.ensureGameHeader(appid, platform, configName, card.dataset.display || "", {
                        failedImage: meta,
                      });
                    }
                  } else if (!meta?.path && !card.dataset.customHeaderPath) {
                    await window.api.ensureGameHeader(appid, platform, configName, card.dataset.display || "");
                  }
                  if (img.isConnected && String(card.dataset.appid || "").trim() === appid &&
                      String(card.dataset.name || "").trim() === configName &&
                      (normalizeDashboardImagePlatform(card.dataset.platform) || null) === platform) {
                    await refreshDashboardHeaderByAppId(appid, platform, { forceReload: true });
                  }
                } catch {
                  // Keep the fallback until a new version or an explicit redownload.
                }
              });
              return;
            }
            const appid = String(card?.dataset?.appid || "").trim();
            const platform = normalizeDashboardImagePlatform(
              card?.dataset?.platform,
            );
            img.onerror = null;
            applyDashboardCardImage(img, fallbackIcon);
            if (name) localStorage.removeItem(IMG_CACHE_PREFIX + name);
            if (appid) {
              const cacheKey = makeDashboardImageCacheKey(appid, platform);
              if (cacheKey) dashboardImageCache.delete(cacheKey);
              clearDashboardCoverEnsureState(appid, platform || null);
            }
            scheduleIdle(() => queueDashboardCoverEnsureForCard(card));
          });
        };

        async function ensureDashboardCoverNow(task) {
          const appid = String(task?.appid || "").trim();
          if (!appid) return false;
          const platform = normalizeDashboardImagePlatform(task?.platform);
          const configName = String(task?.name || "").trim();
          const cacheKey = makeDashboardImageCacheKey(appid, platform);

          if (configName) {
            try {
              const cfg = await getConfigCached(configName);
              const customCoverPath = String(
                cfg?.custom_cover_path || "",
              ).trim();
              if (customCoverPath) {
                await refreshDashboardImageByConfigName(configName);
                return true;
              }
            } catch {}
          }

          // A cached source does not prove that the current card displays it.
          // Resolve it again so deleted files and custom covers keep their priority.
          if (cacheKey && dashboardImageCache.has(cacheKey)) {
            await refreshDashboardImageByAppId(appid, platform || null);
            if (dashboardImageCache.has(cacheKey)) return true;
          }

          try {
            const localPath = await window.api.checkLocalGameImage(
              appid,
              platform || null,
            );
            if (localPath) {
              await refreshDashboardImageByAppId(appid, platform || null);
              return true;
            }
          } catch {}

          const coverName = String(
            getCoverSearchTerm(appid) || task?.displayName || task?.name || "",
          ).trim();
          if (coverName) {
            rememberCoverName(appid, coverName);
          }

          const resolveCoverRemoteAppId = window.__coverResolveRemoteAppId;
          const downloadCoverFromCdnAndCache =
            window.__coverDownloadFromCdnAndCache;
          if (
            typeof resolveCoverRemoteAppId !== "function" ||
            typeof downloadCoverFromCdnAndCache !== "function"
          ) {
            return false;
          }

          let fetchAppId = appid;
          try {
            fetchAppId =
              (await resolveCoverRemoteAppId(appid, {
                platform,
              })) || appid;
          } catch {}

          try {
            const ok = await downloadCoverFromCdnAndCache(appid, fetchAppId, {
              gameName: coverName,
              platform: platform || null,
              configName: task?.name || null,
            });
            if (ok) {
              await refreshDashboardImageByAppId(appid, platform || null);
            }
            return !!ok;
          } catch {
            return false;
          }
        }

        const pumpDashboardCoverEnsureQueue = () => {
          while (
            dashboardCoverEnsureRunning < DASH_COVER_ENSURE_CONCURRENCY &&
            dashboardCoverEnsureQueue.length
          ) {
            const task = dashboardCoverEnsureQueue.shift();
            const key = task?.key || "";
            if (key) dashboardCoverEnsureState.set(key, "running");
            dashboardCoverEnsureRunning += 1;
            ensureDashboardCoverNow(task)
              .catch(() => false)
              .then((ok) => {
                if (!key) return;
                if (ok) {
                  dashboardCoverEnsureState.delete(key);
                } else {
                  dashboardCoverEnsureState.set(key, "failed");
                }
              })
              .finally(() => {
                dashboardCoverEnsureRunning = Math.max(
                  0,
                  dashboardCoverEnsureRunning - 1,
                );
                if (dashboardCoverEnsureQueue.length) {
                  scheduleIdle(pumpDashboardCoverEnsureQueue);
                }
              });
          }
        };

        const queueDashboardCoverEnsureForCard = (card) => {
          if (!card || !window.api) return;
          const appid = String(card?.dataset?.appid || "").trim();
          if (!appid) return;
          const platform = normalizeDashboardImagePlatform(
            card?.dataset?.platform,
          );
          const key = makeDashboardCoverEnsureKey(appid, platform);
          const state = key ? dashboardCoverEnsureState.get(key) : null;
          if (
            !key ||
            state === "queued" ||
            state === "running" ||
            state === "failed"
          ) {
            return;
          }

          const img = card.querySelector(".dash-thumb");
          const src = String(
            img?.dataset?.src || img?.getAttribute("src") || "",
          );
          if (src && src !== fallbackIcon) return;

          dashboardCoverEnsureState.set(key, "queued");
          dashboardCoverEnsureQueue.push({
            key,
            appid,
            platform,
            name: String(card?.dataset?.name || "").trim(),
            displayName: String(card?.dataset?.display || "").trim(),
          });
          scheduleIdle(pumpDashboardCoverEnsureQueue);
        };

        async function refreshDashboardImageByAppId(
          appid,
          platformHint = null,
          options = {},
        ) {
          const id = String(appid || "").trim();
          if (!id || !gridEl) return;

          const cards = Array.from(
            gridEl.querySelectorAll(".dash-card"),
          ).filter((card) => String(card?.dataset?.appid || "").trim() === id);
          if (!cards.length) return;

          const customCoverCards = [];
          const defaultCoverCards = [];
          for (const card of cards) {
            const configName = String(card?.dataset?.name || "").trim();
            if (!configName) {
              defaultCoverCards.push(card);
              continue;
            }
            let cfg = null;
            try {
              cfg = await getConfigCached(configName);
            } catch {
              cfg = null;
            }
            const customCoverPath = String(cfg?.custom_cover_path || "").trim();
            if (customCoverPath) {
              customCoverCards.push({ card, configName });
            } else {
              defaultCoverCards.push(card);
            }
          }

          for (const { configName } of customCoverCards) {
            await refreshDashboardImageByConfigName(configName);
          }

          if (!defaultCoverCards.length) return;

          const cardsByPlatform = new Map();
          for (const card of defaultCoverCards) {
            const platform = normalizeDashboardImagePlatform(
              card?.dataset?.platform,
            );
            if (!cardsByPlatform.has(platform)) {
              cardsByPlatform.set(platform, []);
            }
            cardsByPlatform.get(platform).push(card);
          }
          const hintedPlatform = normalizeDashboardImagePlatform(platformHint);
          const targetPlatforms =
            hintedPlatform && cardsByPlatform.has(hintedPlatform)
              ? [hintedPlatform]
              : Array.from(cardsByPlatform.keys());

          for (const platform of targetPlatforms) {
            const platformCards = cardsByPlatform.get(platform) || [];
            if (!platformCards.length) continue;

            const pendingCards = platformCards.map((card) => ({
              card,
              current: beginDashboardPortraitRefresh(card.querySelector(".dash-thumb")),
            }));
            let imgSrc = null;
            try {
              imgSrc = await resolveDashboardPortraitSrc(id, platform || null);
            } catch {
              imgSrc = null;
            }

            const currentCards = pendingCards.filter((entry) => entry.current()).map((entry) => entry.card);
            if (!currentCards.length) continue;
            const cacheKey = makeDashboardImageCacheKey(id, platform);
            let nextImgSrc = imgSrc;
            if (imgSrc) {
              nextImgSrc =
                options?.forceReload === true
                  ? withDashboardImageCacheBuster(imgSrc)
                  : imgSrc;
              dashboardImageCache.set(cacheKey, nextImgSrc);
              clearDashboardCoverEnsureState(id, platform);
              for (const card of currentCards) {
                const name = String(card?.dataset?.name || "").trim();
                if (name) {
                  localStorage.setItem(IMG_CACHE_PREFIX + name, nextImgSrc);
                }
              }
            } else {
              dashboardImageCache.delete(cacheKey);
              for (const card of currentCards) {
                const name = String(card?.dataset?.name || "").trim();
                if (name) localStorage.removeItem(IMG_CACHE_PREFIX + name);
              }
              nextImgSrc = fallbackIcon;
            }

            for (const card of currentCards) {
              const img = card.querySelector(".dash-thumb");
              if (!img) continue;
              applyDashboardCardImage(img, nextImgSrc);
            }
          }
        }

        async function refreshDashboardImageByConfigName(
          configName,
          options = {},
        ) {
          const safeName = String(configName || "").trim();
          if (!safeName || !gridEl || !window.api?.getConfigByName) return;
          dashboardConfigCache.delete(safeName);
          const cfg = await window.api.getConfigByName(safeName);
          if (!cfg || cfg.__failed || cfg.__notFound) return;

          const cards = Array.from(
            gridEl.querySelectorAll(".dash-card"),
          ).filter(
            (card) => String(card?.dataset?.name || "").trim() === safeName,
          );
          if (!cards.length) return;

          const appid = String(cfg?.appid || cfg?.appId || "").trim();
          const platform = normalizeDashboardImagePlatform(cfg?.platform);
          const customCoverPath = String(cfg?.custom_cover_path || "").trim();

          const pendingCards = cards.map((card) => ({
            card,
            current: beginDashboardPortraitRefresh(card.querySelector(".dash-thumb")),
          }));
          let imgSrc = null;
          if (customCoverPath) {
            imgSrc = appid
              ? await resolveDashboardPortraitSrc(appid, platform || null, safeName)
              : await (window.__resolveRenderableCustomCoverSrc?.(customCoverPath) || "");
            if (appid) {
              clearDashboardImageCacheByAppId(appid);
              clearDashboardCoverEnsureState(appid, platform || null);
            }
          } else if (appid) {
            await refreshDashboardImageByAppId(appid, platform || null, {
              forceReload: options?.forceReload === true,
            });
            return;
          } else {
            imgSrc = fallbackIcon;
          }

          const currentCards = pendingCards.filter((entry) => entry.current()).map((entry) => entry.card);
          if (!currentCards.length) return;
          try {
            if (imgSrc) {
              localStorage.setItem(IMG_CACHE_PREFIX + safeName, imgSrc);
            } else {
              localStorage.removeItem(IMG_CACHE_PREFIX + safeName);
            }
          } catch {}

          for (const card of currentCards) {
            const img = card.querySelector(".dash-thumb");
            if (!img) continue;
            applyDashboardCardImage(img, imgSrc || fallbackIcon, {
              forceReload: options?.forceReload === true,
            });
          }
        }

        async function refreshDashboardHeaderByAppId(
          appid,
          platformHint = null,
          options = {},
        ) {
          const id = String(appid || "").trim();
          if (!id || !gridEl) return;
          const hintedPlatform = normalizeDashboardImagePlatform(platformHint);
          const allCards = Array.from(gridEl.querySelectorAll(".dash-card"));
          const cards = allCards.filter(
            (card) =>
              String(card.dataset.appid || "").trim() === id &&
              (!hintedPlatform || normalizeDashboardImagePlatform(card.dataset.platform) === hintedPlatform),
          );
          for (const card of cards) {
            const img = card.querySelector(".dash-thumb");
            if (!img) continue;
            const appid = String(card.dataset.appid || "").trim();
            const platform =
              normalizeDashboardImagePlatform(card.dataset.platform) || null;
            const configName = String(card.dataset.name || "").trim();
            const refreshToken = (dashboardHeaderRefreshTokens.get(img) || 0) + 1;
            dashboardHeaderRefreshTokens.set(img, refreshToken);
            let path = String(options.headerPath || "").trim();
            let headerMtime = 0;
            try {
              const headerMeta = await window.api.checkLocalGameHeaderMeta?.(
                appid,
                platform,
                configName,
              );
              if (headerMeta?.path) {
                path = String(headerMeta.path).trim();
                headerMtime = Number(headerMeta.mtimeMs) || 0;
              }
            } catch {}
            if (!path) {
              try {
                path =
                  (await window.api.checkLocalGameHeader(appid, platform)) ||
                  "";
              } catch {
                path = "";
              }
            }
            if (path && img.isConnected && dashboardHeaderRefreshTokens.get(img) === refreshToken &&
                String(card.dataset.appid || "").trim() === appid &&
                String(card.dataset.name || "").trim() === configName &&
                (normalizeDashboardImagePlatform(card.dataset.platform) || null) === platform) {
              const headerSrc = headerFileUrl(path);
              const versionedSrc = headerMtime
                ? `${headerSrc}${headerSrc.includes("?") ? "&" : "?"}_m=${headerMtime}`
                : headerSrc;
              applyDashboardCardImage(img, versionedSrc, {
                variant: "landscape",
                forceReload: options.forceReload === true,
              });
            }
          }
        }

        window.refreshDashboardHeaderByConfigName = async function (configName, headerPath = "") {
          const safeName = String(configName || "").trim();
          if (!safeName || !gridEl) return;
          const card = Array.from(gridEl.querySelectorAll(".dash-card")).find(
            (entry) => String(entry.dataset.name || "").trim() === safeName,
          );
          if (!card) return;
          await refreshDashboardHeaderByAppId(card.dataset.appid, card.dataset.platform, {
            headerPath, forceReload: true,
          });
        };

        if (!window.__dashboardImageListenerAttached) {
          if (typeof window.__dashboardImageListenerUnsub === "function") {
            try {
              window.__dashboardImageListenerUnsub();
            } catch {}
          }
          window.__dashboardImageListenerUnsub = window.api.onImageUpdate(
            async (payload) => {
              const payloadConfigName =
                typeof payload === "object" && payload?.configName
                  ? String(payload.configName).trim()
                  : "";
              const isCustomCoverUpdate =
                typeof payload === "object" &&
                payload &&
                Object.prototype.hasOwnProperty.call(payload, "custom");
              if (
                isCustomCoverUpdate &&
                payloadConfigName &&
                typeof buildDashboard === "function"
              ) {
                window.__clearDashboardCachesFor?.(payloadConfigName);
                dashboardConfigCache.delete(payloadConfigName);
                try {
                  localStorage.removeItem(IMG_CACHE_PREFIX + payloadConfigName);
                } catch {}
                if (window.__dashboardOpen) {
                  if (typeof buildDashboard === "function") {
                    await buildDashboard();
                  } else {
                    await refreshDashboardImageByConfigName(payloadConfigName);
                  }
                } else {
                  window.__dashboardNeedsRebuild = true;
                }
                return;
              }
              const appid = getImageUpdateAppId(payload);
              if (!appid) return;
              const platformHint =
                typeof payload === "object" && payload?.platform
                  ? String(payload.platform)
                  : null;
              try {
                window.api?.logCoverEvent?.("info", "dashboard:image:update-received", {
                  appid,
                  platform: platformHint,
                  variant: payload?.variant || "portrait",
                  cardCount: Array.from(gridEl?.querySelectorAll(".dash-card") || [])
                    .filter((card) => card.dataset.appid === appid).length,
                  layout: dashboardPanel?.dataset?.cardLayout || "",
                  open: window.__dashboardOpen === true,
                });
              } catch {}
              if (payload?.variant === "landscape") {
                // Reopening must also rebuild cards from fresh header metadata.
                window.__dashboardNeedsRebuild = true;
                await refreshDashboardHeaderByAppId(appid, platformHint, { forceReload: true });
                return;
              }
              clearDashboardCoverEnsureState(appid, platformHint);
              await refreshDashboardImageByAppId(appid, platformHint, {
                forceReload: true,
              });
            },
          );
          window.__dashboardImageListenerAttached = true;
        }

        async function handleDashboardBlacklistAction(
          configName,
          appid,
          platform,
          removeMode,
        ) {
          if (!appid) {
            alert(
              tUi(
                "alert.missingAppIdConfig",
                "Missing AppID for this configuration.",
              ),
            );
            return;
          }
          const mutationScopes = getBlacklistMutationScopes(
            appid,
            platform,
            removeMode,
          );
          logUiEvent("info", "ui:blacklist-dashboard:click", {
            configName,
            appid,
            platform: platform || null,
            remove: removeMode,
            scopes: mutationScopes,
          });
          const confirmed = await safeConfirm({
            title: removeMode
              ? tUi("confirm.blacklistRemove.title", "Remove from blacklist")
              : tUi("confirm.blacklistIgnore.title", "Ignore game"),
            message: removeMode
              ? tUiFmt(
                  "confirm.blacklistRemove.message",
                  { name: configName },
                  `Remove ${configName} from blacklist?`,
                )
              : tUiFmt(
                  "confirm.blacklistIgnore.message",
                  { name: configName },
                  `Ignore ${configName} and stop tracking it?`,
                ),
          });
          logUiEvent("info", "ui:blacklist-dashboard:confirm", {
            configName,
            appid,
            platform: platform || null,
            remove: removeMode,
            confirmed,
          });
          if (!confirmed) return;

          await safeRefocus();

          logUiEvent("info", "ui:blacklist-dashboard:ipc-start", {
            configName,
            appid,
            platform: platform || null,
            remove: removeMode,
          });
          const response = await window.api.blacklistConfig({
            configName,
            appid,
            platform,
            scopes: mutationScopes,
            remove: removeMode,
          });
          logUiEvent(
            response?.success ? "info" : "warn",
            "ui:blacklist-dashboard:ipc-result",
            {
              configName,
              appid,
              platform: platform || null,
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

          localStorage.removeItem(`${DASH_PROGRESS_PREFIX}${configName}`);
          localStorage.removeItem(`${IMG_CACHE_PREFIX}${configName}`);
          clearDashboardImageCacheByAppId(appid);
          if (response?.blacklistPayload) {
            applyBlacklistPayload(response.blacklistPayload);
          } else {
            await syncBlacklistList();
          }

          if (typeof reloadConfigsDropdown === "function") {
            await reloadConfigsDropdown(true);
          }
          await buildDashboard();
        }

        window.isAppIdInBlacklist = isAppIdInBlacklist;
        window.toggleDashboardGameBlacklist = async (configName) => {
          const cleanName = String(configName || "").trim();
          if (!cleanName) return;
          const card = getDashCards(false).find((c) => c?.dataset?.name === cleanName) || null;
          let meta = configMetaIndex.get(cleanName) || null;
          if (!meta?.appid) {
            try {
              meta = await window.api.getConfigByName(cleanName);
            } catch {}
          }
          const appid = String(card?.dataset?.appid || meta?.appid || "").trim();
          const platform = String(card?.dataset?.platform || meta?.platform || "").trim() || null;
          const removeMode = Boolean(appid && isAppIdInBlacklist(appid, platform));
          await handleDashboardBlacklistAction(cleanName, appid, platform, removeMode);
          if (!removeMode && !blacklistState.showBlacklisted && window.DashboardDetails?.current?.() === cleanName) {
            window.DashboardDetails?.close?.({ force: true, clearSelection: true });
          }
        };

        const getDashboardSelectionNames = () => Array.from(dashboardSelection);

        const isDashboardSelected = (name) =>
          !!name && dashboardSelection.has(String(name));

        const setDashboardCardSelected = (card, selected) => {
          if (!card) return;
          card.classList.toggle("selected", !!selected);
          card.setAttribute("aria-selected", selected ? "true" : "false");
          const indicator = card.querySelector(".dash-select-indicator");
          if (indicator) {
            indicator.setAttribute("aria-hidden", selected ? "false" : "true");
          }
        };

        const getDashboardSelectionScope = (target = null) => {
          const targetName = String(target?.name || "").trim();
          if (targetName && dashboardSelection.has(targetName)) {
            const selectedEntries = getDashboardSelectionNames();
            if (selectedEntries.length > 1) {
              return { mode: "selection", names: selectedEntries };
            }
          }
          return targetName ? { mode: "single", names: [targetName] } : null;
        };

        const reconcileDashboardSelection = () => {
          const available = new Set(
            getDashCards(false)
              .map((card) => String(card?.dataset?.name || "").trim())
              .filter(Boolean),
          );
          for (const name of Array.from(dashboardSelection)) {
            if (!available.has(name)) {
              dashboardSelection.delete(name);
            }
          }
        };

        const getDashboardSearchQuery = () =>
          String(document.getElementById("dashboardSearchInput")?.value || "")
            .trim()
            .toLowerCase()
            .normalize("NFD")
            .replace(/\p{Diacritic}/gu, "");

        function updateDashboardClearFiltersUi() {
          if (!dashboardClearFiltersBtn) return;
          const clearLabel = tUi(
            "dashboard.selection.clear",
            "Clear",
          );
          dashboardClearFiltersBtn.setAttribute("aria-label", clearLabel);
          dashboardClearFiltersBtn.title = clearLabel;
          dashboardClearFiltersBtn.classList.toggle(
            "hidden",
            !getDashboardSearchQuery() &&
              getDashboardPlatformFilter() === "all",
          );
        }

        const matchesDashboardCardCurrentFilters = (
          card,
          {
            query = getDashboardSearchQuery(),
            hideBlacklisted = !blacklistState.showBlacklisted,
            platformFilter = getDashboardPlatformFilter(),
            collectionFilter = getDashboardCollectionFilter(),
          } = {},
        ) => {
          if (!card) return false;
          if (hideBlacklisted && card.dataset.blacklisted === "1") {
            return false;
          }
          if (shouldHideZeroCompletionGamesInDashboard()) {
            const pct = Number(card.dataset.pct || 0);
            if (Number.isFinite(pct) && pct <= 0) {
              return false;
            }
          }
          if (platformFilter !== "all") {
            const cardPlatform = normalizeDashboardPlatformValue(
              card.dataset.platform,
            );
            if (cardPlatform !== platformFilter) return false;
          }
          if (!isDashboardCardInActiveCollection(card, collectionFilter)) {
            return false;
          }
          if (!query) return true;
          const searchToken = String(card.dataset._search || "")
            .toLowerCase()
            .normalize("NFD")
            .replace(/\p{Diacritic}/gu, "");
          return searchToken.includes(query);
        };

        const getDashboardSelectedVisibleCount = () =>
          getDashCards(false).filter(
            (card) =>
              isDashboardSelected(card?.dataset?.name || "") &&
              matchesDashboardCardCurrentFilters(card),
          ).length;

        const getDashboardSelectedEntriesFromCards = () => {
          const entries = [];
          const seen = new Set();
          for (const card of getDashCards(false)) {
            const name = String(card?.dataset?.name || "").trim();
            if (!name || !dashboardSelection.has(name) || seen.has(name)) {
              continue;
            }
            seen.add(name);
            entries.push({
              name,
              displayName: String(card?.dataset?.display || name).trim(),
              appid: String(card?.dataset?.appid || "").trim(),
              platform: String(card?.dataset?.platform || "").trim() || null,
              blacklisted: card?.dataset?.blacklisted === "1",
            });
          }
          return entries;
        };

        const normalizeDashboardCollectionGames = (entries = []) =>
          (Array.isArray(entries) ? entries : [])
            .map((entry) => ({
              configName: String(entry?.configName || entry?.name || "").trim(),
              appid: String(entry?.appid || "").trim(),
              platform: normalizeDashboardCollectionPlatform(entry?.platform),
            }))
            .filter((entry) => !!entry.configName);

        const getDashboardViewSelection = () => {
          const stored = getDashboardSetting("viewSections", DASH_VIEW_SECTIONS_STORE);
          if (window.DashboardViewSettings.valid(stored)) return window.DashboardViewSettings.normalize(stored);
          const migrated = window.DashboardViewSettings.migrate(
            getDashboardSetting("viewMode", DASH_VIEW_MODE_STORE), getCachedPreferences() || {});
          saveDashboardSetting("viewSections", DASH_VIEW_SECTIONS_STORE, migrated.join(","), { auto: true });
          return migrated;
        };
        const getDashboardViewMode = () => {
          const selected = getDashboardViewSelection();
          return selected.includes("collections") ? selected.includes("configs") ? "both" : "collections" : "configs";
        };
        window.DashboardViews = { get: getDashboardViewSelection };

        const normalizeDashboardCardLayout = (value) =>
          value === "landscape" ? "landscape" : "portrait";
        let dashboardCardLayout = normalizeDashboardCardLayout(
          getCachedPreferences()?.dashboardCardLayout,
        );
        let dashboardCardLayoutSaveChain = Promise.resolve();

        function updateDashboardCardLayoutUi(layout = dashboardCardLayout) {
          dashboardCardLayout = normalizeDashboardCardLayout(layout);
          dashboardPanel?.setAttribute("data-card-layout", dashboardCardLayout);
          dashboardCollectionsModal?.setAttribute(
            "data-card-layout",
            dashboardCardLayout,
          );
          dashboardCollectionCreateModal?.setAttribute(
            "data-card-layout",
            dashboardCardLayout,
          );
          gridEl
            ?.querySelectorAll(".dash-thumb")
            .forEach((img) => syncDashboardCardImageVariant(img));
          if (dashboardCardLayout === "landscape") {
            const cards = Array.from(
              gridEl?.querySelectorAll(".dash-card") || [],
            );
            scheduleIdle(() => {
              void runWithConcurrency(cards, 3, (card) =>
                ensureDashboardLandscapeHeaderForCard(card),
              );
            });
          }
          if (!dashboardCardLayoutToggle) return;
          const isLandscape = dashboardCardLayout === "landscape";
          const label = isLandscape
            ? tUi("dashboard.cards.usePortrait", "Use portrait cards")
            : tUi("dashboard.cards.useLandscape", "Use landscape cards");
          dashboardCardLayoutToggle.setAttribute(
            "aria-pressed",
            String(isLandscape),
          );
          dashboardCardLayoutToggle.setAttribute("aria-label", label);
          dashboardCardLayoutToggle.title = label;
          const icon = dashboardCardLayoutToggle.querySelector(".fa-icon");
          if (icon) {
            icon.className = `fa-solid ${
              isLandscape ? "fa-panorama" : "fa-image-portrait"
            } fa-icon`;
          }
          const fallback =
            dashboardCardLayoutToggle.querySelector(".fa-fallback");
          if (fallback) fallback.textContent = isLandscape ? "▦" : "▥";
        }

        function persistDashboardCardLayout(layout) {
          const normalized = normalizeDashboardCardLayout(layout);
          updateDashboardCardLayoutUi(normalized);
          dashboardCardLayoutSaveChain = dashboardCardLayoutSaveChain
            .catch(() => {})
            .then(() =>
              window.api.savePreferences({ dashboardCardLayout: normalized }),
            )
            .then((saved) => {
              const persisted = normalizeDashboardCardLayout(
                saved?.dashboardCardLayout,
              );
              if (dashboardCardLayout === normalized) {
                updateDashboardCardLayoutUi(persisted);
              }
            })
            .catch((error) => {
              console.error("Failed to save dashboard card layout:", error);
              if (dashboardCardLayout === normalized) {
                updateDashboardCardLayoutUi(
                  getCachedPreferences()?.dashboardCardLayout,
                );
              }
            });
          return dashboardCardLayoutSaveChain;
        }

        const getDashboardCollectionNameSort = () => {
          const stored = getDashboardSetting(
            "collectionNameSort",
            DASH_COLLECTION_NAME_SORT_STORE,
          );
          return stored === "asc" || stored === "desc" || stored === "off"
            ? stored
            : "asc";
        };

        const isDashboardCollectionGallerySort = () =>
          getDashboardViewMode() === "collections" &&
          getDashboardCollectionFilter() === "all";

        function updateDashboardViewModeUi() {
          const selected = getDashboardViewSelection();
          updateDashboardCardLayoutUi();
          if (dashboardViewModeSelect) {
            const labels = {
              all: tUi("dashboard.view.both", "Show all"),
              configs: tUi("dashboard.view.configs", "Configs"),
              collections: tUi("dashboard.view.collections", "Collections"),
              lastPlayed: tUi("dashboard.ui.lastPlayed", "Recently played"),
              almostComplete: tUi("dashboard.ui.almostComplete", "Almost completed"),
              recentUnlocks: tUi("dashboard.ui.recentUnlocks", "Recent unlocks"),
            };
            for (const option of dashboardViewModeSelect.querySelectorAll("[data-view]")) {
              option.querySelector("span").textContent = labels[option.dataset.view];
              option.setAttribute("aria-checked", String(option.dataset.view === "all"
                ? selected.length === window.DashboardViewSettings.keys.length : selected.includes(option.dataset.view)));
            }
            const activeShelves = selected.filter(k => window.DashboardViewSettings.shelfKeys?.includes(k));
            const shelfRowsHost = dashboardViewModeSelect.querySelector("#dashboardViewOptions");
            const insertAnchor = shelfRowsHost?.querySelectorAll("hr")?.[1] || null;
            if (shelfRowsHost && insertAnchor) {
              const allShelfKeys = window.DashboardViewSettings.shelfKeys || ["lastPlayed", "almostComplete", "recentUnlocks"];
              const orderedShelfKeys = [...activeShelves, ...allShelfKeys.filter(k => !activeShelves.includes(k))];
              for (const key of orderedShelfKeys) {
                const row = shelfRowsHost.querySelector(`[data-view-row="${key}"]`);
                if (row) shelfRowsHost.insertBefore(row, insertAnchor);
              }
            }
            const activeFormat = window.DashboardExperience?.readPreferences?.().dashboardSectionFormat || getCachedPreferences()?.dashboardSectionFormat || "grid";
            for (const btn of dashboardViewModeSelect.querySelectorAll("[data-view-format]")) {
              btn.setAttribute("aria-pressed", String(btn.dataset.viewFormat === activeFormat));
            }
            const label = selected.length === window.DashboardViewSettings.keys.length ? labels.all : selected.map(key => labels[key]).join(" · ");
            document.getElementById("dashboardViewSummaryText").textContent = label;
            dashboardViewModeSelect.querySelector("summary").title = label;
          }
          document.getElementById("dashboardBody")?.classList.toggle("dashboard-section-views", !selected.includes("configs"));
          window.dispatchEvent(new CustomEvent("dashboard:view-changed", { detail: selected }));
          if (dashboardViewModeLabel) {
            dashboardViewModeLabel.textContent = tUi(
              "dashboard.view.label",
              "Dashboard View",
            );
            dashboardViewModeLabel.title = dashboardViewModeLabel.textContent;
          }
          const searchInput = document.getElementById("dashboardSearchInput");
          if (searchInput) {
            const searchLabel = tUi(
              "placeholder.dashboardSearchInput",
              "Search games…",
            );
            searchInput.placeholder = searchLabel;
            searchInput.setAttribute("aria-label", searchLabel);
          }
        }

        function updateDashboardCollectionFilterUi(preferredId = null) {
          if (!dashboardCollectionFilter) return;
          const requested =
            preferredId ??
            getDashboardSetting(
              "collectionFilter",
              DASH_COLLECTION_FILTER_STORE,
            ) ??
            "all";
          const allOption = document.createElement("option");
          allOption.value = "all";
          allOption.textContent = tUi(
            "dashboard.collections.allCollections",
            "All Collections",
          );
          const options = dashboardCollections.map((collection) => {
            const option = document.createElement("option");
            option.value = collection.id;
            option.textContent = `${collection.name} (${collection.games?.length || 0})`;
            return option;
          });
          dashboardCollectionFilter.replaceChildren(allOption, ...options);
          const selected = dashboardCollections.some(
            (entry) => entry.id === requested,
          )
            ? requested
            : "all";
          dashboardCollectionFilter.value = selected;
          saveDashboardSetting(
            "collectionFilter",
            DASH_COLLECTION_FILTER_STORE,
            selected,
            { auto: true },
          );
          const title = tUi("dashboard.collections.title", "Collections");
          dashboardCollectionFilter.title = title;
          dashboardCollectionFilter.setAttribute("aria-label", title);
          renderDashboardCollectionGallery();
        }

        function selectDashboardCollection(collectionId) {
          if (!dashboardCollectionFilter) return;
          clearDashboardSelection();
          const searchInput = document.getElementById("dashboardSearchInput");
          if (searchInput) searchInput.value = "";
          const selected =
            collectionId === "all" ||
            dashboardCollections.some((entry) => entry.id === collectionId)
              ? collectionId
              : "all";
          dashboardCollectionFilter.value = selected;
          saveDashboardSetting(
            "collectionFilter",
            DASH_COLLECTION_FILTER_STORE,
            selected,
            { auto: true },
          );
          renderDashboardCollectionGallery();
          updateSortIconsUI();
          applyDashboardSortAndFilter({ preserveScroll: false });
          const body = document.getElementById("dashboardBody");
          if (body) body.scrollTop = 0;
        }

        function filterDashboardCollectionCards() {
          const query = getDashboardSearchQuery();
          let visibleCount = 0;
          for (const card of dashboardCollectionCards?.querySelectorAll(
            ".dashboard-collection-card",
          ) || []) {
            const searchText = String(card.dataset.search || "");
            const visible = !query || searchText.includes(query);
            card.style.display = visible ? "" : "none";
            if (visible) visibleCount += 1;
          }
          dashboardCollectionCards
            ?.querySelector(".dashboard-collections-search-empty")
            ?.classList.toggle("hidden", visibleCount > 0);
          updateDashboardClearFiltersUi();
        }

        function renderDashboardCollectionGallery() {
          if (!dashboardCollectionsHome || !dashboardCollectionCards) return;
          const selected = getDashboardCollectionFilter();
          const active = dashboardCollections.find(
            (collection) => collection.id === selected,
          );
          const viewMode = getDashboardViewMode();
          const selection = getDashboardViewSelection();
          const showCollections = !active && selection.includes("collections");
          const collectionGalleryOnly = selection.length === 1 && selection[0] === "collections";
          const dashboardBody = document.getElementById("dashboardBody");
          dashboardBody?.classList.toggle(
            "dashboard-collection-detail",
            !!active,
          );
          dashboardBody?.classList.toggle(
            "dashboard-collections-only-home",
            !active && collectionGalleryOnly,
          );
          dashboardPanel?.classList.toggle(
            "dashboard-collections-only-home",
            !active && collectionGalleryOnly,
          );
          dashboardPanel?.classList.toggle(
            "dashboard-configs-mode",
            viewMode === "configs",
          );
          updateDashboardClearFiltersUi();
          dashboardCollectionsHome.classList.toggle(
            "hidden",
            !showCollections && !active,
          );
          dashboardCollectionBackBtn?.classList.toggle("hidden", !active);
          dashboardCollectionBreadcrumb?.classList.toggle("hidden", !active);
          updateDashboardViewModeUi();
          if (dashboardCollectionBackBtn) {
            dashboardCollectionBackBtn.textContent = tUi("backButton", "Back");
          }
          if (dashboardCollectionActiveTitle) {
            dashboardCollectionActiveTitle.textContent = active?.name || "";
          }
          if (dashboardCollectionsHomeCreateBtn) {
            dashboardCollectionsHomeCreateBtn.querySelector(
              ".dashboard-action-label",
            ).textContent = tUi(
              "dashboard.collections.create",
              "Create Collection",
            );
          }
          if (dashboardCollectionsHomeManageBtn) {
            dashboardCollectionsHomeManageBtn.querySelector(
              ".dashboard-action-label",
            ).textContent = tUi(
              "dashboard.collections.manage",
              "Manage Collections",
            );
          }
          if (dashboardCreateNewConfigBtn) {
            dashboardCreateNewConfigBtn.querySelector(
              ".dashboard-action-label",
            ).textContent = tUi("ui.config.createNewBtn", "Create New Config");
          }
          const collectionsCount = document.getElementById(
            "dashboardCollectionsCount",
          );
          if (collectionsCount) {
            collectionsCount.textContent = tUiFmt(
              "dashboard.collections.count",
              { count: dashboardCollections.length },
              `${dashboardCollections.length} collections`,
            );
          }
          dashboardCollectionCards.replaceChildren();
          if (!showCollections) return;
          if (!dashboardCollections.length) {
            const empty = document.createElement("p");
            empty.className = "dashboard-collections-empty";
            empty.textContent = tUi(
              "dashboard.collections.empty",
              "No collections found.",
            );
            dashboardCollectionCards.appendChild(empty);
            return;
          }
          const fragment = document.createDocumentFragment();
          const collectionSort =
            viewMode === "collections"
              ? getDashboardCollectionNameSort()
              : "off";
          const orderedCollections =
            collectionSort === "off"
              ? dashboardCollections
              : [...dashboardCollections].sort(
                  (left, right) =>
                    left.name.localeCompare(right.name, undefined, {
                      sensitivity: "base",
                    }) * (collectionSort === "asc" ? 1 : -1),
                );
          for (const collection of orderedCollections) {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "dashboard-collection-card";
            card.dataset.collectionId = collection.id;
            card.dataset.search = String(collection.name || "")
              .toLowerCase()
              .normalize("NFD")
              .replace(/\p{Diacritic}/gu, "");
            card.style.setProperty(
              "--collection-color",
              collection.color || "#8be9fd",
            );
            card.setAttribute("aria-label", collection.name);
            const art = document.createElement("span");
            art.className = "dashboard-collection-card-art";
            if (collection.imageUrl) {
              const image = document.createElement("img");
              image.src = collection.imageUrl;
              image.alt = "";
              image.loading =
                dashboardCardLayout === "landscape" ? "eager" : "lazy";
              image.decoding = "async";
              image.addEventListener("error", () => image.remove(), {
                once: true,
              });
              art.appendChild(image);
            }
            const info = document.createElement("span");
            info.className = "dashboard-collection-card-info";
            const title = document.createElement("strong");
            title.textContent = collection.name;
            const count = document.createElement("span");
            count.textContent = tUiFmt(
              "dashboard.collections.gameCount",
              { count: collection.games?.length || 0 },
              `${collection.games?.length || 0} games`,
            );
            info.append(title, count);
            card.append(art, info);
            card.addEventListener("click", () =>
              selectDashboardCollection(collection.id),
            );
            card.addEventListener("contextmenu", (event) => {
              if (!window.__dashboardOpen) return;
              event.preventDefault();
              event.stopPropagation();
              openDashboardContextMenuForCollection(collection, card, {
                x: event.clientX,
                y: event.clientY,
              });
            });
            fragment.appendChild(card);
          }
          dashboardCollectionCards.appendChild(fragment);
          const searchEmpty = document.createElement("p");
          searchEmpty.className =
            "dashboard-collections-empty dashboard-collections-search-empty hidden";
          const emptyText = document.createElement("span");
          emptyText.textContent = tUi(
            "dashboard.collections.empty",
            "No collections found.",
          );
          searchEmpty.appendChild(emptyText);
          dashboardCollectionCards.appendChild(searchEmpty);
          filterDashboardCollectionCards();
        }
        window.refreshDashboardCollectionLabels = () => {
          if (dashboardCollectionsLoaded) updateDashboardCollectionFilterUi();
          if (dashboardPlatformOptionsReady) updateDashboardPlatformFilterUi();
          updateSortIconsUI();
          if (dashboardVisibleCount) {
            const count = Number(dashboardVisibleCount.dataset.count || 0);
            dashboardVisibleCount.textContent = tUiFmt(
              "dashboard.collections.gameCount",
              { count },
              `${count} games`,
            );
          }
          updateDashboardClearFiltersUi();
          refreshDashboardCollectionCreateModalText();
          refreshDashboardCollectionsModalText();
          if (isDashboardCollectionsModalOpen()) {
            renderDashboardCollectionsModal(
              captureDashboardCollectionMembershipDraft(),
            );
          }
        };

        function captureDashboardCollectionMembershipDraft() {
          if (
            !isDashboardCollectionsModalOpen() ||
            dashboardCollectionsModalMode !== "membership"
          ) {
            return null;
          }
          return new Map(
            Array.from(
              dashboardCollectionsList?.querySelectorAll(
                ".dashboard-collection-membership[data-touched='1']",
              ) || [],
              (checkbox) => [checkbox.dataset.collectionId, checkbox.checked],
            ),
          );
        }

        async function refreshDashboardCollections(options = {}) {
          if (!window.api?.listCollections) return false;
          const response = await window.api.listCollections();
          if (!response?.success) {
            throw new Error(
              response?.error ||
                tUi("alert.configLoadFailed", "Failed to load collections."),
            );
          }
          dashboardCollections = Array.isArray(response.collections)
            ? response.collections
            : [];
          rebuildDashboardCollectionKeys();
          updateDashboardCollectionFilterUi(options.preferredId || null);
          dashboardCollectionsLoaded = true;
          updateSortIconsUI();
          if (options.renderModal && isDashboardCollectionsModalOpen()) {
            renderDashboardCollectionsModal(
              captureDashboardCollectionMembershipDraft(),
            );
          }
          if (options.applyFilter !== false) {
            applyDashboardSortAndFilter?.({ preserveScroll: true });
          }
          return true;
        }

        function ensureDashboardCollectionsLoaded() {
          if (dashboardCollectionsLoaded) return Promise.resolve(true);
          if (!dashboardCollectionsInitialLoad) {
            dashboardCollectionsInitialLoad = refreshDashboardCollections({
              applyFilter: true,
              renderModal: true,
            })
              .catch((error) => {
                console.error("Failed to load collections:", error);
                return false;
              })
              .finally(() => {
                dashboardCollectionsInitialLoad = null;
              });
          }
          return dashboardCollectionsInitialLoad;
        }

        function isDashboardCollectionsModalOpen() {
          return !!(
            dashboardCollectionsModal &&
            !dashboardCollectionsModal.classList.contains("hidden")
          );
        }

        function closeDashboardCollectionsModal() {
          if (!dashboardCollectionsModal) return;
          dashboardCollectionsModal.classList.add("hidden");
          dashboardCollectionsModal.setAttribute("aria-hidden", "true");
          dashboardCollectionsModalGames = [];
          document.body.classList.remove("modal-open");
          setBackgroundInert(
            window.__dashboardOpen === true || isSettingsOpen(),
          );
          dashboardCollectionsLastFocus?.focus?.({ preventScroll: true });
          dashboardCollectionsLastFocus = null;
        }

        function updateDashboardCollectionCreatePreview() {
          const hasImage = !!dashboardCollectionCreateImagePath;
          dashboardCollectionCreatePreviewImage?.classList.toggle(
            "hidden",
            !hasImage,
          );
          if (dashboardCollectionCreatePreviewImage && !hasImage) {
            dashboardCollectionCreatePreviewImage.removeAttribute("src");
          }
          dashboardCollectionCreateRemoveImage?.classList.toggle(
            "hidden",
            !hasImage,
          );
          dashboardCollectionCreatePreview?.style.setProperty(
            "--collection-color",
            dashboardCollectionCreateColor?.value || "#8be9fd",
          );
        }

        function refreshDashboardCollectionCreateModalText() {
          if (dashboardCollectionCreateName) {
            dashboardCollectionCreateName.placeholder = tUi(
              "dashboard.collections.example",
              "Favorites",
            );
          }
        }

        function openDashboardCollectionCreateModal() {
          if (!dashboardCollectionCreateModal) return;
          dashboardCollectionCreateImageRequest += 1;
          dashboardCollectionCreateLastFocus = document.activeElement;
          dashboardCollectionCreateForm?.reset();
          dashboardCollectionCreateColor.value = "#8be9fd";
          dashboardCollectionCreateImagePath = "";
          updateDashboardCollectionCreatePreview();
          refreshDashboardCollectionCreateModalText();
          dashboardCollectionCreateModal.classList.remove("hidden");
          dashboardCollectionCreateModal.setAttribute("aria-hidden", "false");
          document.body.classList.add("modal-open");
          setBackgroundInert(true);
          if (isDashboardCollectionsModalOpen()) {
            setElementModalInert(dashboardCollectionsModal, true);
          }
          dashboardCollectionCreateName?.focus({ preventScroll: true });
        }

        function closeDashboardCollectionCreateModal() {
          if (!dashboardCollectionCreateModal || dashboardCollectionCreateBusy)
            return;
          dashboardCollectionCreateImageRequest += 1;
          dashboardCollectionCreateModal.classList.add("hidden");
          dashboardCollectionCreateModal.setAttribute("aria-hidden", "true");
          dashboardCollectionCreateImagePath = "";
          dashboardCollectionCreatePreviewImage?.removeAttribute("src");
          if (isDashboardCollectionsModalOpen()) {
            setElementModalInert(dashboardCollectionsModal, false);
          }
          dashboardCollectionCreateLastFocus?.focus?.({ preventScroll: true });
          dashboardCollectionCreateLastFocus = null;
          if (!isDashboardCollectionsModalOpen()) {
            document.body.classList.remove("modal-open");
            setBackgroundInert(
              window.__dashboardOpen === true || isSettingsOpen(),
            );
          }
        }

        async function createDashboardCollection() {
          if (dashboardCollectionCreateBusy) return null;
          const name = dashboardCollectionCreateName?.value.trim();
          if (!name) {
            dashboardCollectionCreateName?.focus();
            return null;
          }
          const submit = document.getElementById(
            "dashboardCollectionCreateSubmit",
          );
          dashboardCollectionCreateBusy = true;
          if (submit) submit.disabled = true;
          try {
            const response = await window.api.createCollection({
              name,
              color: dashboardCollectionCreateColor?.value,
              imageSourcePath: dashboardCollectionCreateImagePath,
            });
            if (!response?.success) {
              throw new Error(
                response?.error ||
                  tUi(
                    "alert.configLoadFailed",
                    "Failed to create the collection.",
                  ),
              );
            }
            dashboardCollectionCreateBusy = false;
            closeDashboardCollectionCreateModal();
            await refreshDashboardCollections({ renderModal: true });
            return response.collection || null;
          } finally {
            dashboardCollectionCreateBusy = false;
            if (submit) submit.disabled = false;
          }
        }

        async function renameDashboardCollection(collection) {
          const promptResult = await showAppTextPrompt({
            title: tUi("dashboard.collections.rename", "Rename Collection"),
            message: tUi("dashboard.collections.rename", "Rename Collection"),
            inputLabel: tUi("dashboard.collections.name", "Collection Name"),
            inputValue: collection.name,
            inputRequired: true,
            okText: tUi("dashboard.collections.rename", "Rename"),
            cancelText: tUi("appConfirmCancelBtn", "Cancel"),
          });
          if (!promptResult?.confirmed) {
            if (isDashboardCollectionsModalOpen()) {
              document.body.classList.add("modal-open");
            }
            return;
          }
          const response = await window.api.updateCollection({
            id: collection.id,
            name: promptResult.value,
          });
          if (!response?.success)
            throw new Error(response?.error || "Rename failed.");
          await refreshDashboardCollections({ renderModal: true });
          if (isDashboardCollectionsModalOpen()) {
            document.body.classList.add("modal-open");
          }
        }

        async function deleteDashboardCollection(collection) {
          const confirmed = await safeConfirm({
            title: tUi("dashboard.collections.delete", "Delete Collection"),
            message: tUiFmt(
              "dashboard.collections.deleteConfirm",
              { name: collection.name },
              `Delete collection “${collection.name}”?`,
            ),
          });
          if (!confirmed) {
            if (isDashboardCollectionsModalOpen()) {
              document.body.classList.add("modal-open");
            }
            return;
          }
          const response = await window.api.deleteCollection(collection.id);
          if (!response?.success)
            throw new Error(response?.error || "Delete failed.");
          await refreshDashboardCollections({ renderModal: true });
          if (isDashboardCollectionsModalOpen()) {
            document.body.classList.add("modal-open");
          }
        }

        function renderDashboardCollectionsModal(membershipDraft = null) {
          if (!dashboardCollectionsList) return;
          const scrollTop = dashboardCollectionsList.scrollTop;
          const focusedMembershipId = document.activeElement?.matches?.(
            ".dashboard-collection-membership",
          )
            ? document.activeElement.dataset.collectionId
            : null;
          dashboardCollectionsList.replaceChildren();
          const membershipMode = dashboardCollectionsModalMode === "membership";
          const selectedKeys = new Set(
            dashboardCollectionsModalGames
              .map(makeDashboardCollectionGameKey)
              .filter(Boolean),
          );

          if (!dashboardCollections.length) {
            const empty = document.createElement("p");
            empty.className = "dashboard-collections-empty";
            empty.textContent = tUi(
              "dashboard.collections.empty",
              "No collections found.",
            );
            dashboardCollectionsList.appendChild(empty);
            return;
          }

          for (const collection of dashboardCollections) {
            const row = document.createElement("div");
            row.className = "dashboard-collection-row";
            row.dataset.collectionId = collection.id;

            if (membershipMode) {
              const checkbox = document.createElement("input");
              checkbox.type = "checkbox";
              checkbox.className = "dashboard-collection-membership";
              checkbox.dataset.collectionId = collection.id;
              const collectionKeys = dashboardCollectionKeys.get(collection.id);
              const hasAll =
                selectedKeys.size > 0 &&
                Array.from(selectedKeys).every((key) =>
                  collectionKeys?.has(key),
                );
              const hasAny = Array.from(selectedKeys).some((key) =>
                collectionKeys?.has(key),
              );
              checkbox.checked = hasAll;
              checkbox.indeterminate =
                !hasAll &&
                Array.from(selectedKeys).some((key) =>
                  collectionKeys?.has(key),
                );
              checkbox.dataset.initialState = hasAll
                ? "checked"
                : hasAny
                  ? "mixed"
                  : "unchecked";
              checkbox.dataset.touched = "0";
              if (membershipDraft?.has(collection.id)) {
                checkbox.checked = membershipDraft.get(collection.id);
                checkbox.indeterminate = false;
                checkbox.dataset.touched = "1";
              }
              checkbox.addEventListener("change", () => {
                checkbox.indeterminate = false;
                checkbox.dataset.touched = "1";
              });
              row.appendChild(checkbox);
            }

            const art = document.createElement("div");
            art.className = "dashboard-collection-row-art";
            art.style.setProperty(
              "--collection-color",
              collection.color || "#8be9fd",
            );
            if (collection.imageUrl) {
              const preview = document.createElement("img");
              preview.src = collection.imageUrl;
              preview.alt = "";
              preview.addEventListener("error", () => preview.remove(), {
                once: true,
              });
              art.appendChild(preview);
            }
            row.appendChild(art);

            const details = document.createElement("div");
            details.className = "dashboard-collection-details";
            const name = document.createElement("strong");
            name.textContent = collection.name;
            const count = document.createElement("span");
            count.textContent = tUiFmt(
              "dashboard.collections.gameCount",
              { count: collection.games?.length || 0 },
              `${collection.games?.length || 0} games`,
            );
            details.append(name, count);
            row.appendChild(details);

            if (!membershipMode) {
              const controls = document.createElement("div");
              controls.className = "dashboard-collection-row-controls";
              const buttons = document.createElement("div");
              buttons.className = "dashboard-collection-row-buttons";
              const colorLabel = document.createElement("label");
              colorLabel.className = "dashboard-collection-color-label";
              const colorLabelText = tUi(
                "dashboard.collections.color",
                "Collection Color",
              );
              colorLabel.textContent = `${colorLabelText.replace(/[:：]\s*$/, "")}:`;
              const color = document.createElement("input");
              color.type = "color";
              color.className = "dashboard-collection-color";
              color.value = collection.color || "#8be9fd";
              color.title = tUi(
                "dashboard.collections.color",
                "Collection Color",
              );
              color.addEventListener("change", () => {
                void window.api
                  .updateCollection({
                    id: collection.id,
                    color: color.value,
                  })
                  .then((response) => {
                    if (!response?.success) {
                      throw new Error(response?.error || "Update failed.");
                    }
                    return refreshDashboardCollections({ renderModal: true });
                  })
                  .catch((error) =>
                    showNotification(
                      error?.message || "Update failed.",
                      "#f44336",
                    ),
                  );
              });
              colorLabel.appendChild(color);

              const rename = document.createElement("button");
              rename.type = "button";
              rename.className = "dashboard-collection-row-action";
              rename.textContent = tUi(
                "dashboard.collections.rename",
                "Rename",
              );
              rename.addEventListener("click", () => {
                void renameDashboardCollection(collection)
                  .catch((error) =>
                    showNotification(
                      error?.message || "Rename failed.",
                      "#f44336",
                    ),
                  )
                  .finally(() => {
                    if (isDashboardCollectionsModalOpen()) {
                      document.body.classList.add("modal-open");
                    }
                  });
              });

              const remove = document.createElement("button");
              remove.type = "button";
              remove.className =
                "dashboard-collection-row-action dashboard-collection-delete";
              remove.textContent = tUi(
                "dashboard.collections.delete",
                "Delete",
              );
              remove.addEventListener("click", () => {
                void deleteDashboardCollection(collection)
                  .catch((error) =>
                    showNotification(
                      error?.message || "Delete failed.",
                      "#f44336",
                    ),
                  )
                  .finally(() => {
                    if (isDashboardCollectionsModalOpen()) {
                      document.body.classList.add("modal-open");
                    }
                  });
              });
              const chooseImage = document.createElement("button");
              chooseImage.type = "button";
              chooseImage.className = "dashboard-collection-row-action";
              chooseImage.textContent = tUi(
                "dashboard.collections.chooseImage",
                "Choose Image",
              );
              chooseImage.addEventListener("click", () => {
                void window.api
                  .chooseCollectionImage(
                    collection.id,
                    tUi("dashboard.collections.chooseImage", "Choose Image"),
                  )
                  .then((response) => {
                    if (!response?.success) {
                      throw new Error(
                        response?.error || "Image selection failed.",
                      );
                    }
                    if (!response.canceled) {
                      return refreshDashboardCollections({ renderModal: true });
                    }
                    return undefined;
                  })
                  .catch((error) =>
                    showNotification(
                      error?.message || "Image selection failed.",
                      "#f44336",
                    ),
                  );
              });

              buttons.appendChild(chooseImage);
              if (collection.imageFile) {
                const removeImage = document.createElement("button");
                removeImage.type = "button";
                removeImage.className = "dashboard-collection-row-action";
                removeImage.textContent = tUi(
                  "dashboard.collections.removeImage",
                  "Remove Image",
                );
                removeImage.addEventListener("click", () => {
                  void window.api
                    .removeCollectionImage(collection.id)
                    .then((response) => {
                      if (!response?.success) {
                        throw new Error(
                          response?.error || "Image removal failed.",
                        );
                      }
                      return refreshDashboardCollections({ renderModal: true });
                    })
                    .catch((error) =>
                      showNotification(
                        error?.message || "Image removal failed.",
                        "#f44336",
                      ),
                    );
                });
                buttons.appendChild(removeImage);
              } else {
                const emptyImageAction = document.createElement("span");
                emptyImageAction.className =
                  "dashboard-collection-row-button-placeholder";
                emptyImageAction.setAttribute("aria-hidden", "true");
                buttons.appendChild(emptyImageAction);
              }
              buttons.append(rename, remove);
              controls.append(colorLabel, buttons);
              row.appendChild(controls);
            }
            dashboardCollectionsList.appendChild(row);
          }
          dashboardCollectionsList.scrollTop = scrollTop;
          if (focusedMembershipId) {
            dashboardCollectionsList
              .querySelector(
                `.dashboard-collection-membership[data-collection-id="${CSS.escape(focusedMembershipId)}"]`,
              )
              ?.focus({ preventScroll: true });
          }
        }

        function refreshDashboardCollectionsModalText() {
          const membershipMode = dashboardCollectionsModalMode === "membership";
          dashboardCollectionsTitle.textContent = membershipMode
            ? tUi("dashboard.collections.membership", "Game Collections")
            : tUi("dashboard.collections.manage", "Manage Collections");
          dashboardCollectionsDescription.textContent = membershipMode
            ? tUiFmt(
                "dashboard.collections.gameCount",
                { count: dashboardCollectionsModalGames.length },
                `${dashboardCollectionsModalGames.length} games`,
              )
            : "";
          dashboardCollectionsApplyBtn?.classList.toggle(
            "hidden",
            !membershipMode,
          );
          if (dashboardCollectionsApplyBtn) {
            dashboardCollectionsApplyBtn.textContent = tUi(
              "dashboard.collections.apply",
              "Apply",
            );
          }
          dashboardCollectionsCreateBtn.textContent = tUi(
            "dashboard.collections.create",
            "Create Collection",
          );
        }

        function openDashboardCollectionsModal(mode = "manage", games = []) {
          if (!dashboardCollectionsModal) return;
          dashboardCollectionsModalMode =
            mode === "membership" ? mode : "manage";
          dashboardCollectionsModalGames =
            normalizeDashboardCollectionGames(games);
          dashboardCollectionsLastFocus = document.activeElement;
          refreshDashboardCollectionsModalText();
          renderDashboardCollectionsModal();
          dashboardCollectionsModal.classList.remove("hidden");
          dashboardCollectionsModal.setAttribute("aria-hidden", "false");
          document.body.classList.add("modal-open");
          setBackgroundInert(true);
          dashboardCollectionsCreateBtn?.focus?.({ preventScroll: true });
        }

        async function applyDashboardCollectionMemberships() {
          const games = normalizeDashboardCollectionGames(
            dashboardCollectionsModalGames,
          );
          if (!games.length) return;
          const mutations = [];
          for (const collection of dashboardCollections) {
            const checkbox = dashboardCollectionsList?.querySelector(
              `.dashboard-collection-membership[data-collection-id="${CSS.escape(collection.id)}"]`,
            );
            if (!checkbox || checkbox.dataset.touched !== "1") continue;
            mutations.push(
              checkbox.checked
                ? window.api.addGamesToCollection(collection.id, games)
                : window.api.removeGamesFromCollection(collection.id, games),
            );
          }
          const results = await Promise.all(mutations);
          const failed = results.find((result) => !result?.success);
          if (failed)
            throw new Error(failed.error || "Collection update failed.");
          await refreshDashboardCollections({ applyFilter: true });
          closeDashboardCollectionsModal();
          showNotification(
            tUi("dashboard.collections.updated", "Collections updated."),
            "#4CAF50",
          );
        }

        const selectionCanRemoveFromBlacklist = (entries = []) =>
          !!entries.length &&
          blacklistState.showBlacklisted &&
          entries.every((entry) => entry?.blacklisted === true);

        const updateDashboardSelectionUI = () => {
          const selectedNames = getDashboardSelectionNames();
          const count = selectedNames.length;
          getDashCards(false).forEach((card) =>
            setDashboardCardSelected(
              card,
              dashboardSelection.has(String(card?.dataset?.name || "").trim()),
            ),
          );

          if (!dashboardSelectionBar || !dashboardSelectionSummary) return;
          dashboardSelectionBar.classList.toggle("hidden", count === 0);
          if (!count) {
            dashboardSelectionSummary.textContent = tUi(
              "dashboard.selection.none",
              "0 selected",
            );
            return;
          }
          const visibleCount = getDashboardSelectedVisibleCount();
          dashboardSelectionSummary.textContent = tUiFmt(
            "dashboard.selection.summary",
            { count, visible: visibleCount },
            visibleCount !== count
              ? `${count} selected (${visibleCount} visible)`
              : `${count} selected`,
          );
          const selectedEntries = getDashboardSelectedEntriesFromCards();
          const removeMode = selectionCanRemoveFromBlacklist(selectedEntries);
          if (dashboardSelectionIgnoreBtn) {
            dashboardSelectionIgnoreBtn.textContent = removeMode
              ? tUi(
                  "dashboard.selection.removeBlacklist",
                  "Remove Selected from Blacklist",
                )
              : tUi("dashboard.selection.ignore", "Ignore Selected");
          }
          if (dashboardSelectionDeleteBtn) {
            dashboardSelectionDeleteBtn.textContent = tUi(
              "dashboard.selection.delete",
              "Delete Selected",
            );
          }
          if (dashboardSelectionClearBtn) {
            dashboardSelectionClearBtn.textContent = tUi(
              "dashboard.selection.clear",
              "Clear",
            );
          }
          if (dashboardSelectionCollectionBtn) {
            dashboardSelectionCollectionBtn.textContent = tUi(
              "dashboard.collections.membership",
              "Game Collections",
            );
          }
        };

        const toggleDashboardSelectionForCard = (card) => {
          const name = String(card?.dataset?.name || "").trim();
          if (!name) return;
          if (dashboardSelection.has(name)) {
            dashboardSelection.delete(name);
          } else {
            dashboardSelection.add(name);
          }
          updateDashboardSelectionUI();
        };

        const clearDashboardSelection = () => {
          if (!dashboardSelection.size) return;
          dashboardSelection.clear();
          updateDashboardSelectionUI();
        };

        const selectAllVisibleDashboardCards = () => {
          const visibleCards = getDashCards(true);
          for (const card of visibleCards) {
            const name = String(card?.dataset?.name || "").trim();
            if (name) dashboardSelection.add(name);
          }
          updateDashboardSelectionUI();
        };

        const getDashboardSelectionEntriesSnapshot = (names = []) => {
          const selected = Array.isArray(names)
            ? names.map((name) => String(name || "").trim()).filter(Boolean)
            : [];
          if (!selected.length) return [];

          const cardByName = new Map(
            getDashCards(false).map((card) => [
              String(card?.dataset?.name || "").trim(),
              card,
            ]),
          );
          return selected.map((name) => {
            const card = cardByName.get(name) || null;
            return {
              name,
              displayName: String(card?.dataset?.display || name).trim(),
              appid: String(card?.dataset?.appid || "").trim(),
              platform: String(card?.dataset?.platform || "").trim() || null,
              blacklisted: card?.dataset?.blacklisted === "1",
            };
          });
        };

        const resolveDashboardSelectionEntries = async (names = []) => {
          const selected = getDashboardSelectionEntriesSnapshot(names);
          if (!selected.length) return [];

          return Promise.all(
            selected.map(async (entry) => {
              let cfg = null;
              if (!entry.appid || !entry.platform || !entry.displayName) {
                cfg = await getConfigCached(entry.name);
              }
              const appid = String(entry.appid || cfg?.appid || "").trim();
              const platform =
                String(entry.platform || cfg?.platform || "").trim() || null;
              return {
                name: entry.name,
                displayName: String(
                  entry.displayName || cfg?.displayName || entry.name,
                ).trim(),
                appid,
                platform,
                blacklisted: appid
                  ? isAppIdInBlacklist(appid, platform)
                  : entry.blacklisted,
              };
            }),
          );
        };

        const ignoreDashboardSelection = async () => {
          const selectionNames = getDashboardSelectionNames();
          const entries = getDashboardSelectionEntriesSnapshot(selectionNames);
          if (!entries.length) return;

          const removeMode = selectionCanRemoveFromBlacklist(entries);
          const resolvedEntries =
            await resolveDashboardSelectionEntries(selectionNames);
          const actionable = resolvedEntries.filter((entry) => entry.appid);
          if (!actionable.length) {
            alert(
              tUi(
                "alert.missingAppIdConfig",
                "Missing AppID for this configuration.",
              ),
            );
            return;
          }
          const confirmed = await safeConfirm({
            title: removeMode
              ? tUi(
                  "confirm.blacklistRemoveBulk.title",
                  "Remove selected from blacklist",
                )
              : tUi("confirm.blacklistBulk.title", "Ignore selected games"),
            message: removeMode
              ? tUiFmt(
                  "confirm.blacklistRemoveBulk.message",
                  { count: actionable.length },
                  `Remove ${actionable.length} selected games from blacklist?`,
                )
              : tUiFmt(
                  "confirm.blacklistBulk.message",
                  { count: entries.length },
                  `Ignore ${entries.length} selected games and stop tracking them?`,
                ),
          });
          if (!confirmed) return;

          await safeRefocus();

          let latestPayload = null;
          const failures = [];
          for (const entry of actionable) {
            try {
              const response = await window.api.blacklistConfig({
                configName: entry.name,
                appid: entry.appid,
                platform: entry.platform,
                scopes: getBlacklistMutationScopes(
                  entry.appid,
                  entry.platform,
                  removeMode,
                ),
                remove: removeMode,
              });
              if (response?.success) {
                localStorage.removeItem(`${DASH_PROGRESS_PREFIX}${entry.name}`);
                localStorage.removeItem(`${IMG_CACHE_PREFIX}${entry.name}`);
                clearDashboardImageCacheByAppId(entry.appid);
                if (response?.blacklistPayload) {
                  latestPayload = response.blacklistPayload;
                }
              } else {
                failures.push(
                  `${entry.displayName}: ${response?.error || "blacklist-update-failed"}`,
                );
              }
            } catch (error) {
              failures.push(
                `${entry.displayName}: ${error?.message || String(error)}`,
              );
            }
          }

          if (latestPayload) {
            applyBlacklistPayload(latestPayload);
          } else {
            await syncBlacklistList();
          }
          if (typeof reloadConfigsDropdown === "function") {
            await reloadConfigsDropdown(true);
          }
          clearDashboardSelection();
          await buildDashboard();
          if (failures.length) {
            alert(failures.join("\n"));
          }
        };

        const deleteDashboardSelection = async () => {
          const entries = getDashboardSelectionEntriesSnapshot(
            getDashboardSelectionNames(),
          );
          if (!entries.length) return;
          const deleted = await deleteConfigsBulk(entries);
          if (deleted) {
            clearDashboardSelection();
          }
        };

        let __dashNav = { index: 0, cols: 1 };
        let __gpLoopId = null;
        let __dashboardUserScrollSeq = 0;
        let __dashboardLastUserScrollAt = 0;
        let __dashboardDeferredSortTimer = null;
        let __dashboardDeferredBuildTimer = null;

        function markDashboardUserScroll() {
          if (!window.__dashboardOpen) return;
          __dashboardUserScrollSeq += 1;
          __dashboardLastUserScrollAt = performance.now();
        }

        function isDashboardUserScrolling(ms = 450) {
          return (
            window.__dashboardOpen &&
            performance.now() - __dashboardLastUserScrollAt < ms
          );
        }

        function scheduleDashboardDeferredBuild(reason = "deferred") {
          if (__dashboardDeferredBuildTimer) {
            clearTimeout(__dashboardDeferredBuildTimer);
          }
          __dashboardDeferredBuildTimer = setTimeout(() => {
            __dashboardDeferredBuildTimer = null;
            if (!window.__dashboardOpen) {
              window.__dashboardNeedsRebuild = true;
              return;
            }
            if (isDashboardUserScrolling(650)) {
              scheduleDashboardDeferredBuild(reason);
              return;
            }
            buildDashboard().catch(() => {});
          }, 700);
        }

        function shouldDeferDashboardBuildForScroll() {
          return (
            window.__dashboardOpen &&
            gridEl?.children?.length > 0 &&
            isDashboardUserScrolling(650)
          );
        }

        window.__markDashboardUserScroll = markDashboardUserScroll;

        (function installDashboardScrollActivityMarkers() {
          const body = document.getElementById("dashboardBody");
          if (!body || body.__dashboardScrollActivityInstalled) return;
          body.__dashboardScrollActivityInstalled = true;
          body.addEventListener("wheel", markDashboardUserScroll, {
            passive: true,
            capture: true,
          });
          body.addEventListener("touchmove", markDashboardUserScroll, {
            passive: true,
            capture: true,
          });
        })();

        function getDashCards(onlyVisible = true) {
          const all = Array.from(gridEl.querySelectorAll(".dash-card"));
          if (!onlyVisible) return all;
          return all.filter(
            (c) =>
              c.offsetParent !== null && getComputedStyle(c).display !== "none",
          );
        }

        function computeGridCols() {
          // Count columns from computed grid-template-columns
          const s = window.getComputedStyle(gridEl);
          const cols = (s.gridTemplateColumns || "")
            .split(" ")
            .filter(Boolean).length;
          __dashNav.cols = Math.max(1, cols || 1);
          return __dashNav.cols;
        }

        function focusCardAt(idx) {
          const cards = getDashCards();
          if (!cards.length) return;
          const n = cards.length;
          __dashNav.index = ((idx % n) + n) % n; // wrap
          const el = cards[__dashNav.index];
          setActiveCard(el.getAttribute("data-name") || "");
          el.focus({ preventScroll: true });
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
          const play = el.querySelector(".dash-play");
          for (const control of gridEl.querySelectorAll(".dash-play.force-show")) {
            if (control !== play) control.classList.remove("force-show");
          }
          play?.classList.add("force-show");
        }

        function moveFocus(delta) {
          focusCardAt(__dashNav.index + delta);
        }

        function focusFirstVisibleDashCard() {
          if (window.DashboardNavigation) return window.DashboardNavigation.firstVisible();
          if (!window.__dashboardOpen) return null;
          const body = document.getElementById("dashboardBody");
          const grid = document.getElementById("dashboardGrid");
          if (!body || !grid) return null;
          const bodyRect = body.getBoundingClientRect();
          const cards = Array.from(grid.querySelectorAll(".dash-card"))
            .filter(
              (card) =>
                card.offsetParent !== null &&
                getComputedStyle(card).display !== "none",
            )
            .map((card) => ({ card, rect: card.getBoundingClientRect() }));
          if (!cards.length) return null;

          const within = (rect, strict = false) =>
            strict
              ? rect.top >= bodyRect.top + 1 &&
                rect.bottom <= bodyRect.bottom - 1
              : rect.bottom > bodyRect.top + 1 &&
                rect.top < bodyRect.bottom - 1;

          const fullyVisible = cards.filter(({ rect }) => within(rect, true));
          const usable = fullyVisible.length
            ? fullyVisible
            : cards.filter(({ rect }) => within(rect));
          if (!usable.length) return null;

          usable.sort((a, b) =>
            a.rect.top !== b.rect.top
              ? a.rect.top - b.rect.top
              : a.rect.left - b.rect.left,
          );
          const topEdge = usable[0].rect.top;
          const row = usable
            .filter(({ rect }) => Math.abs(rect.top - topEdge) <= 5)
            .sort((a, b) => a.rect.left - b.rect.left);

          const el = (row[0] || usable[0]).card;
          if (!el) return null;

          const name = el.getAttribute("data-name") || "";
          if (name) setActiveCard(name);
          try {
            const all = getDashCards(false);
            __dashNav.index = Math.max(0, all.indexOf(el));
          } catch {}

          el.focus({ preventScroll: true });
          return el;
        }
        window.focusFirstVisibleDashCard = focusFirstVisibleDashCard;

        function captureDashboardScrollAnchor() {
          if (!window.__dashboardOpen) return null;
          const body = document.getElementById("dashboardBody");
          const grid = document.getElementById("dashboardGrid");
          if (!body || !grid || !grid.children.length) return null;
          const bodyRect = body.getBoundingClientRect();
          const cards = Array.from(grid.querySelectorAll(".dash-card"))
            .filter(
              (card) =>
                card.offsetParent !== null &&
                getComputedStyle(card).display !== "none",
            )
            .map((card) => ({ card, rect: card.getBoundingClientRect() }))
            .filter(
              ({ rect }) =>
                rect.bottom > bodyRect.top + 1 &&
                rect.top < bodyRect.bottom - 1,
            )
            .sort((a, b) =>
              a.rect.top !== b.rect.top
                ? a.rect.top - b.rect.top
                : a.rect.left - b.rect.left,
            );
          const anchor = cards[0] || null;
          return {
            name: anchor?.card?.dataset?.name || "",
            offset: anchor ? anchor.rect.top - bodyRect.top : 0,
            scrollTop: body.scrollTop,
            userScrollSeq: __dashboardUserScrollSeq,
          };
        }

        let __dashboardScrollRestoreSeq = 0;
        function restoreDashboardScrollAnchor(anchor) {
          if (!anchor || !window.__dashboardOpen) return;
          if (anchor.userScrollSeq !== __dashboardUserScrollSeq) return;
          const restoreSeq = ++__dashboardScrollRestoreSeq;
          const apply = (expectedScrollTop = null) => {
            const body = document.getElementById("dashboardBody");
            const grid = document.getElementById("dashboardGrid");
            if (!body || !grid) return null;
            if (anchor.userScrollSeq !== __dashboardUserScrollSeq) return null;
            if (
              expectedScrollTop !== null &&
              Math.abs(body.scrollTop - expectedScrollTop) > 2
            ) {
              return null;
            }
            const name = String(anchor.name || "").trim();
            const card = name
              ? grid.querySelector(
                  `.dash-card[data-name="${CSS.escape(name)}"]`,
                )
              : null;
            let targetScrollTop = Number(anchor.scrollTop || 0);
            if (
              card &&
              card.offsetParent !== null &&
              getComputedStyle(card).display !== "none"
            ) {
              const bodyRect = body.getBoundingClientRect();
              const rect = card.getBoundingClientRect();
              targetScrollTop =
                body.scrollTop + rect.top - bodyRect.top - (anchor.offset || 0);
            }
            body.scrollTop = Math.max(0, targetScrollTop);
            return body.scrollTop;
          };
          const appliedScrollTop = apply();
          if (appliedScrollTop === null) return;
          requestAnimationFrame(() => {
            if (restoreSeq !== __dashboardScrollRestoreSeq) return;
            apply(appliedScrollTop);
          });
        }

        function requestDashboardSortAndFilter(options = {}) {
          const reason = String(options?.reason || "").trim();
          const deferWhileScrolling = options?.deferWhileScrolling !== false;
          if (
            deferWhileScrolling &&
            window.__dashboardOpen &&
            isDashboardUserScrolling()
          ) {
            if (__dashboardDeferredSortTimer) {
              clearTimeout(__dashboardDeferredSortTimer);
            }
            __dashboardDeferredSortTimer = setTimeout(() => {
              __dashboardDeferredSortTimer = null;
              if (!window.__dashboardOpen) return;
              applyDashboardSortAndFilter({
                preserveScroll: true,
                reason: reason || "deferred-scroll-sort",
              });
            }, 520);
            return;
          }
          applyDashboardSortAndFilter(options);
        }

        let dashboardPlaytime = new Map(), dashboardPlaytimeLoad = null;
        const dashboardPlaytimeRevisions = new Map();
        let dashboardPlaytimeRevision = 0;
        function getDashboardCardPlaytimeMs(configName) {
          const raw = String(configName || "").trim();
          const safe = sanitizeOptionalConfigName(raw);
          const val =
            (safe && dashboardPlaytime.get(safe)) ||
            (raw && dashboardPlaytime.get(raw)) ||
            0;
          const ms = Number(val);
          return Number.isFinite(ms) && ms > 0 ? ms : 0;
        }
        function applyDashboardCardPlaytime(card, totalMs) {
          const value = card?.querySelector(".dash-stats-playtime");
          if (value) value.textContent = PlaytimeDuration.formatMinutes(totalMs);
        }
        window.updateDashboardCardPlaytime = (configName, totalMs) => {
          const name = sanitizeOptionalConfigName(configName), value = Number(totalMs);
          if (!name || !Number.isFinite(value)) return;
          dashboardPlaytime.set(name, Math.max(0, value));
          dashboardPlaytimeRevisions.set(name, ++dashboardPlaytimeRevision);
          const card = gridEl?.querySelector(`.dash-card[data-name="${CSS.escape(name)}"]`);
          applyDashboardCardPlaytime(card, value);
          refreshDashboardHeaderCountsFromGrid();
        };
        function refreshDashboardPlaytime() {
          if (dashboardPlaytimeLoad) return dashboardPlaytimeLoad;
          const revision = dashboardPlaytimeRevision;
          dashboardPlaytimeLoad = (async () => {
            try {
              const snapshot = await window.api.getPlaytimeTotalsSnapshot?.();
              if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return;
              const next = new Map();
              for (const [configName, info] of Object.entries(snapshot)) {
                const name = sanitizeOptionalConfigName(configName), value = Number(typeof info === "number" ? info : info?.totalMs);
                if (name) next.set(name, Number.isFinite(value) ? Math.max(0, value) : 0);
              }
              // An edit/session event received during this read is newer.
              for (const [name, version] of dashboardPlaytimeRevisions) if (version > revision) next.set(name, dashboardPlaytime.get(name) || 0);
              dashboardPlaytime = next;
              for (const card of gridEl?.querySelectorAll(".dash-card") || []) {
                applyDashboardCardPlaytime(card, next.get(sanitizeOptionalConfigName(card.dataset.name)) || 0);
              }
              refreshDashboardHeaderCountsFromGrid();
            } catch (error) {
              console.warn("Failed to load Dashboard playtime:", error);
            } finally { dashboardPlaytimeLoad = null; }
          })();
          return dashboardPlaytimeLoad;
        }

        let dashboardLastPlayed = new Map();
        const dashboardLastPlayedRevisions = new Map();
        let dashboardLastPlayedRevision = 0;
        let dashboardLastPlayedLoaded = false;
        let dashboardLastPlayedLoad = null;
        const validLastPlayedTime = (value) =>
          Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

        function refreshDashboardLastPlayed() {
          if (dashboardLastPlayedLoad) return dashboardLastPlayedLoad;
          const revision = dashboardLastPlayedRevision;
          dashboardLastPlayedLoad = (async () => {
            try {
              const snapshot = await window.api.getLastPlayedSnapshot();
              if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return;
              const next = new Map();
              for (const [name, timestamp] of Object.entries(snapshot)) {
                const ts = validLastPlayedTime(timestamp);
                const clean = sanitizeOptionalConfigName(name);
                if (clean) next.set(clean, Math.max(next.get(clean) || 0, ts));
                const rawKey = String(name || "").trim();
                if (rawKey && rawKey !== clean) {
                  next.set(rawKey, Math.max(next.get(rawKey) || 0, ts));
                }
              }
              // Events received during the IPC read take precedence over its snapshot.
              for (const [name, version] of dashboardLastPlayedRevisions) {
                if (version > revision) next.set(name, dashboardLastPlayed.get(name) || 0);
              }
              dashboardLastPlayed = next;
              dashboardLastPlayedLoaded = true;
              if (window.__dashboardOpen && getMultiSortState().lastPlayed !== "off") {
                requestDashboardSortAndFilter({ preserveScroll: true, reason: "last-played-loaded" });
              }
            } catch (error) {
              console.warn("Failed to load Dashboard last played:", error);
            } finally {
              dashboardLastPlayedLoad = null;
            }
          })();
          return dashboardLastPlayedLoad;
        }

        window.api.onLastPlayedUpdate?.((payload = {}) => {
          const name = sanitizeOptionalConfigName(payload.configName);
          if (!name) return;
          const rawTs =
            payload.lastPlayedAt ??
            payload.updatedAt ??
            (payload.lastPlayed && typeof payload.lastPlayed === "object"
              ? payload.lastPlayed[name] ?? payload.lastPlayed[payload.configName]
              : payload.lastPlayed);
          dashboardLastPlayed.set(name, validLastPlayedTime(rawTs));
          dashboardLastPlayedRevisions.set(name, ++dashboardLastPlayedRevision);
          if (window.__dashboardOpen && getMultiSortState().lastPlayed !== "off") {
            requestDashboardSortAndFilter({ preserveScroll: true, reason: "last-played-update" });
          }
        });

        async function openDashboard() {
          if (isSettingsOpen()) {
            return;
          }
          window.DashboardExperience?.clearMainBackground?.();
          dashboard.classList.add("open");
          scheduleDashSize();
          document.body.style.overflow = "hidden";
          window.__dashboardOpen = true;
          // Restore the saved view independently of the asynchronous config build.
          renderDashboardCollectionGallery();
          updateSortIconsUI();
          if (getMultiSortState().lastPlayed !== "off") {
            await refreshDashboardLastPlayed();
          }
          if (!dashboardCollectionsLoaded) {
            void ensureDashboardCollectionsLoaded();
          }
          try {
            window.api?.setDashboardOpen?.(true);
          } catch {}
          setBackgroundInert(true);
          const needsBuild =
            window.__dashboardNeedsRebuild === true ||
            window.__dashboardReady !== true ||
            !gridEl?.children?.length;
          if (needsBuild) {
            await buildDashboard();
          } else {
            void refreshDashboardPlaytime();
            void refreshDashboardPlayButtons();
          }
          enableDashboardHoverSync();
          requestAnimationFrame(() => {
            try {
              refocusDashboard();
            } catch {}
            if (dashboardBody) dashboardBody.scrollTop = dashboardScrollTop;
          });
          if (window.__dashboardReady === true) {
            startDashboardPoll();
          } else {
            dashboardPollDeferredUntilReady = true;
          }
          installBgScrollBlockers();
        }
        function closeDashboard() {
          if (isSettingsOpen()) {
            return;
          }
          window.__closeDashboardFloatingSelect?.();
          const sortMenu = document.getElementById("dashboardSortMenu");
          const platformMenu = document.getElementById("dashboardPlatformMenu");
          if (sortMenu) sortMenu.open = false;
          if (platformMenu) platformMenu.open = false;
          if (dashboardViewModeSelect) dashboardViewModeSelect.open = false;
          if (dashboardBody) dashboardScrollTop = dashboardBody.scrollTop;
          dashboard.classList.remove("open");
          document.body.style.overflow = "";
          window.__dashboardOpen = false;
          dashboardPollDeferredUntilReady = false;
          try {
            window.api?.setDashboardOpen?.(false);
          } catch {}
          closeDashboardContextMenu();
          clearDashboardSelection();
          clearDashboardSearch();
          stopDashboardPoll();
          if (__dashboardDeferredSortTimer) {
            clearTimeout(__dashboardDeferredSortTimer);
            __dashboardDeferredSortTimer = null;
          }
          if (__dashboardDeferredBuildTimer) {
            clearTimeout(__dashboardDeferredBuildTimer);
            __dashboardDeferredBuildTimer = null;
          }
          setBackgroundInert(false);
          removeBgScrollBlockers();
        }
        window.openDashboard = openDashboard;
        window.closeDashboard = closeDashboard;
        window.dashboardFocusCardAt = focusCardAt;

        let startupDashboardAutoOpenPending = false;
        let startupDashboardOpenTriggered = false;

        function shouldAutoOpenDashboardOnStartup() {
          return window.__dashboardShowOnStart === true;
        }

        function maybePrepareDashboardForStartup() {
          if (!shouldAutoOpenDashboardOnStartup()) {
            startupDashboardAutoOpenPending = false;
            startupDashboardOpenTriggered = false;
            return;
          }
          if (
            window.__uiConfigsReady !== true ||
            window.__uiPresetsReady !== true
          ) {
            return;
          }
          startupDashboardAutoOpenPending = true;
        }

        async function maybeOpenDashboardAfterStartupPrepare() {
          if (!startupDashboardAutoOpenPending) return;
          if (!shouldAutoOpenDashboardOnStartup()) {
            startupDashboardAutoOpenPending = false;
            startupDashboardOpenTriggered = false;
            return;
          }
          if (window.__bootDone !== true) return;
          // Open dashboard only after boot overlay is gone.
          if (document.body.classList.contains("booting")) return;
          if (window.__dashboardOpen) {
            startupDashboardOpenTriggered = true;
            startupDashboardAutoOpenPending = false;
            return;
          }
          if (startupDashboardOpenTriggered) return;
          startupDashboardOpenTriggered = true;
          startupDashboardAutoOpenPending = false;
          try {
            await window.openDashboard?.();
          } catch {}
        }

        window.__prepareDashboardForStartup = maybePrepareDashboardForStartup;
        window.__maybeOpenStartupDashboard =
          maybeOpenDashboardAfterStartupPrepare;

        // polling to refresh card progress in near-real-time
        const DASH_POLL_DEFAULT_MS = 4000;
        const DASH_POLL_SLOW_MS = 12000;
        const DASH_POLL_BATCH_SIZE = 20;
        const DASH_POLL_YIELD_MS = 0;
        const DASH_POLL_SAFETY_MS = 60000;
        const DASH_POLL_SAFETY_BATCH_SIZE = 40;
        let __dashboardPollId = null;
        let __dashboardPollActive = false;
        let __dashboardPollPaused = false;
        let __dashboardPollInterval = DASH_POLL_DEFAULT_MS;
        let __dashboardPollSkipped = false;
        let __dashboardSafetyValidationAt = Date.now();
        let __dashboardSafetyCursor = 0;
        window.__notificationBusy = false;
        async function yieldDashboardPoll() {
          if (DASH_POLL_YIELD_MS > 0) {
            await new Promise((resolve) =>
              setTimeout(resolve, DASH_POLL_YIELD_MS),
            );
            return;
          }
          if ("scheduler" in window && "yield" in window.scheduler) {
            await window.scheduler.yield();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        async function runDashboardPollCycle() {
          if (__dashboardPollActive) return;
          __dashboardPollActive = true;
          try {
            if (!window.__dashboardOpen || window.__notificationBusy) {
              __dashboardPollSkipped = true;
              return;
            }

            let anyChange = false;
            let processed = 0;
            const now = Date.now();
            const pendingEntries = Array.from(
              dashboardSummaryValidationQueue.entries(),
            );
            for (const [cfgName, state] of pendingEntries) {
              if (processed >= DASH_POLL_BATCH_SIZE) break;
              if (!window.__dashboardOpen || window.__notificationBusy) {
                __dashboardPollSkipped = true;
                break;
              }
              if (Number(state?.nextAttemptAt || 0) > now) continue;
              const card = gridEl?.querySelector(
                `.dash-card[data-name="${CSS.escape(cfgName)}"]`,
              );
              if (!card) {
                completeDashboardSummaryValidation(cfgName);
                continue;
              }

              try {
                const refreshed = await refreshDashboardCardProgress(cfgName, {
                  clearSchema: state?.clearSchema === true,
                  skipSort: true,
                  reason: "dashboard-summary-invalidated",
                });
                const verified =
                  dashboardSummaryCache.get(cfgName)?.verified === true;
                const currentValidation =
                  dashboardSummaryValidationQueue.get(cfgName);
                if (refreshed && verified) {
                  if (currentValidation === state) {
                    completeDashboardSummaryValidation(cfgName);
                  }
                  anyChange = true;
                } else if (currentValidation === state) {
                  const attempts =
                    Math.max(0, Number(state?.attempts) || 0) + 1;
                  dashboardSummaryValidationQueue.set(cfgName, {
                    clearSchema: state?.clearSchema === true,
                    attempts,
                    nextAttemptAt:
                      Date.now() + Math.min(60000, 4000 * 2 ** (attempts - 1)),
                  });
                }
              } catch {
                if (dashboardSummaryValidationQueue.get(cfgName) === state) {
                  const attempts =
                    Math.max(0, Number(state?.attempts) || 0) + 1;
                  dashboardSummaryValidationQueue.set(cfgName, {
                    clearSchema: state?.clearSchema === true,
                    attempts,
                    nextAttemptAt:
                      Date.now() + Math.min(60000, 4000 * 2 ** (attempts - 1)),
                  });
                }
              }
              processed += 1;
              await yieldDashboardPoll();
            }

            if (anyChange) {
              try {
                window.applyDashboardSortAndFilter?.();
              } catch {}
            }

            if (
              now - __dashboardSafetyValidationAt >= DASH_POLL_SAFETY_MS &&
              typeof window.api?.validateDashboardSummary === "function"
            ) {
              __dashboardSafetyValidationAt = now;
              const names = Array.from(
                gridEl?.querySelectorAll(".dash-card") || [],
                (card) => String(card.getAttribute("data-name") || "").trim(),
              ).filter(Boolean);
              if (names.length) {
                const count = Math.min(
                  DASH_POLL_SAFETY_BATCH_SIZE,
                  names.length,
                );
                const start = __dashboardSafetyCursor % names.length;
                const batch = Array.from(
                  { length: count },
                  (_unused, offset) => names[(start + offset) % names.length],
                );
                __dashboardSafetyCursor = (start + count) % names.length;
                const validationRes = await window.api
                  .validateDashboardSummary(batch)
                  .catch(() => null);
                const validatedEntries = validationRes?.entries;
                if (validatedEntries && typeof validatedEntries === "object") {
                  let changedValidated = false;
                  let deadline = performance.now() + 50;
                  for (const [cfgName, rawEntry] of Object.entries(
                    validatedEntries,
                  )) {
                    if (applyDashboardSummaryEntryToCard(cfgName, rawEntry)) {
                      changedValidated = true;
                    }
                    if (performance.now() >= deadline) {
                      await yieldDashboardPoll();
                      deadline = performance.now() + 50;
                    }
                  }
                  if (changedValidated && window.__dashboardOpen) {
                    refreshDashboardHeaderCountsFromGrid();
                    requestDashboardSortAndFilter({
                      reason: "dashboard-summary-validated",
                    });
                  }
                }
              }
            }

            // after a slow cycle, return to default cadence
            if (
              __dashboardPollInterval !== DASH_POLL_DEFAULT_MS &&
              !__dashboardPollPaused
            ) {
              stopDashboardPoll();
              __dashboardPollInterval = DASH_POLL_DEFAULT_MS;
              startDashboardPoll();
            }
          } catch (e) {
            console.error(
              tUi("log.dashboardPollError", "Dashboard poll error:"),
              e,
            );
          } finally {
            __dashboardPollActive = false;
          }
        }
        function scheduleDashboardValidationPoll(delayMs = 0) {
          if (
            dashboardValidationKickTimer ||
            __dashboardPollPaused ||
            !window.__dashboardOpen
          ) {
            return;
          }
          dashboardValidationKickTimer = setTimeout(
            () => {
              dashboardValidationKickTimer = null;
              runDashboardPollCycle().catch(() => {});
            },
            Math.max(0, Number(delayMs) || 0),
          );
        }
        function startDashboardPoll() {
          if (__dashboardPollPaused) return;
          if (__dashboardPollId) return;
          __dashboardPollId = setInterval(() => {
            runDashboardPollCycle().catch(() => {});
          }, __dashboardPollInterval);
          if (dashboardSummaryValidationQueue.size) {
            scheduleDashboardValidationPoll(0);
          }
        }
        function stopDashboardPoll() {
          if (dashboardValidationKickTimer) {
            clearTimeout(dashboardValidationKickTimer);
            dashboardValidationKickTimer = null;
          }
          if (!__dashboardPollId) return;
          clearInterval(__dashboardPollId);
          __dashboardPollId = null;
          __dashboardPollActive = false;
        }
        function pauseDashboardPoll() {
          __dashboardPollPaused = true;
          stopDashboardPoll();
        }
        function resumeDashboardPoll() {
          __dashboardPollPaused = false;
          if (window.__dashboardOpen) startDashboardPoll();
        }

        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            stopDashboardPoll?.();
          } else if (window.__dashboardOpen) {
            startDashboardPoll?.();
          }
        });

        function setActiveCard(name, preferredCard = null) {
          const matches = name == null ? [] : [...document.querySelectorAll(
            `#dashboardBody .dash-card[data-name="${window.CSS?.escape ? CSS.escape(String(name)) : String(name).replace(/["\\]/g, "\\$&")}"]`,
          )];
          const visible = card => window.DashboardNavigation?.visible(card) ?? !!card?.getClientRects().length;
          const focused = document.activeElement?.closest(".dash-card");
          const target = matches.includes(preferredCard) && visible(preferredCard) ? preferredCard
            : matches.includes(focused) && visible(focused) ? focused
            : matches.find(card => card.classList.contains("active") && visible(card)) || matches.find(visible);
          for (const card of document.querySelectorAll("#dashboardBody .dash-card.active")) {
            if (card !== target) card.classList.remove("active");
          }
          if (target && !target.classList.contains("active")) target.classList.add("active");
          const targetPlay = target?.querySelector(".dash-play") || null;
          for (const control of document.querySelectorAll("#dashboardBody .dash-play.force-show")) {
            if (control !== targetPlay) control.classList.remove("force-show");
          }
        }

        function getDashboardContextCard() {
          if (window.DashboardNavigation) return window.DashboardNavigation.focusedCard();
          const focused = document.querySelector(
            "#dashboardGrid .dash-card:focus",
          );
          const active = document.querySelector(
            "#dashboardGrid .dash-card.active",
          );
          return (
            focused ||
            active ||
            document.querySelector("#dashboardGrid .dash-card")
          );
        }

        function getDashboardMenuItems() {
          if (!dashboardContextMenu) return [];
          return Array.from(
            dashboardContextMenu.querySelectorAll(".dash-menu-item"),
          ).filter((btn) => !btn.disabled && btn.offsetParent !== null);
        }

        function setMenuItemDisabled(btn, disabled) {
          if (!btn) return;
          btn.disabled = !!disabled;
          btn.setAttribute("aria-disabled", disabled ? "true" : "false");
          btn.classList.toggle("is-disabled", !!disabled);
        }

        function setMenuItemVisible(btn, visible) {
          if (!btn) return;
          btn.hidden = !visible;
          btn.style.display = visible ? "" : "none";
          btn.setAttribute("aria-hidden", visible ? "false" : "true");
          if (!visible) setMenuItemDisabled(btn, true);
        }

        function populateDashboardLanguageMenu() {
          if (!dashboardMenuLanguageSelect || !languageSelect) return;
          const menuLabel = tUi(
            "label.achievementsLanguages",
            "Achievements Languages",
          );
          if (dashboardMenuLanguages) {
            dashboardMenuLanguages.textContent = menuLabel;
            dashboardMenuLanguages.title = menuLabel;
            dashboardMenuLanguages.setAttribute("aria-label", menuLabel);
          }
          dashboardMenuLanguageControl?.setAttribute("aria-label", menuLabel);
          dashboardMenuLanguageSelect.setAttribute("aria-label", menuLabel);

          const placeholder = document.createElement("option");
          placeholder.value = "";
          placeholder.disabled = true;
          placeholder.selected = true;
          placeholder.textContent = tUi(
            "option.languageSelect.placeholder",
            "Select language",
          );

          const globalOption = document.createElement("option");
          globalOption.value = ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE;
          globalOption.textContent = tUi(
            "option.languageSelect.__global__",
            "Use Global Default",
          );

          const languageOptions = Array.from(languageSelect.options || [])
            .filter(
              (option) =>
                option.value &&
                option.value !== ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE,
            )
            .map((option) => option.cloneNode(true));
          dashboardMenuLanguageSelect.replaceChildren(
            placeholder,
            globalOption,
            ...languageOptions,
          );
          dashboardMenuLanguageSelect.value = "";
          dashboardMenuLanguageSelect.disabled = false;
          dashboardMenuLanguageSelect.size = 1;
          delete dashboardMenuLanguageSelect.dataset.controllerOpen;
          dashboardMenuLanguageControl?.classList.add("hidden");
          dashboardMenuLanguageControl?.setAttribute("aria-hidden", "true");
          dashboardMenuRemoveCollectionChoices?.classList.add("hidden");
          closeDashboardCoverMenu();
        }

        function updateDashboardLanguageCache(configName, language) {
          const safeName = String(configName || "").trim();
          if (!safeName) return;
          const normalized = language ? normalizeLangValue(language) : "";
          const updateEntry = (entry) => {
            if (!entry || typeof entry !== "object") return;
            if (normalized) entry.language = normalized;
            else delete entry.language;
          };
          updateEntry(configMetaIndex.get(safeName));
          updateEntry(dashboardConfigCache.get(safeName));
          if (String(lastSelectedConfigMeta?.name || "").trim() === safeName) {
            updateEntry(lastSelectedConfigMeta);
          }
        }

        async function applyDashboardAchievementLanguage(names, language) {
          const configNames = Array.from(
            new Set(
              (Array.isArray(names) ? names : [])
                .map((name) => String(name || "").trim())
                .filter(Boolean),
            ),
          );
          if (!configNames.length) return;

          const useGlobal = language === ACHIEVEMENT_GLOBAL_LANGUAGE_VALUE;
          const normalized = useGlobal ? "" : normalizeLangValue(language);
          const results = [];
          const languageUpdateConcurrency = 4;
          for (
            let offset = 0;
            offset < configNames.length;
            offset += languageUpdateConcurrency
          ) {
            const batch = configNames.slice(
              offset,
              offset + languageUpdateConcurrency,
            );
            const batchResults = await Promise.all(
              batch.map(async (configName) => {
                try {
                  const result = await window.api.setConfigAchievementLanguage(
                    configName,
                    useGlobal ? null : normalized,
                  );
                  return { configName, result };
                } catch (error) {
                  return {
                    configName,
                    result: {
                      success: false,
                      error: error?.message || String(error),
                    },
                  };
                }
              }),
            );
            results.push(...batchResults);
          }

          const succeeded = results.filter(
            ({ result }) => result?.success === true,
          );
          const failed = results.filter(
            ({ result }) => result?.success !== true,
          );
          for (const { configName } of succeeded) {
            updateDashboardLanguageCache(configName, normalized);
          }

          const activeConfigName = String(configList?.value || "").trim();
          const activeResult = succeeded.find(
            ({ configName }) => configName === activeConfigName,
          );
          if (activeResult) {
            const activeConfig =
              dashboardConfigCache.get(activeConfigName) ||
              configMetaIndex.get(activeConfigName) ||
              null;
            const effectiveLanguage = await syncAchievementLanguageForConfig(
              activeConfigName,
              activeConfig,
            );
            window.api.refreshUILanguage({
              language: effectiveLanguage,
              languageScope: "config",
              configName: activeConfigName,
              uiLanguage,
            });
            await buildMainAchievementsTable(
              activeConfigName,
              effectiveLanguage,
            );
          }

          if (failed.length) {
            const firstError = failed[0]?.result?.error;
            showNotification(
              firstError ||
                tUi(
                  "alert.configLoadFailed",
                  "Something went wrong updating the config.",
                ),
              "#f44336",
            );
            logUiError(
              "ui:dashboard-language-update-failed",
              new Error(
                `${failed.length}/${configNames.length}: ${firstError || "unknown error"}`,
              ),
            );
            return;
          }

          showNotification(
            tUi(
              "main.message.configSaved",
              "Configuration saved successfully!",
            ),
            "#4CAF50",
          );
        }

        async function resolveDashboardSteamLinkAppId(target) {
          if (!target?.name) return "";
          const cfg = await getConfigCached(target.name);
          const platform = normalizeDashboardPlatformValue(
            target.platform || cfg?.platform || "",
          );
          const localAppId = String(target.appid || cfg?.appid || "").trim();
          const supportsDirectSteamLink =
            !platform ||
            platform === "steam" ||
            platform === "steam-official" ||
            platform === "markerpatch" ||
            platform === "madnesspatch";

          if (platform === "epic-official") {
            const configSteamAppId = String(
              target.steamAppId ||
                cfg?.steamAppId ||
                configMetaIndex.get(target.name)?.steamAppId ||
                "",
            ).trim();
            return /^\d+$/.test(configSteamAppId) ? configSteamAppId : "";
          }

          if (platform === "uplay" || platform === "ubisoft-official") {
            const configSteamAppId = String(cfg?.steamAppId || "").trim();
            if (/^\d+$/.test(configSteamAppId)) {
              return configSteamAppId;
            }
            if (/^\d+$/.test(localAppId) && window.api?.getSteamLookupAppId) {
              try {
                const mapped = await window.api.getSteamLookupAppId(localAppId);
                const mappedSteamId = String(mapped || "").trim();
                if (/^\d+$/.test(mappedSteamId)) {
                  return mappedSteamId;
                }
              } catch {}
            }
            return "";
          }

          return supportsDirectSteamLink && /^\d+$/.test(localAppId)
            ? localAppId
            : "";
        }

        async function resolveDashboardEpicStoreSlug(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform !== "epic" && platform !== "epic-official") return "";
          const targetAppId = String(
            target.appid ||
              metaCfg?.appid ||
              cfg?.appid ||
              cfg?.appId ||
              metaCfg?.epic_product_id ||
              cfg?.epic_product_id ||
              cfg?.epicProductId ||
              "",
          ).trim();
          const explicitSlug = String(
            target.epicStoreSlug ||
              target.epic_store_slug ||
              metaCfg?.epic_store_slug ||
              metaCfg?.epicStoreSlug ||
              cfg?.epic_store_slug ||
              cfg?.epicStoreSlug ||
              "",
          ).trim();
          if (explicitSlug) return explicitSlug;
          if (
            typeof loadEpicProductMapForCover === "function" &&
            typeof buildEpicStoreSlugCandidates === "function"
          ) {
            try {
              const map = await loadEpicProductMapForCover();
              for (const candidate of buildEpicStoreSlugCandidates(
                targetAppId,
                cfg,
              )) {
                const slug =
                  map?.[candidate] || map?.[candidate.toLowerCase()] || "";
                if (slug) return String(slug).trim();
              }
            } catch {}
          }
          if (typeof resolveEpicStoreSlugForCover === "function") {
            try {
              const resolved = await resolveEpicStoreSlugForCover(
                targetAppId,
                platform,
                { configName: target.name },
              );
              return String(resolved?.slug || "").trim();
            } catch {}
          }
          return "";
        }

        async function buildDashboardEpicStoreFallbackSearchUrl(target) {
          const metaCfg = target?.name
            ? configMetaIndex.get(target.name) || null
            : null;
          const cfg = target?.name
            ? (await getConfigCached(target.name)) || metaCfg
            : null;
          const searchTerm = String(
            target?.displayName ||
              metaCfg?.displayName ||
              cfg?.displayName ||
              cfg?.name ||
              target?.name ||
              "",
          )
            .replace(/\s*\((?:Epic|Epic Official)\)\s*$/i, "")
            .trim();
          if (!searchTerm) return "";
          return `https://store.epicgames.com/en-US/browse?q=${encodeURIComponent(
            searchTerm,
          )}&sortBy=relevancy&sortDir=DESC&count=40`;
        }

        async function resolveDashboardEpicStoreUrl(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform !== "epic" && platform !== "epic-official") return "";
          const targetAppId = String(
            target.appid ||
              metaCfg?.appid ||
              cfg?.appid ||
              cfg?.appId ||
              metaCfg?.epic_product_id ||
              cfg?.epic_product_id ||
              cfg?.epicProductId ||
              "",
          ).trim();
          if (window.api?.resolveEpicStoreUrl) {
            try {
              const result = await window.api.resolveEpicStoreUrl({
                appid: targetAppId,
                name:
                  target?.displayName ||
                  metaCfg?.displayName ||
                  cfg?.displayName ||
                  cfg?.name ||
                  target?.name ||
                  "",
                namespace:
                  cfg?.epic_namespace ||
                  cfg?.epicNamespace ||
                  metaCfg?.epic_namespace ||
                  metaCfg?.epicNamespace ||
                  "",
                catalogItemId:
                  cfg?.epic_catalog_item_id ||
                  cfg?.epicCatalogItemId ||
                  metaCfg?.epic_catalog_item_id ||
                  metaCfg?.epicCatalogItemId ||
                  "",
                appName:
                  cfg?.epic_app_name ||
                  cfg?.epicAppName ||
                  metaCfg?.epic_app_name ||
                  metaCfg?.epicAppName ||
                  "",
              });
              const url = String(result?.url || "").trim();
              if (result?.ok && url) return url;
            } catch {}
          }
          return "";
        }

        async function buildDashboardGogStoreFallbackSearchUrl(target) {
          const metaCfg = target?.name
            ? configMetaIndex.get(target.name) || null
            : null;
          const cfg = target?.name
            ? (await getConfigCached(target.name)) || metaCfg
            : null;
          const searchTerm = String(
            target?.displayName ||
              metaCfg?.displayName ||
              cfg?.displayName ||
              cfg?.name ||
              target?.name ||
              "",
          )
            .replace(/\s*\((?:GOG|GOG Official)\)\s*$/i, "")
            .trim();
          if (!searchTerm) return "";
          return `https://www.gog.com/en/games?query=${encodeURIComponent(
            searchTerm,
          )}`;
        }

        async function resolveDashboardGogStoreUrl(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform !== "gog" && platform !== "gog-official") return "";
          const gogAppId = String(
            target.appid ||
              metaCfg?.appid ||
              cfg?.appid ||
              cfg?.gog_product_id ||
              cfg?.gogProductId ||
              "",
          ).trim();
          if (/^\d+$/.test(gogAppId) && window.api?.resolveGogStoreUrl) {
            try {
              const result = await window.api.resolveGogStoreUrl({
                appid: gogAppId,
              });
              const url = String(result?.url || "").trim();
              if (result?.ok && url) return url;
            } catch {}
          }
          return buildDashboardGogStoreFallbackSearchUrl(target);
        }

        async function resolveDashboardEaLaunchId(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform !== "ea-official") return "";
          const contentId = String(
            target.appid ||
              metaCfg?.appid ||
              cfg?.appid ||
              cfg?.ea_content_id ||
              cfg?.eaContentId ||
              "",
          ).trim();
          if (/^\d+$/.test(contentId)) return contentId;
          return String(
            target.ea_offer_id ||
              target.eaOfferId ||
              metaCfg?.ea_offer_id ||
              metaCfg?.eaOfferId ||
              cfg?.ea_offer_id ||
              cfg?.eaOfferId ||
              "",
          ).trim();
        }

        async function resolveDashboardShadps4Cusa(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform !== "shadps4") return "";
          const cusa = String(
            target.appid ||
              metaCfg?.appid ||
              cfg?.appid ||
              cfg?.title_id ||
              cfg?.titleId ||
              "",
          )
            .trim()
            .toUpperCase();
          return /^CUSA\d{5}$/i.test(cusa) ? cusa : "";
        }

        function normalizePlayStationContentId(value) {
          const raw = String(value || "")
            .trim()
            .toUpperCase();
          return /^[A-Z]{2}\d{4}-(?:CUSA\d{5}|PPSA\d+)_00-[A-Z0-9_]+$/.test(raw) ? raw : "";
        }

        function getPlayStationStoreLocaleForContentId(contentId) {
          const prefix = String(contentId || "")
            .slice(0, 2)
            .toUpperCase();
          if (prefix === "EP") return "en-gb";
          if (prefix === "JP") return "ja-jp";
          if (prefix === "HP") return "en-hk";
          if (prefix === "UP") return "en-us";
          return "en-us";
        }

        async function resolveDashboardPlayStationStoreUrl(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform === "ps3recomp") {
            // PS3 ports have local trophy/disc IDs, not a current web-store
            // product identity. Open the search results without guessing one.
            let searchTerm = [target.displayName, metaCfg?.displayName,
              cfg?.displayName, cfg?.name, target.name]
              .find(value => typeof value === "string" && value.trim()) || "";
            searchTerm = searchTerm.replace(/[™®©]/g, "").trim();
            for (let i = 0; i < 3; i++) {
              searchTerm = searchTerm.replace(/\s*\[\d+\]\s*$/, "")
                .replace(/\s*\(PS3(?:\s+Recomp)?\)\s*$/i, "").trim();
            }
            searchTerm = searchTerm.replace(/\s+/g, " ");
            return searchTerm
              ? `https://store.playstation.com/en-us/search/${encodeURIComponent(searchTerm)}`
              : "";
          }
          if (!["ps4recomp", "shadps4", "kytyps5"].includes(platform)) return "";
          const explicitUrl = String(
            target.ps_store_url ||
              target.psStoreUrl ||
              metaCfg?.ps_store_url ||
              metaCfg?.psStoreUrl ||
              cfg?.ps_store_url ||
              cfg?.psStoreUrl ||
              cfg?.playstation_store_url ||
              cfg?.playstationStoreUrl ||
              "",
          ).trim();
          if (/^https:\/\/store\.playstation\.com\//i.test(explicitUrl)) {
            return explicitUrl;
          }
          const contentId = normalizePlayStationContentId(
            target.ps_content_id ||
              target.psContentId ||
              metaCfg?.ps_content_id ||
              metaCfg?.psContentId ||
              metaCfg?.content_id ||
              metaCfg?.contentId ||
              cfg?.ps_content_id ||
              cfg?.psContentId ||
              cfg?.content_id ||
              cfg?.contentId ||
              cfg?.playstation_content_id ||
              cfg?.playstationContentId ||
              "",
          );
          if (contentId) {
            const locale = getPlayStationStoreLocaleForContentId(contentId);
            return `https://store.playstation.com/${locale}/product/${encodeURIComponent(
              contentId,
            )}`;
          }
          if (window.api?.resolvePlayStationStoreUrl) {
            try {
              const result = await window.api.resolvePlayStationStoreUrl({
                platform,
                configName: target.name,
                appid:
                  cfg?.ps4_recomp_title_id ||
                  target.appid ||
                  metaCfg?.appid ||
                  cfg?.appid ||
                  cfg?.title_id ||
                  cfg?.titleId ||
                  "",
                name: target.name || metaCfg?.name || cfg?.name || "",
                displayName:
                  target?.displayName ||
                  metaCfg?.displayName ||
                  cfg?.displayName ||
                  cfg?.name ||
                  target?.name ||
                  "",
                ps_content_id: contentId,
                ps_store_url: explicitUrl,
              });
              const resolvedUrl = String(result?.url || "").trim();
              if (result?.ok && resolvedUrl) {
                if (cfg && result.contentId)
                  cfg.ps_content_id = result.contentId;
                if (cfg && resolvedUrl) cfg.ps_store_url = resolvedUrl;
                if (metaCfg && result.contentId) {
                  metaCfg.ps_content_id = result.contentId;
                }
                if (metaCfg && resolvedUrl) metaCfg.ps_store_url = resolvedUrl;
                return resolvedUrl;
              }
            } catch {}
          }
          const searchTerm = String(
            target?.displayName ||
              metaCfg?.displayName ||
              cfg?.displayName ||
              cfg?.name ||
              target?.name ||
              "",
          )
            .replace(/\s*\((?:PS4|shadps4|PS5|kytyps5)\)\s*$/i, "")
            .trim();
          return searchTerm
            ? `https://store.playstation.com/en-us/search/${encodeURIComponent(
                searchTerm,
              )}`
            : "";
        }

        async function resolveDashboardRpcs3WikiUrl(target) {
          if (!target?.name) return "";
          const metaCfg = configMetaIndex.get(target.name) || null;
          const cfg = (await getConfigCached(target.name)) || metaCfg;
          const platform = normalizeDashboardPlatformValue(
            target.platform || metaCfg?.platform || cfg?.platform || "",
          );
          if (platform !== "rpcs3") return "";
          const rawTitle = String(
            target?.displayName ||
              metaCfg?.displayName ||
              cfg?.displayName ||
              cfg?.name ||
              target?.name ||
              "",
          )
            .replace(/\s*\(RPCS3\)\s*$/i, "")
            .replace(/[™®©]/g, "")
            .trim();
          if (!rawTitle) return "";
          const wikiTitle = rawTitle.replace(/\s+/g, "_");
          return `https://wiki.rpcs3.net/index.php?title=${encodeURIComponent(
            wikiTitle,
          )}`;
        }

        function getDashboardContextCollectionGames(target) {
          const scope = getDashboardSelectionScope(target);
          const findExeButton = document.getElementById("dashboardMenuFindExecutable");
          const findExeConfig = configMetaIndex.get(target.name) || target;
          setMenuItemVisible(findExeButton, !String(findExeConfig.executable || "").trim() && !["rpcs3", "xenia", "shadps4", "kytyps5", "retroachievements", "xbox-pc"].includes(String(findExeConfig.platform || "").toLowerCase()));
          const entries =
            scope?.mode === "selection"
              ? getDashboardSelectedEntriesFromCards()
              : [target];
          return normalizeDashboardCollectionGames(entries);
        }

        function getDashboardGameLinkState(target) {
          const normalizedPlatform = normalizeDashboardPlatformValue(
            target.platform || configMetaIndex.get(target.name)?.platform || "",
          );
          const hasSteamAppId = /^\d+$/.test(String(target.appid || "").trim());
          const resolvedSteamAppId = String(
            target.steamAppId ||
              configMetaIndex.get(target.name)?.steamAppId ||
              "",
          ).trim();
          const hasResolvedSteamAppId = /^\d+$/.test(resolvedSteamAppId);
          const supportsDirectSteamLink =
            !normalizedPlatform ||
            normalizedPlatform === "steam" ||
            normalizedPlatform === "steam-official" ||
            normalizedPlatform === "markerpatch" ||
            normalizedPlatform === "madnesspatch";
          const supportsSteamMetadata =
            supportsDirectSteamLink ||
            normalizedPlatform === "uplay" ||
            normalizedPlatform === "ubisoft-official" ||
            (normalizedPlatform === "epic-official" && hasResolvedSteamAppId);
          const supportsEpicStoreMetadata =
            normalizedPlatform === "epic" ||
            normalizedPlatform === "epic-official";
          const supportsGogStoreMetadata =
            normalizedPlatform === "gog" ||
            normalizedPlatform === "gog-official";
          const supportsPlayStationStoreMetadata =
            normalizedPlatform === "ps3recomp" || normalizedPlatform === "ps4recomp" ||
            normalizedPlatform === "shadps4" ||
            normalizedPlatform === "kytyps5";
          const supportsRpcs3WikiMetadata = normalizedPlatform === "rpcs3";
          const supportsEaAppMetadata = normalizedPlatform === "ea-official";
          const hasResolvedSteamTarget =
            normalizedPlatform === "uplay" ||
            normalizedPlatform === "ubisoft-official" ||
            normalizedPlatform === "epic-official"
              ? hasResolvedSteamAppId || hasSteamAppId
              : supportsDirectSteamLink && hasSteamAppId;
          const hasEpicStoreTarget = supportsEpicStoreMetadata;
          const hasGogStoreTarget = supportsGogStoreMetadata;
          const playStationTitleId = String(
            target.appid || configMetaIndex.get(target.name)?.appid || "",
          )
            .trim()
            .toUpperCase();
          const playStationStoreMeta = configMetaIndex.get(target.name) || {};
          const hasPlayStationStoreData = !!String(
            target.ps_store_url ||
              target.psStoreUrl ||
              playStationStoreMeta.ps_store_url ||
              playStationStoreMeta.psStoreUrl ||
              target.ps_content_id ||
              target.psContentId ||
              playStationStoreMeta.ps_content_id ||
              playStationStoreMeta.psContentId ||
              playStationTitleId ||
              target.displayName ||
              target.name ||
              "",
          ).trim();
          const hasPlayStationStoreTarget =
            supportsPlayStationStoreMetadata && hasPlayStationStoreData;
          const hasRpcs3WikiTarget =
            supportsRpcs3WikiMetadata &&
            !!String(target.displayName || target.name || "").trim();
          const eaLaunchId = String(
            target.appid ||
              configMetaIndex.get(target.name)?.appid ||
              target.ea_offer_id ||
              target.eaOfferId ||
              configMetaIndex.get(target.name)?.ea_offer_id ||
              configMetaIndex.get(target.name)?.eaOfferId ||
              "",
          ).trim();
          const hasEaAppTarget =
            supportsEaAppMetadata && /^[A-Za-z0-9:._,-]+$/.test(eaLaunchId);
          return { normalizedPlatform, hasSteamAppId, supportsDirectSteamLink, supportsSteamMetadata, supportsEpicStoreMetadata, supportsGogStoreMetadata, supportsPlayStationStoreMetadata, supportsRpcs3WikiMetadata, supportsEaAppMetadata, hasResolvedSteamTarget, hasEpicStoreTarget, hasGogStoreTarget, playStationTitleId, playStationStoreMeta, hasPlayStationStoreData, hasPlayStationStoreTarget, hasRpcs3WikiTarget, eaLaunchId, hasEaAppTarget };
        }
        const DASHBOARD_GAME_LINK_ACTIONS = ["steam", "steamdb", "epic-store", "gog-store", "playstation-store", "rpcs3-wiki", "ea-app"];
        function getDashboardGameLinkItems(target) {
          const state = getDashboardGameLinkState(target);
          const definitions = [
            ["steam", "dashboardMenuSteam", "Steam", "fa-brands fa-steam", state.supportsSteamMetadata, state.hasResolvedSteamTarget],
            ["steamdb", "dashboardMenuSteamDb", "SteamDB", "fa-solid fa-database", state.supportsSteamMetadata, state.hasResolvedSteamTarget],
            ["epic-store", "dashboardMenuEpicStore", "Epic Store", "fa-solid fa-store", state.supportsEpicStoreMetadata, state.hasEpicStoreTarget],
            ["gog-store", "dashboardMenuGogStore", "GOG Store", "fa-solid fa-store", state.supportsGogStoreMetadata, state.hasGogStoreTarget],
            ["playstation-store", "dashboardMenuPlayStationStore", "PlayStation Store", "fa-brands fa-playstation", state.supportsPlayStationStoreMetadata, state.hasPlayStationStoreTarget],
            ["rpcs3-wiki", "dashboardMenuRpcs3Wiki", "RPCS3 Wiki", "fa-solid fa-book", state.supportsRpcs3WikiMetadata, state.hasRpcs3WikiTarget],
            ["ea-app", "dashboardMenuEaApp", "EA App", "fa-solid fa-arrow-up-right-from-square", state.supportsEaAppMetadata, state.hasEaAppTarget],
          ];
          return definitions.filter(row => row[4]).map(([id, key, fallback, icon, , enabled]) => ({ id, label: tUi(key, fallback), icon, disabled: !enabled }));
        }
        async function executeDashboardGameLink(action, target) {
              if (action === "steam" || action === "steamdb") {
                const appid = await resolveDashboardSteamLinkAppId(target);
                if (!/^\d+$/.test(appid)) {
                  showNotification(
                    tUi(
                      "alert.missingAppIdConfigShort",
                      "Missing AppID for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                const url =
                  action === "steam"
                    ? `https://store.steampowered.com/app/${encodeURIComponent(
                        appid,
                      )}/`
                    : `https://steamdb.info/app/${encodeURIComponent(
                        appid,
                      )}/config/`;
                if (window.api?.openExternalUrl) {
                  const result = await window.api.openExternalUrl(url);
                  if (!result?.success) {
                    throw new Error(result?.error || "open-external-failed");
                  }
                } else {
                  window.open(url, "_blank", "noopener");
                }
                return;
              }
              if (action === "epic-store") {
                const slug = await resolveDashboardEpicStoreSlug(target);
                let url = slug
                  ? `https://store.epicgames.com/en-US/p/${encodeURIComponent(
                      slug,
                    )}`
                  : "";
                if (!url) {
                  url = await resolveDashboardEpicStoreUrl(target);
                }
                if (!url) {
                  url = await buildDashboardEpicStoreFallbackSearchUrl(target);
                }
                if (!url) {
                  showNotification(
                    tUi(
                      "alert.missingAppIdConfigShort",
                      "Missing AppID for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                if (window.api?.openExternalUrl) {
                  const result = await window.api.openExternalUrl(url);
                  if (!result?.success) {
                    throw new Error(result?.error || "open-external-failed");
                  }
                } else {
                  window.open(url, "_blank", "noopener");
                }
                return;
              }
              if (action === "gog-store") {
                const url = await resolveDashboardGogStoreUrl(target);
                if (!url) {
                  showNotification(
                    tUi(
                      "alert.missingAppIdConfigShort",
                      "Missing AppID for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                if (window.api?.openExternalUrl) {
                  const result = await window.api.openExternalUrl(url);
                  if (!result?.success) {
                    throw new Error(result?.error || "open-external-failed");
                  }
                } else {
                  window.open(url, "_blank", "noopener");
                }
                return;
              }
              if (action === "playstation-store") {
                const url = await resolveDashboardPlayStationStoreUrl(target);
                if (!url) {
                  showNotification(
                    tUi(
                      "alert.missingPlayStationStoreConfig",
                      "Missing PlayStation Store data for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                if (window.api?.openExternalUrl) {
                  const result = await window.api.openExternalUrl(url);
                  if (!result?.success) {
                    throw new Error(result?.error || "open-external-failed");
                  }
                } else {
                  window.open(url, "_blank", "noopener");
                }
                return;
              }
              if (action === "rpcs3-wiki") {
                const url = await resolveDashboardRpcs3WikiUrl(target);
                if (!url) {
                  showNotification(
                    tUi(
                      "alert.missingRpcs3WikiConfig",
                      "Missing RPCS3 Wiki data for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                if (window.api?.openExternalUrl) {
                  const result = await window.api.openExternalUrl(url);
                  if (!result?.success) {
                    throw new Error(result?.error || "open-external-failed");
                  }
                } else {
                  window.open(url, "_blank", "noopener");
                }
                return;
              }
              if (action === "ea-app") {
                const launchId = await resolveDashboardEaLaunchId(target);
                if (!/^[A-Za-z0-9:._,-]+$/.test(launchId)) {
                  showNotification(
                    tUi(
                      "alert.missingEaOfferIdConfig",
                      "Missing EA launch ID for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                if (window.api?.openEaApp) {
                  const result = await window.api.openEaApp({ launchId });
                  if (!result?.success) {
                    throw new Error(result?.error || "open-ea-app-failed");
                  }
                } else {
                  throw new Error("open-ea-app-unavailable");
                }
                return;
              }
        }
        window.DashboardGameLinks = {
          list(name, config) { return getDashboardGameLinkItems({ ...configMetaIndex.get(name), ...config, name }); },
          async run(name, action, config) {
            const target = { ...configMetaIndex.get(name), ...config, name };
            const item = getDashboardGameLinkItems(target).find(item => item.id === action);
            if (!item || item.disabled) return false;
            try { await executeDashboardGameLink(action, target); return true; }
            catch (error) { showNotification(error.message || "Open failed", "#f44336"); return false; }
          },
        };
        function updateDashboardContextMenuLabels(target) {
          if (!dashboardContextMenu || !target) return;
          const collectionActions = {
            manage: ["dashboard.collections.manage", "Manage Collections"],
            rename: ["dashboard.collections.rename", "Rename Collection"],
            color: ["dashboard.collections.color", "Collection Color"],
            "choose-image": [
              "dashboard.collections.chooseImage",
              "Choose Image",
            ],
            "remove-image": [
              "dashboard.collections.removeImage",
              "Remove Image",
            ],
            delete: ["dashboard.collections.delete", "Delete Collection"],
          };
          if (target.kind === "collection") {
            const collection = dashboardCollections.find(
              (entry) => entry.id === target.collectionId,
            );
            for (const item of dashboardContextMenu.querySelectorAll(
              ".dash-menu-item",
            )) {
              const action = item.dataset.collectionAction;
              setMenuItemVisible(
                item,
                !!collection &&
                  !!action &&
                  (action !== "remove-image" || !!collection.imageFile),
              );
              if (action && collectionActions[action]) {
                item.textContent = tUi(...collectionActions[action]);
                item.title = item.textContent;
              }
              if (!item.hidden) setMenuItemDisabled(item, false);
            }
            dashboardMenuRemoveCollectionChoices?.classList.add("hidden");
            return;
          }
          for (const item of dashboardContextMenu.querySelectorAll(
            ".dash-menu-item",
          )) {
            if (item.dataset.collectionAction) {
              setMenuItemVisible(item, false);
            } else {
              setMenuItemVisible(item, true);
              setMenuItemDisabled(item, false);
            }
          }
          const finishedBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="toggle-finished"]',
          );
          const ignoreBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="ignore"]',
          );
          const selectBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="select"]',
          );
          const selectVisibleBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="select-visible"]',
          );
          const clearSelectionBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="clear-selection"]',
          );
          const deleteBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="delete"]',
          );
          const regenBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="regen"]',
          );
          const redownloadCoverBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="redownload-cover"]',
          );
          const editCollectionsBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="edit-collections"]',
          );
          const removeCollectionsBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="remove-collections"]',
          );
          const steamBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="steam"]',
          );
          const steamDbBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="steamdb"]',
          );
          const epicStoreBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="epic-store"]',
          );
          const gogStoreBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="gog-store"]',
          );
          const playStationStoreBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="playstation-store"]',
          );
          const rpcs3WikiBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="rpcs3-wiki"]',
          );
          const eaAppBtn = dashboardContextMenu.querySelector(
            '.dash-menu-item[data-action="ea-app"]',
          );
          const scope = getDashboardSelectionScope(target);
          if (finishedBtn) {
            const isFin = window.isDashboardGameFinished?.(target.name) === true;
            finishedBtn.textContent = isFin
              ? tUi("dashboardMenuUnmarkFinished", "Unmark Finished")
              : tUi("dashboardMenuMarkFinished", "Mark as Finished");
            finishedBtn.title = finishedBtn.textContent;
          }
          const selectedEntries = getDashboardSelectedEntriesFromCards();
          const selectionHasActionableAppId = selectedEntries.some(
            (entry) => !!String(entry?.appid || "").trim(),
          );
          const selectionRemoveMode =
            selectionCanRemoveFromBlacklist(selectedEntries);
          const removeMode =
            scope?.mode === "selection"
              ? selectionRemoveMode
              : blacklistState.showBlacklisted && target.blacklisted;
          if (ignoreBtn) {
            ignoreBtn.textContent = removeMode
              ? scope?.mode === "selection"
                ? tUi(
                    "dashboard.selection.removeBlacklist",
                    "Remove Selected from Blacklist",
                  )
                : tUi("dashboardMenuRemoveBlacklist", "Remove from Blacklist")
              : scope?.mode === "selection"
                ? tUi("dashboard.selection.ignore", "Ignore Selected")
                : tUi("dashboardMenuIgnore", "Ignore Game");
            ignoreBtn.title = ignoreBtn.textContent;
          }
          if (selectBtn) {
            const isSelected = isDashboardSelected(target.name);
            selectBtn.textContent = isSelected
              ? tUi("dashboard.selection.deselect", "Deselect")
              : tUi("dashboard.selection.select", "Select");
            selectBtn.title = selectBtn.textContent;
          }
          if (selectVisibleBtn) {
            selectVisibleBtn.textContent = tUi(
              "dashboard.selection.selectVisible",
              "Select All Visible",
            );
          }
          if (clearSelectionBtn) {
            clearSelectionBtn.textContent = tUi(
              "dashboard.selection.clear",
              "Clear Selection",
            );
          }
          if (deleteBtn) {
            deleteBtn.textContent =
              scope?.mode === "selection"
                ? tUi("dashboard.selection.delete", "Delete Selected")
                : tUi("dashboardMenuDelete", "Delete");
            deleteBtn.title = deleteBtn.textContent;
          }
          const { normalizedPlatform, hasSteamAppId, supportsDirectSteamLink, supportsSteamMetadata, supportsEpicStoreMetadata, supportsGogStoreMetadata, supportsPlayStationStoreMetadata, supportsRpcs3WikiMetadata, supportsEaAppMetadata, hasResolvedSteamTarget, hasEpicStoreTarget, hasGogStoreTarget, playStationTitleId, playStationStoreMeta, hasPlayStationStoreData, hasPlayStationStoreTarget, hasRpcs3WikiTarget, eaLaunchId, hasEaAppTarget } = getDashboardGameLinkState(target);
          setMenuItemVisible(steamBtn, supportsSteamMetadata);
          setMenuItemVisible(steamDbBtn, supportsSteamMetadata);
          setMenuItemVisible(epicStoreBtn, supportsEpicStoreMetadata);
          setMenuItemVisible(gogStoreBtn, supportsGogStoreMetadata);
          setMenuItemVisible(
            playStationStoreBtn,
            supportsPlayStationStoreMetadata,
          );
          setMenuItemVisible(rpcs3WikiBtn, supportsRpcs3WikiMetadata);
          setMenuItemVisible(eaAppBtn, supportsEaAppMetadata);
          if (steamBtn) {
            steamBtn.textContent = tUi("dashboardMenuSteam", "Steam");
            steamBtn.title = steamBtn.textContent;
          }
          if (steamDbBtn) {
            steamDbBtn.textContent = tUi("dashboardMenuSteamDb", "SteamDB");
            steamDbBtn.title = steamDbBtn.textContent;
          }
          if (epicStoreBtn) {
            epicStoreBtn.textContent = tUi(
              "dashboardMenuEpicStore",
              "Epic Store",
            );
            epicStoreBtn.title = epicStoreBtn.textContent;
          }
          if (gogStoreBtn) {
            gogStoreBtn.textContent = tUi("dashboardMenuGogStore", "GOG Store");
            gogStoreBtn.title = gogStoreBtn.textContent;
          }
          if (eaAppBtn) {
            eaAppBtn.textContent = tUi("dashboardMenuEaApp", "EA App");
            eaAppBtn.title = eaAppBtn.textContent;
          }
          if (playStationStoreBtn) {
            playStationStoreBtn.textContent = tUi(
              "dashboardMenuPlayStationStore",
              "PlayStation Store",
            );
            playStationStoreBtn.title = playStationStoreBtn.textContent;
          }
          if (rpcs3WikiBtn) {
            rpcs3WikiBtn.textContent = tUi(
              "dashboardMenuRpcs3Wiki",
              "RPCS3 Wiki",
            );
            rpcs3WikiBtn.title = rpcs3WikiBtn.textContent;
          }
          if (redownloadCoverBtn) {
            const hasCustomCover = !!String(
              target.customCoverPath || "",
            ).trim();
            const hasCustomHeader = !!String(
              target.customHeaderPath || "",
            ).trim();
            redownloadCoverBtn.textContent = tUi(
              "dashboardMenuRedownloadCover",
              "Redownload Cover",
            );
            redownloadCoverBtn.title = redownloadCoverBtn.textContent;
            dashboardMenuCoverChoices?.setAttribute(
              "aria-label",
              redownloadCoverBtn.textContent,
            );
            const portraitLabel = tUi(
              "dashboardMenuRedownloadPortraitCover",
              "Redownload Portrait Cover",
            );
            const landscapeLabel = tUi(
              "dashboardMenuRedownloadLandscapeCover",
              "Redownload Landscape Cover",
            );
            dashboardMenuRedownloadPortrait.textContent = portraitLabel;
            dashboardMenuRedownloadPortrait.title = hasCustomCover
              ? tUi(
                  "title.redownload-cover-btn.customBlocked",
                  "Custom local image is active. Clear it to redownload the default cover.",
                )
              : portraitLabel;
            dashboardMenuRedownloadLandscape.textContent = landscapeLabel;
            dashboardMenuRedownloadLandscape.title = hasCustomHeader
              ? tUi(
                  "title.redownload-cover-btn.customBlocked",
                  "Custom local image is active. Clear it to redownload the default cover.",
                )
              : landscapeLabel;
            setMenuItemDisabled(
              dashboardMenuRedownloadPortrait,
              !target.appid || hasCustomCover,
            );
            setMenuItemDisabled(
              dashboardMenuRedownloadLandscape,
              !target.appid || hasCustomHeader,
            );
          }
          if (editCollectionsBtn) {
            editCollectionsBtn.textContent = tUi(
              "dashboard.collections.add",
              "Add to Collection",
            );
            editCollectionsBtn.title = editCollectionsBtn.textContent;
          }
          const collectionGames = getDashboardContextCollectionGames(target);
          const memberships = dashboardCollections.filter((collection) =>
            collectionGames.some((game) =>
              dashboardCollectionKeys
                .get(collection.id)
                ?.has(makeDashboardCollectionGameKey(game)),
            ),
          );
          setMenuItemVisible(removeCollectionsBtn, memberships.length > 0);
          if (removeCollectionsBtn) {
            removeCollectionsBtn.textContent = tUi(
              "dashboard.collections.remove",
              "Remove from Collection",
            );
            removeCollectionsBtn.title = removeCollectionsBtn.textContent;
            if (memberships.length)
              setMenuItemDisabled(removeCollectionsBtn, false);
          }
          dashboardMenuRemoveCollectionChoices?.classList.add("hidden");
          dashboardMenuRemoveCollectionChoices?.replaceChildren(
            ...memberships.map((collection) => {
              const choice = document.createElement("button");
              choice.type = "button";
              choice.className = "dash-menu-item";
              choice.dataset.action = "remove-from-collection";
              choice.dataset.collectionId = collection.id;
              choice.textContent = collection.name;
              choice.title = collection.name;
              return choice;
            }),
          );
          setMenuItemDisabled(
            ignoreBtn,
            scope?.mode === "selection"
              ? !selectionHasActionableAppId
              : !target.appid,
          );
          setMenuItemDisabled(
            selectVisibleBtn,
            getDashCards(true).filter(
              (card) => !isDashboardSelected(card?.dataset?.name || ""),
            ).length === 0,
          );
          setMenuItemDisabled(clearSelectionBtn, dashboardSelection.size === 0);
          setMenuItemDisabled(regenBtn, !target.appid);
          setMenuItemDisabled(redownloadCoverBtn, !target.appid);
          setMenuItemDisabled(steamBtn, !hasResolvedSteamTarget);
          setMenuItemDisabled(steamDbBtn, !hasResolvedSteamTarget);
          setMenuItemDisabled(epicStoreBtn, !hasEpicStoreTarget);
          setMenuItemDisabled(gogStoreBtn, !hasGogStoreTarget);
          setMenuItemDisabled(playStationStoreBtn, !hasPlayStationStoreTarget);
          setMenuItemDisabled(rpcs3WikiBtn, !hasRpcs3WikiTarget);
          setMenuItemDisabled(eaAppBtn, !hasEaAppTarget);
          if (isDashboardCoverMenuOpen()) positionDashboardCoverMenu();
        }

        function focusDashboardMenuItem(index) {
          const items = getDashboardMenuItems();
          if (!items.length) return;
          const max = items.length;
          dashboardMenuIndex = ((index % max) + max) % max;
          const item = items[dashboardMenuIndex];
          if (item && typeof item.focus === "function") {
            item.focus({ preventScroll: true });
          }
        }

        function moveDashboardMenuFocus(delta) {
          focusDashboardMenuItem(dashboardMenuIndex + delta);
        }

        function isDashboardLanguageMenuOpen() {
          return !!(
            dashboardMenuLanguageControl &&
            !dashboardMenuLanguageControl.classList.contains("hidden")
          );
        }

        function isDashboardCoverMenuOpen() {
          return !!(
            dashboardMenuCoverChoices &&
            !dashboardMenuCoverChoices.classList.contains("hidden")
          );
        }
        window.isDashboardCoverMenuOpen = isDashboardCoverMenuOpen;

        function closeDashboardCoverMenu(restoreFocus = false) {
          dashboardMenuCoverChoices?.classList.add("hidden");
          dashboardMenuCoverChoices?.setAttribute("aria-hidden", "true");
          dashboardMenuRedownloadCover?.setAttribute("aria-expanded", "false");
          if (restoreFocus) {
            dashboardMenuRedownloadCover?.focus({ preventScroll: true });
          }
        }
        window.closeDashboardCoverMenu = closeDashboardCoverMenu;

        function closeDashboardLanguageMenu(restoreFocus = false) {
          if (dashboardMenuLanguageSelect) {
            dashboardMenuLanguageSelect.size = 1;
            delete dashboardMenuLanguageSelect.dataset.controllerOpen;
          }
          dashboardMenuLanguageControl?.classList.add("hidden");
          dashboardMenuLanguageControl?.setAttribute("aria-hidden", "true");
          if (restoreFocus) {
            dashboardMenuLanguages?.focus({ preventScroll: true });
          }
        }
        window.closeDashboardLanguageMenu = closeDashboardLanguageMenu;

        function getDashboardCoverMenuItems() {
          return [
            dashboardMenuRedownloadPortrait,
            dashboardMenuRedownloadLandscape,
            document.getElementById("dashboardMenuRedownloadHero"),
            document.getElementById("dashboardMenuRedownloadAll"),
          ].filter((item) => item && !item.disabled);
        }
        window.moveDashboardCoverMenuFocus = (delta) => {
          const items = getDashboardCoverMenuItems();
          if (!items.length) return;
          const index = items.indexOf(document.activeElement);
          const nextIndex =
            index < 0
              ? delta < 0
                ? items.length - 1
                : 0
              : (((index + delta) % items.length) + items.length) %
                items.length;
          items[nextIndex]?.focus({ preventScroll: true });
        };
        window.activateDashboardCoverMenuItem = () => {
          const active = document.activeElement;
          const items = getDashboardCoverMenuItems();
          (items.includes(active) ? active : items[0])?.click();
        };

        function moveDashboardLanguageSelection(delta) {
          const select = dashboardMenuLanguageSelect;
          if (!select || !select.options.length) return;
          const nextIndex = Math.min(
            select.options.length - 1,
            Math.max(0, select.selectedIndex + delta),
          );
          if (nextIndex === select.selectedIndex) return;
          select.selectedIndex = nextIndex;
        }

        async function activateDashboardMenuItem() {
          const items = getDashboardMenuItems();
          const item = items[dashboardMenuIndex];
          if (item && typeof item.click === "function") {
            window.__dashboardControllerActivating = true;
            try {
              item.click();
            } finally {
              window.__dashboardControllerActivating = false;
            }
            if (
              window.__dashboardContextMenuOpen &&
              !isDashboardCoverMenuOpen() &&
              item.offsetParent !== null
            ) {
              item.focus({ preventScroll: true });
            }
          }
        }

        function closeDashboardContextMenu() {
          if (!dashboardContextMenu) return;
          const targetEl = dashboardContextTarget?.el || null;
          if (dashboardMenuLanguageSelect) {
            dashboardMenuLanguageSelect.size = 1;
            delete dashboardMenuLanguageSelect.dataset.controllerOpen;
          }
          dashboardMenuLanguageControl?.classList.add("hidden");
          dashboardMenuLanguageControl?.setAttribute("aria-hidden", "true");
          closeDashboardCoverMenu();
          dashboardContextMenu.classList.add("hidden");
          dashboardContextMenu.setAttribute("aria-hidden", "true");
          dashboardContextMenu.style.left = "";
          dashboardContextMenu.style.top = "";
          window.__dashboardContextMenuOpen = false;
          dashboardContextTarget = null;
          if (targetEl && window.__dashboardOpen) {
            try {
              targetEl.focus({ preventScroll: true });
            } catch {}
          }
        }
        window.closeDashboardContextMenu = closeDashboardContextMenu;

        function positionDashboardContextMenu(x, y) {
          if (!dashboardContextMenu) return;
          const pad = 8;
          dashboardContextMenu.dataset.anchorX = String(x);
          dashboardContextMenu.dataset.anchorY = String(y);
          dashboardContextMenu.style.left = "0px";
          dashboardContextMenu.style.top = "0px";
          const rect = dashboardContextMenu.getBoundingClientRect();
          const menuW = dashboardContextMenu.offsetWidth || rect.width;
          const menuH = dashboardContextMenu.offsetHeight || rect.height;
          const maxLeft = Math.max(pad, window.innerWidth - menuW - pad);
          const maxTop = Math.max(pad, window.innerHeight - menuH - pad);
          const left = Math.min(Math.max(pad, x), maxLeft);
          const top = Math.min(Math.max(pad, y), maxTop);
          const originX = left + 2 < x ? "right" : "left";
          const originY = top + 2 < y ? "bottom" : "top";
          dashboardContextMenu.style.transformOrigin = `${originX} ${originY}`;
          dashboardContextMenu.style.left = `${Math.round(left)}px`;
          dashboardContextMenu.style.top = `${Math.round(top)}px`;
        }

        function positionDashboardLanguageMenu() {
          if (!dashboardMenuLanguageControl || !dashboardMenuLanguages) return;
          const triggerRect = dashboardMenuLanguages.getBoundingClientRect();
          const menuRect = dashboardMenuLanguageControl.getBoundingClientRect();
          const gap = 6;
          const pad = 8;
          const rightLeft = triggerRect.right + gap;
          const leftLeft = triggerRect.left - menuRect.width - gap;
          const left =
            rightLeft + menuRect.width <= window.innerWidth - pad
              ? rightLeft
              : Math.max(pad, leftLeft);
          const top = Math.min(
            Math.max(pad, triggerRect.top),
            Math.max(pad, window.innerHeight - menuRect.height - pad),
          );
          dashboardMenuLanguageControl.style.left = `${Math.round(left)}px`;
          dashboardMenuLanguageControl.style.top = `${Math.round(top)}px`;
        }

        function positionDashboardCoverMenu() {
          if (!dashboardMenuCoverChoices || !dashboardMenuRedownloadCover)
            return;
          const triggerRect =
            dashboardMenuRedownloadCover.getBoundingClientRect();
          const menuRect = dashboardMenuCoverChoices.getBoundingClientRect();
          const gap = 6;
          const pad = 8;
          const rightLeft = triggerRect.right + gap;
          const leftLeft = triggerRect.left - menuRect.width - gap;
          const left =
            rightLeft + menuRect.width <= window.innerWidth - pad
              ? rightLeft
              : Math.max(pad, leftLeft);
          const top = Math.min(
            Math.max(pad, triggerRect.top),
            Math.max(pad, window.innerHeight - menuRect.height - pad),
          );
          dashboardMenuCoverChoices.style.left = `${Math.round(left)}px`;
          dashboardMenuCoverChoices.style.top = `${Math.round(top)}px`;
        }

        function openDashboardContextMenuForCard(card, pos) {
          if (!dashboardContextMenu || !card) return;
          const target = {
            kind: "config",
            name: card.dataset.name || "",
            displayName: card.dataset.display || card.dataset.name || "",
            appid: card.dataset.appid || "",
            platform: card.dataset.platform || "",
            customCoverPath: card.dataset.customCoverPath || "",
            customHeaderPath: card.dataset.customHeaderPath || "",
            blacklisted: card.dataset.blacklisted === "1",
            el: card,
          };
          if (!target.name) return;
          dashboardContextTarget = target;
          populateDashboardLanguageMenu();
          updateDashboardContextMenuLabels(target);
          getConfigCached(target.name).then((cfg) => {
            if (!window.__dashboardContextMenuOpen) return;
            if (!cfg) return;
            if (dashboardContextTarget?.name !== target.name) return;
            if (cfg.appid) dashboardContextTarget.appid = String(cfg.appid);
            dashboardContextTarget.platform = cfg.platform || "";
            dashboardContextTarget.steamAppId = cfg?.steamAppId || "";
            dashboardContextTarget.customCoverPath =
              cfg?.custom_cover_path || "";
            dashboardContextTarget.customHeaderPath =
              card.dataset.customHeaderPath || "";
            dashboardContextTarget.blacklisted = cfg.appid
              ? isAppIdInBlacklist(String(cfg.appid), cfg.platform || "")
              : target.blacklisted;
            updateDashboardContextMenuLabels(dashboardContextTarget);
            const ax = Number(dashboardContextMenu.dataset.anchorX);
            const ay = Number(dashboardContextMenu.dataset.anchorY);
            if (Number.isFinite(ax) && Number.isFinite(ay)) {
              positionDashboardContextMenu(ax, ay);
            }
          });
          dashboardContextMenu.classList.remove("hidden");
          dashboardContextMenu.setAttribute("aria-hidden", "false");
          window.__dashboardContextMenuOpen = true;
          if (pos && typeof pos.x === "number" && typeof pos.y === "number") {
            positionDashboardContextMenu(pos.x, pos.y);
          } else {
            const rect = card.getBoundingClientRect();
            positionDashboardContextMenu(rect.right - 8, rect.top + 8);
          }
          dashboardMenuIndex = 0;
          focusDashboardMenuItem(0);
        }

        function openDashboardContextMenuForCollection(collection, card, pos) {
          if (!dashboardContextMenu || !collection?.id || !card) return;
          dashboardContextTarget = {
            kind: "collection",
            collectionId: collection.id,
            el: card,
          };
          dashboardMenuLanguageControl?.classList.add("hidden");
          dashboardMenuLanguageControl?.setAttribute("aria-hidden", "true");
          closeDashboardCoverMenu();
          updateDashboardContextMenuLabels(dashboardContextTarget);
          dashboardContextMenu.classList.remove("hidden");
          dashboardContextMenu.setAttribute("aria-hidden", "false");
          window.__dashboardContextMenuOpen = true;
          if (pos && typeof pos.x === "number" && typeof pos.y === "number") {
            positionDashboardContextMenu(pos.x, pos.y);
          } else {
            const rect = card.getBoundingClientRect();
            positionDashboardContextMenu(rect.right - 8, rect.top + 8);
          }
          dashboardMenuIndex = 0;
          focusDashboardMenuItem(0);
        }

        function openDashboardContextMenuFromFocus() {
          if (!window.__dashboardOpen) return;
          const focusedCollection = document.activeElement?.closest?.(
            ".dashboard-collection-card",
          );
          if (focusedCollection) {
            const collection = dashboardCollections.find(
              (entry) => entry.id === focusedCollection.dataset.collectionId,
            );
            if (collection) {
              openDashboardContextMenuForCollection(
                collection,
                focusedCollection,
              );
              return;
            }
          }
          const card = getDashboardContextCard();
          if (!card) return;
          openDashboardContextMenuForCard(card);
        }
        window.openDashboardContextMenuFromFocus =
          openDashboardContextMenuFromFocus;
        window.moveDashboardContextMenuFocus = moveDashboardMenuFocus;
        window.activateDashboardContextMenu = activateDashboardMenuItem;
        window.isDashboardLanguageMenuOpen = isDashboardLanguageMenuOpen;
        window.moveDashboardLanguageSelection = moveDashboardLanguageSelection;

        function openOptionsPanel() {
          setOptionsPanelExpanded(true);
        }

        async function updateDashboardCounts(items, softStats = null) {
          const gamesEl = document.getElementById("gamesTotal");
          const perfectEl = document.getElementById("perfectTotal");
          const averageEl = document.getElementById("dashboardAverageTotal");
          const averageStatEl = document.getElementById("dashboardAverageStat");
          const gameCompletionEl = document.getElementById(
            "dashboardGameCompletionTotal",
          );
          const gameCompletionStatEl = document.getElementById(
            "dashboardGameCompletionStat",
          );
          const list = Array.isArray(items) ? items : [];
          if (gamesEl) gamesEl.textContent = String(list.length);
          if (!perfectEl && !averageEl && !gameCompletionEl) return;

          const isPerfect = (p) => {
            const total = Number(p?.total) || 0;
            const unlocked = Number(p?.unlocked) || 0;
            return total > 0 && unlocked === total;
          };

          const normalizeProgress = (entry) => {
            if (!entry || typeof entry !== "object") return null;
            if (entry.progress && typeof entry.progress === "object") {
              return entry.progress;
            }
            if (
              Object.prototype.hasOwnProperty.call(entry, "total") ||
              Object.prototype.hasOwnProperty.call(entry, "unlocked")
            ) {
              return entry;
            }
            return null;
          };

          const stats = Array.isArray(softStats) ? softStats : [];
          const namesSeen = new Set();
          let perfectCount = 0;
          let playedCompletionSum = 0;
          let playedTrackedCount = 0;
          let playedFinishedDenominator = 0;
          let playedFinishedCount = 0;

          for (const stat of stats) {
            const name = String(stat?.name || "").trim();
            if (name) namesSeen.add(name);
            const p = normalizeProgress(stat);
            if (p && isPerfect(p)) perfectCount += 1;
            const total = Number(p?.total);
            const unlocked = Number(p?.unlocked);
            const fallbackPlaytime = Number(stat?.playtimeMs);
            const playtimeMs =
              getDashboardCardPlaytimeMs(name) ||
              (Number.isFinite(fallbackPlaytime) && fallbackPlaytime > 0
                ? fallbackPlaytime
                : 0);
            const hasPlaytime = playtimeMs > 0;
            const isMarkedFinished =
              typeof window.isDashboardGameFinished === "function" &&
              window.isDashboardGameFinished(name);
            const isFinished = isMarkedFinished;

            if (
              hasPlaytime &&
              Number.isFinite(total) &&
              total > 0 &&
              Number.isFinite(unlocked)
            ) {
              playedCompletionSum += Math.min(
                100,
                Math.max(0, (unlocked / total) * 100),
              );
              playedTrackedCount += 1;
            }
            if (hasPlaytime || isFinished) {
              playedFinishedDenominator += 1;
              if (isFinished) {
                playedFinishedCount += 1;
              }
            }
          }

          if (averageEl) {
            const avgText = playedTrackedCount
              ? `${Math.round(playedCompletionSum / playedTrackedCount)}%`
              : "—";
            averageEl.textContent = avgText;
            if (averageStatEl) {
              const tip = playedTrackedCount
                ? tUiFmt(
                    "dashboard.stats.playedAchievementCompletionTip",
                    { count: playedTrackedCount },
                    `Avg. achievement completion across ${playedTrackedCount} played game${playedTrackedCount === 1 ? "" : "s"} (excludes untouched 0m games)`,
                  )
                : tUiFmt(
                    "dashboard.stats.playedAchievementCompletionEmptyTip",
                    {},
                    "Avg. achievement completion across played games (no played games yet)",
                  );
              averageStatEl.title = tip;
              averageStatEl.setAttribute("aria-description", tip);
            }
          }
          if (gameCompletionEl) {
            const finishText = playedFinishedDenominator
              ? `${Math.round((playedFinishedCount / playedFinishedDenominator) * 100)}%`
              : "—";
            gameCompletionEl.textContent = finishText;
            if (gameCompletionStatEl) {
              const tip = playedFinishedDenominator
                ? tUiFmt(
                    "dashboard.stats.playedGamesFinishedTip",
                    {
                      perfect: playedFinishedCount,
                      count: playedFinishedDenominator,
                    },
                    `${playedFinishedCount} of ${playedFinishedDenominator} played game${playedFinishedDenominator === 1 ? "" : "s"} ${playedFinishedCount === 1 ? "has its" : "have their"} story marked finished (excludes untouched 0m games)`,
                  )
                : tUiFmt(
                    "dashboard.stats.playedGamesFinishedEmptyTip",
                    {},
                    "Played games with story marked finished (no played games yet)",
                  );
              gameCompletionStatEl.title = tip;
              gameCompletionStatEl.setAttribute("aria-description", tip);
            }
          }
          if (!perfectEl) return;

          const allCovered =
            namesSeen.size > 0 && namesSeen.size >= list.length;
          if (allCovered) {
            perfectEl.textContent = String(perfectCount);
            return;
          }

          const missing = list.filter((it) => {
            const name = String(it?.name || "").trim();
            return name && !namesSeen.has(name);
          });

          if (!missing.length) {
            perfectEl.textContent = String(perfectCount);
            return;
          }

          // Defer missing computation until detail jobs finish to avoid spikes.
          perfectEl.textContent = String(perfectCount);
          return;
        }

        function getFinishedGamesSet() {
          if (window.__finishedGamesOverride instanceof Set) {
            return new Set(window.__finishedGamesOverride);
          }
          const raw = getCachedPreferences()?.finishedGames;
          return new Set(
            (Array.isArray(raw) ? raw : [])
              .map((v) => String(v || "").trim())
              .filter(Boolean),
          );
        }

        function isDashboardGameFinished(configName) {
          const name = String(configName || "").trim();
          return name ? getFinishedGamesSet().has(name) : false;
        }

        function applyCardFinishedBadge(card, isFin) {
          if (!card) return;
          card.dataset.finished = isFin ? "1" : "0";
          const finishBtn = card.querySelector(".dash-finish");
          if (finishBtn) {
            const actionLabel = isFin
              ? tUi("dashboardMenuUnmarkFinished", "Unmark Finished")
              : tUi("dashboard.ui.markFinished", "Mark as Finished");
            finishBtn.classList.toggle("is-finished", isFin);
            finishBtn.setAttribute("aria-pressed", isFin ? "true" : "false");
            finishBtn.setAttribute("aria-label", actionLabel);
            finishBtn.title = actionLabel;
          }
          let badge = card.querySelector(".dash-finished-badge");
          if (isFin && !badge) {
            badge = document.createElement("span");
            badge.className = "dash-finished-badge";
            const finishedText = tUi("dashboard.ui.finished", "Finished");
            badge.title = finishedText;
            badge.innerHTML = faWithFallback("fa-solid fa-check", "✓");
            const badgeLabel = document.createElement("span");
            badgeLabel.className = "label";
            badgeLabel.textContent = finishedText;
            badge.appendChild(badgeLabel);
            card.appendChild(badge);
          } else if (!isFin && badge) {
            badge.remove();
          }
        }

        function syncFinishedGameBadges() {
          const finishedSet = getFinishedGamesSet();
          for (const card of dashboard?.querySelectorAll(".dash-card") || []) {
            const name = String(card.dataset.name || "").trim();
            applyCardFinishedBadge(card, name ? finishedSet.has(name) : false);
          }
          const detailBtn = document.querySelector("#dashboardGameDetails .dashboard-details-finish");
          if (detailBtn) {
            detailBtn.dispatchEvent(new CustomEvent("sync-finished-state"));
          }
          refreshDashboardHeaderCountsFromGrid();
        }

        async function toggleDashboardGameFinished(configName, explicitValue) {
          const name = String(configName || "").trim();
          if (!name) return false;
          const next = getFinishedGamesSet();
          const targetState =
            typeof explicitValue === "boolean" ? explicitValue : !next.has(name);
          if (targetState) next.add(name);
          else next.delete(name);
          const finishedGames = Array.from(next);
          window.__finishedGamesOverride = next;
          syncFinishedGameBadges();
          try {
            const saved = await window.api.savePreferences({ finishedGames });
            window.__finishedGamesOverride = null;
            if (!saved || typeof saved !== "object" || !Array.isArray(saved.finishedGames)) {
              window.__preferencesCache = {
                ...(window.__preferencesCache || {}),
                finishedGames,
              };
            }
          } catch (err) {
            window.__finishedGamesOverride = null;
            console.error("Failed to save finishedGames preference:", err);
            syncFinishedGameBadges();
            return !targetState;
          }
          syncFinishedGameBadges();
          return targetState;
        }

        window.isDashboardGameFinished = isDashboardGameFinished;
        window.toggleDashboardGameFinished = toggleDashboardGameFinished;
        window.__syncFinishedGameBadges = syncFinishedGameBadges;

        function isEntryBlacklistedInDashboard(entry) {
          if (!entry) return false;
          if (entry instanceof Element) {
            return entry.dataset?.blacklisted === "1";
          }
          if (entry.blacklisted === true) return true;
          return Boolean(
            typeof isAppIdInBlacklist === "function" &&
              isAppIdInBlacklist(entry.appid, entry.platform),
          );
        }

        function filterDashboardStatsByPlatform(entries = []) {
          const list = Array.isArray(entries) ? entries : [];
          const platformFilter = getDashboardPlatformFilter();
          const hideBlacklisted = !blacklistState?.showBlacklisted;
          return list.filter((entry) => {
            if (!entry) return false;
            if (hideBlacklisted && isEntryBlacklistedInDashboard(entry)) {
              return false;
            }
            if (platformFilter !== "all") {
              const rawPlatform =
                entry instanceof Element
                  ? entry.dataset?.platform
                  : entry.platform;
              if (
                normalizeDashboardPlatformValue(rawPlatform) !== platformFilter
              ) {
                return false;
              }
            }
            return true;
          });
        }

        function refreshDashboardHeaderCountsFromGrid() {
          const cards = filterDashboardStatsByPlatform(
            Array.from(gridEl?.querySelectorAll(".dash-card") || []),
          );
          const stats = cards.map((card) => ({
            name: card.dataset.name,
            platform: card.dataset.platform,
            blacklisted: card.dataset.blacklisted === "1",
            total: Number(card.dataset.total) || 0,
            unlocked: Number(card.dataset.unlocked) || 0,
          }));
          void updateDashboardCounts(stats, stats);
        }

        function normalizeDashboardPlatformValue(value) {
          const normalized = String(value || "")
            .trim()
            .toLowerCase();
          return normalized || "unknown";
        }

        function getDashboardPlatformFilter() {
          const stored = String(
            getDashboardSetting("platformFilter", DASH_PLATFORM_FILTER_STORE) ||
              "all",
          )
            .trim()
            .toLowerCase();
          return /^[a-z0-9-]{1,64}$/.test(stored) ? stored : "all";
        }

        function getDashboardPlatformLabel(platform) {
          const normalized = normalizeDashboardPlatformValue(platform);
          switch (normalized) {
            case "all":
              return tUi("dashboard.platformFilter.all", "All");
            case "steam":
              return "Steam";
            case "steam-official":
              return "Steam Official";
            case "uplay":
              return "Uplay";
            case "ubisoft-official":
              return "Ubisoft Official";
            case "ea-official":
              return "EA Official";
            case "epic":
              return "Epic";
            case "epic-official":
              return "Epic Official";
            case "gog":
              return "GOG";
            case "gog-official":
              return "GOG Official";
            case "xbox-pc":
              return "Xbox PC";
            case "retroachievements":
              return "RetroAchievements";
            case "ps3recomp": return "PS3 Recomp";
            case "ps4recomp": return "PS4 Recomp";
            case "pcports": return "PC Ports";
            case "x360recomp": return "Xbox 360 Recomp";
            case "xenia":
              return "Xenia";
            case "rpcs3":
              return "RPCS3";
            case "shadps4":
              return "PS4";
            case "kytyps5":
              return "PS5 (KytyPS5)";
            case "markerpatch":
              return "MarkerPatch";
            case "madnesspatch":
              return "MadnessPatch";
            case "xlivelessness":
              return "XLiveLessNess";
            case "unknown":
              return tUi("dashboard.platformFilter.unknown", "Unknown");
            default:
              return normalized
                .split("-")
                .map((part) =>
                  part ? part.charAt(0).toUpperCase() + part.slice(1) : part,
                )
                .join(" ");
          }
        }

        function collectDashboardPlatformOptions(items = []) {
          const found = new Set();
          for (const item of Array.isArray(items) ? items : []) {
            const normalized = normalizeDashboardPlatformValue(item?.platform);
            if (normalized && normalized !== "unknown") found.add(normalized);
          }
          if (!found.size) {
            const cards = Array.from(
              document.querySelectorAll("#dashboardGrid .dash-card"),
            );
            for (const card of cards) {
              const normalized = normalizeDashboardPlatformValue(
                card?.dataset?.platform,
              );
              if (normalized && normalized !== "unknown") found.add(normalized);
            }
          }
          return [
            "all",
            ...Array.from(found).sort((a, b) =>
              getDashboardPlatformLabel(a).localeCompare(
                getDashboardPlatformLabel(b),
                undefined,
                { sensitivity: "base" },
              ),
            ),
          ];
        }

        function updateDashboardPlatformFilterUi() {
          const platformMenu = document.getElementById("dashboardPlatformMenu");
          const platformOptionsHost = document.getElementById(
            "dashboardPlatformOptions",
          );
          const platformSummaryText = document.getElementById(
            "dashboardPlatformSummaryText",
          );
          if (!dashboardPlatformFilterSelect && !platformMenu) return;
          const current = getDashboardPlatformFilter();
          if (
            current !== "all" &&
            !dashboardPlatformFilterOptions.includes(current)
          ) {
            dashboardPlatformFilterOptions = [
              "all",
              ...dashboardPlatformFilterOptions
                .filter((platform) => platform !== "all")
                .concat(current)
                .sort((a, b) =>
                  getDashboardPlatformLabel(a).localeCompare(
                    getDashboardPlatformLabel(b),
                    undefined,
                    { sensitivity: "base" },
                  ),
                ),
            ];
          }
          const normalized = current;
          const getOptionLabel = (platform) => {
            const platformLabel = getDashboardPlatformLabel(platform);
            return platform === "all"
              ? tUiFmt(
                  "dashboard.platformFilter.title",
                  { platform: platformLabel },
                  `Platform: ${platformLabel}`,
                )
              : platformLabel;
          };
          const platformTitle = tUi("settings.stats.platform", "Platform");
          const activeLabel = getOptionLabel(normalized);
          if (dashboardPlatformFilterSelect) {
            const options = dashboardPlatformFilterOptions.map((platform) => {
              const option = document.createElement("option");
              option.value = platform;
              option.textContent = getOptionLabel(platform);
              return option;
            });
            dashboardPlatformFilterSelect.replaceChildren(...options);
            dashboardPlatformFilterSelect.value = normalized;
            dashboardPlatformFilterSelect.classList.toggle(
              "active",
              normalized !== "all",
            );
            dashboardPlatformFilterSelect.setAttribute(
              "aria-label",
              platformTitle,
            );
            dashboardPlatformFilterSelect.title = activeLabel;
          }
          if (platformSummaryText) {
            platformSummaryText.textContent = activeLabel;
            platformSummaryText.title = activeLabel;
          }
          if (platformMenu) {
            platformMenu.dataset.active = normalized !== "all" ? "true" : "false";
            const summaryEl = platformMenu.querySelector("summary");
            if (summaryEl) {
              summaryEl.setAttribute(
                "aria-label",
                `${platformTitle}: ${activeLabel}`,
              );
              summaryEl.setAttribute(
                "aria-expanded",
                platformMenu.open ? "true" : "false",
              );
              summaryEl.title = activeLabel;
            }
          }
          if (platformOptionsHost) {
            const buttons = dashboardPlatformFilterOptions.map((platform) => {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.setAttribute("role", "menuitemradio");
              btn.setAttribute(
                "aria-checked",
                platform === normalized ? "true" : "false",
              );
              btn.dataset.platform = platform;
              const labelSpan = document.createElement("span");
              labelSpan.textContent = getOptionLabel(platform);
              const checkSpan = document.createElement("span");
              checkSpan.className = "dashboard-view-check";
              checkSpan.setAttribute("aria-hidden", "true");
              checkSpan.textContent = "✓";
              btn.append(labelSpan, checkSpan);
              return btn;
            });
            platformOptionsHost.replaceChildren(...buttons);
          }
        }

        function setDashboardPlatformFilterOptions(items = []) {
          dashboardPlatformFilterOptions =
            collectDashboardPlatformOptions(items);
          dashboardPlatformOptionsReady = true;
          updateDashboardPlatformFilterUi();
        }

        function setupDashboardSearch(gridEl) {
          const input = document.getElementById("dashboardSearchInput");
          if (!input || !gridEl) return;

          const norm = (s) =>
            (s || "")
              .toString()
              .toLowerCase()
              .normalize("NFD")
              .replace(/\p{Diacritic}/gu, "");
          const buildSearchToken = (card) => {
            if (!card) return "";
            const name =
              card.getAttribute("data-display") ||
              card.getAttribute("data-name") ||
              "";
            const appid = card.getAttribute("data-appid") || "";
            return norm(`${name} ${appid}`);
          };

          const getCards = () => getDashCards(true);

          const prepareCards = () => {
            getCards().forEach((c) => {
              if (!c.dataset._search) {
                c.dataset._search = buildSearchToken(c);
              }
            });
          };

          const applyFilter = () => {
            filterDashboardCollectionCards();
            if (
              dashboardPanel?.classList.contains(
                "dashboard-collections-only-home",
              )
            ) {
              return;
            }
            prepareCards();
            applyDashboardSortAndFilter();
          };

          if (input._filterHandler)
            input.removeEventListener("input", input._filterHandler);

          let filterDebounce = null;
          let focusIdleTimer = null;

          input._filterHandler = () => {
            clearDashboardSelection();
            clearTimeout(filterDebounce);
            const delay = dashboardPanel?.classList.contains("is-search-spotlight") ? 140 : 60;
            filterDebounce = setTimeout(applyFilter, delay);
          };
          input.addEventListener("input", input._filterHandler);

          input.addEventListener("keydown", (e) => {
            if (!e.defaultPrevented && window.__dashboardOpen && (e.key === "ArrowDown" || e.key === "Enter") && window.DashboardNavigation) {
              const target = window.DashboardNavigation.initial();
              if (target) {
                e.preventDefault(); e.stopPropagation();
                if (e.key === "Enter" && target.matches(".dash-card,.dashboard-collection-card")) target.click();
                else window.DashboardNavigation.focus(target);
              }
              return;
            }
            if (e.defaultPrevented) return;
            const collectionHome = dashboardPanel?.classList.contains(
              "dashboard-collections-only-home",
            );
            const visibleCollections = collectionHome
              ? Array.from(
                  dashboardCollectionCards?.querySelectorAll(
                    ".dashboard-collection-card",
                  ) || [],
                ).filter((card) => card.style.display !== "none")
              : [];
            if (e.key === "Enter") {
              const v = collectionHome ? visibleCollections : getCards();
              if (v.length) {
                e.preventDefault();
                v[0].click();
              }
            } else if (e.key === "ArrowDown") {
              const v = collectionHome ? visibleCollections : getCards();
              if (v.length) {
                e.preventDefault();
                if (collectionHome) {
                  v[0].focus({ preventScroll: true });
                  return;
                }
                __dashNav.index = 0;
                focusCardAt(0);
                gridEl.focus();
              }
            } else if (e.key === "Escape") {
              if (input.value) {
                input.value = "";
                applyFilter();
              } else {
                try {
                  closeDashboard();
                } catch {}
              }
            }
          });

          input.resetSearch = () => {
            input.value = "";
            applyFilter();
          };

          prepareCards();
          applyFilter();
        }

        window.applyDashboardSortAndFilter = applyDashboardSortAndFilter;

        let __dashboardReadySent = false;
        let dashboardPollDeferredUntilReady = false;
        function signalDashboardReady() {
          if (__dashboardReadySent) return;
          __dashboardReadySent = true;
          try {
            window.__dashboardReady = true;
          } catch {}
          try {
            window.__markUiDataReady?.();
          } catch {}
          try {
            window.api?.dashboardReady?.();
          } catch {}
          try {
            window.__maybeOpenStartupDashboard?.();
          } catch {}
          try {
            if (window.__dashboardOpen && dashboardPollDeferredUntilReady) {
              dashboardPollDeferredUntilReady = false;
              startDashboardPoll?.();
            }
          } catch {}
        }

        function clearDashboardSearch() {
          const input = document.getElementById("dashboardSearchInput");
          if (!input) return;
          if (typeof input.resetSearch === "function") {
            input.resetSearch();
          } else {
            input.value = "";
            const hideBlacklisted = !blacklistState.showBlacklisted;
            document
              .querySelectorAll("#dashboardGrid .dash-card")
              .forEach((c) => {
                const blocked =
                  hideBlacklisted && c.dataset.blacklisted === "1";
                c.style.display = blocked ? "none" : "";
              });
          }
          input.blur();
        }
        window.clearDashboardSearch = clearDashboardSearch;

        let __dashboardBuildPromise = null;
        let __dashboardBuildRequested = false;
        async function refreshDashboardPlayButtons() {
          const cards = Array.from(
            gridEl?.querySelectorAll(".dash-card") || [],
          ).filter((card) => card.querySelector(".dash-play.is-disabled"));
          // Recheck cached failures without rescanning installations or rebuilding
          // achievement cards. Bound IPC concurrency for large libraries.
          for (let i = 0; i < cards.length; i += 4) {
            if (!window.__dashboardOpen) return;
            await Promise.all(cards.slice(i, i + 4).map((card) =>
              card.isConnected ? card.__refreshPlayButton?.() : undefined,
            ));
          }
        }
        async function buildDashboard() {
          __dashboardBuildRequested = true;
          if (__dashboardBuildPromise) return __dashboardBuildPromise;
          if (shouldDeferDashboardBuildForScroll()) {
            window.__dashboardNeedsRebuild = true;
            scheduleDashboardDeferredBuild("scroll-active");
            return;
          }
          __dashboardBuildPromise = (async () => {
            while (__dashboardBuildRequested) {
              __dashboardBuildRequested = false;
              await buildDashboardOnce();
            }
            window.__dashboardNeedsRebuild = false;
          })().finally(() => {
            __dashboardBuildPromise = null;
          });
          return __dashboardBuildPromise;
        }

        async function buildDashboardOnce() {
          if (!gridEl || !window.api) return;
          try {
            if (getMultiSortState().lastPlayed !== "off" && !dashboardLastPlayedLoaded) {
              await refreshDashboardLastPlayed();
            }
            const scrollAnchor = captureDashboardScrollAnchor();
            // Do not override the current blacklist visibility state from cache here.
            // The checkbox and blacklist state are already managed elsewhere.
            await Promise.all([syncBlacklistList(), refreshDashboardPlaytime()]);

            // load configs and enrich with basic metadata
            let items = normalizeConfigList(await window.api.loadConfigs());
            cacheConfigMeta(items);
            await ensureDashboardSummaryReady(items);
            if (!blacklistState.showBlacklisted) {
              items = items.filter(
                (cfg) => !isAppIdInBlacklist(cfg.appid, cfg.platform),
              );
            }

            const quickCards = items.map((it) => {
              const key = DASH_PROGRESS_PREFIX + it.name;
              let stored = null;
              try {
                stored = JSON.parse(localStorage.getItem(key) || "null");
              } catch {
                stored = null;
              }
              const summary = dashboardSummaryCache.get(it.name) || null;
              const preferredProgress = summary || stored;
              const normalized = {
                pct: Number(preferredProgress?.pct) || 0,
                unlocked: Number(preferredProgress?.unlocked) || 0,
                total: Number(preferredProgress?.total) || 0,
                updated: Number(preferredProgress?.updated) || 0,
              };
              const customCoverPath = String(it.custom_cover_path || "").trim();
              const imgCacheKey = IMG_CACHE_PREFIX + it.name;
              const cachedImg = localStorage.getItem(imgCacheKey);

              return {
                name: it.name,
                displayName: it.displayName || it.name,
                addedAt: Number(it.addedAt) || 0,
                appid: it.appid || null,
                platform: it.platform || null,
                executable: it.executable || null,
                arguments: it.arguments || "",
                blacklisted: it.appid
                  ? isAppIdInBlacklist(it.appid, it.platform)
                  : false,
                progress: normalized,
                custom_cover_path: customCoverPath,
                custom_header_path: String(it.custom_header_path || "").trim(),
                headerImagePath: String(it.headerImagePath || "").trim(),
                headerImageMtime: Number(it.headerImageMtime) || 0,
                img: it.portraitImagePath
                  ? withDashboardImageMtime(fileUrl(it.portraitImagePath), it.portraitImageMtime)
                  : customCoverPath ? fallbackIcon : cachedImg || fallbackIcon,
                hasCachedImg: !customCoverPath && Boolean(cachedImg),
              };
            });

            gridEl.innerHTML = "";
            const cardMeta = new Map();
            const shouldChunkDashboard = () =>
              !document.hidden &&
              window.__mainBootRevealed === true &&
              (document.body.classList.contains("booting") ||
                window.__bootDone !== true);
            const bootChunkMode = shouldChunkDashboard();

            const buildDashCard = (cardData, container) => {
              const card = document.createElement("div");
              card.className = "dash-card";
              card.tabIndex = 0;
              card.setAttribute("role", "button");
              card.setAttribute("aria-selected", "false");
              card.setAttribute(
                "aria-label",
                `${cardData.displayName} – ${cardData.progress.pct}% complete`,
              );
              card.dataset.name = cardData.name;
              card.dataset.display = cardData.displayName;
              card.dataset.pct = String(cardData.progress.pct);
              card.dataset.unlocked = String(cardData.progress.unlocked);
              card.dataset.total = String(cardData.progress.total);
              card.dataset.updated = String(cardData.progress.updated);
              card.dataset.added = String(cardData.addedAt || 0);
              card.dataset.blacklisted = cardData.blacklisted ? "1" : "0";
              card.dataset.finished = window.isDashboardGameFinished?.(cardData.name) ? "1" : "0";
              if (cardData.appid) {
                card.dataset.appid = String(cardData.appid);
              }
              if (cardData.platform) {
                card.dataset.platform = String(cardData.platform);
              }
              if (cardData.custom_cover_path) {
                card.dataset.customCoverPath = String(
                  cardData.custom_cover_path,
                );
              }
              if (cardData.custom_header_path) {
                card.dataset.customHeaderPath = cardData.custom_header_path;
              }

              const pill = document.createElement("div");
              pill.className = "dash-progresspill";
              pill.textContent = tUiFmt(
                "dashboardCompletePct",
                { pct: cardData.progress.pct },
                `${cardData.progress.pct}% Complete`,
              );

              const img = document.createElement("img");
              img.className = "dash-thumb";
              img.loading = "lazy";
              img.decoding = "async";
              img.alt = cardData.displayName;
              const portraitImgSrc = withDashThumbWidth(cardData.img, "portrait");
              const landscapeHeaderUrl = headerFileUrl(
                cardData.headerImagePath,
              );
              const rawLandscapeImgSrc = cardData.headerImageMtime
                ? `${landscapeHeaderUrl}?_m=${cardData.headerImageMtime}`
                : landscapeHeaderUrl;
              const landscapeImgSrc = withDashThumbWidth(rawLandscapeImgSrc, "landscape");
              const initialImgSrc =
                dashboardCardLayout === "landscape"
                  ? landscapeImgSrc || fallbackIcon
                  : portraitImgSrc;
              img.src = LAZY_IMG_PLACEHOLDER;
              img.dataset.src = initialImgSrc;
              if (portraitImgSrc) {
                img.dataset.portraitSrc = portraitImgSrc;
              }
              if (landscapeImgSrc) {
                img.dataset.landscapeSrc = landscapeImgSrc;
              }
              img.dataset.activeVariant =
                dashboardCardLayout === "landscape" ? "landscape" : "portrait";
              attachDashboardCardImageErrorHandler(
                img,
                card,
                cardData.name || "",
              );
              ensureLazyObserver().observe(img);

              const nameWrap = document.createElement("div");
              nameWrap.className = "dash-name";
              const title = document.createElement("div");
              title.className = "dash-title";
              title.title = cardData.displayName;
              const titleText = document.createElement("span");
              titleText.className = "dash-title-text";
              titleText.textContent = cardData.displayName;
              const selectIndicator = document.createElement("div");
              selectIndicator.className = "dash-select-indicator";
              selectIndicator.setAttribute("aria-hidden", "true");
              selectIndicator.innerHTML = faWithFallback(
                "fa-solid fa-check",
                "✓",
              );
              title.appendChild(titleText);
              title.appendChild(selectIndicator);
              const bar = document.createElement("div");
              bar.className = "dash-progressbar";
              const span = document.createElement("span");
              span.style.width = `${cardData.progress.pct}%`;
              bar.appendChild(span);

              nameWrap.appendChild(title);
              nameWrap.appendChild(bar);
              const stats = document.createElement("div");
              stats.className = "dash-stats";
              const count = document.createElement("span");
              count.className = "dash-stats-progress";
              const playtime = document.createElement("span");
              playtime.className = "dash-stats-playtime";
              playtime.textContent = PlaytimeDuration.formatMinutes(dashboardPlaytime.get(sanitizeOptionalConfigName(cardData.name)) || 0);
              stats.append(count, playtime);
              nameWrap.appendChild(stats);

              const finishBtn = document.createElement("button");
              finishBtn.type = "button";
              finishBtn.className = "dash-finish";
              finishBtn.innerHTML = faWithFallback("fa-solid fa-check", "✓");
              finishBtn.addEventListener("click", async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (ev.detail > 0) finishBtn.blur();
                await window.toggleDashboardGameFinished?.(cardData.name);
              });
              finishBtn.addEventListener("keydown", (ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.stopPropagation();
                }
              });

              card.appendChild(pill);
              card.appendChild(finishBtn);
              card.appendChild(img);
              card.appendChild(nameWrap);
              applyCardFinishedBadge(
                card,
                window.isDashboardGameFinished?.(cardData.name) === true,
              );
              updateDashboardCardProgressCount(card, cardData.progress.unlocked, cardData.progress.total);
              if (isDashboardSelected(cardData.name)) {
                setDashboardCardSelected(card, true);
              }
              (container || gridEl).appendChild(card);

              return {
                element: card,
                pill,
                bar: span,
                img,
                data: { ...cardData },
              };
            };

            if (!bootChunkMode) {
              const frag = document.createDocumentFragment();
              quickCards.forEach((cardData) => {
                const meta = buildDashCard(cardData, frag);
                cardMeta.set(cardData.name, meta);
              });
              gridEl.appendChild(frag);
            } else {
              const chunkSize = 20;
              for (let i = 0; i < quickCards.length; i += chunkSize) {
                const frag = document.createDocumentFragment();
                const max = Math.min(i + chunkSize, quickCards.length);
                for (let j = i; j < max; j += 1) {
                  const cardData = quickCards[j];
                  const meta = buildDashCard(cardData, frag);
                  cardMeta.set(cardData.name, meta);
                }
                gridEl.appendChild(frag);
                await new Promise(requestAnimationFrame);
              }
            }

            // image loading is handled by IntersectionObserver + boot queue

            setDashboardPlatformFilterOptions(items);
            setupDashboardSearch(gridEl);
            updateDashboardCounts(
              filterDashboardStatsByPlatform(items),
              filterDashboardStatsByPlatform(quickCards),
            );
            updateSortIconsUI();
            applyDashboardSortAndFilter();
            reconcileDashboardSelection();
            updateDashboardSelectionUI();
            restoreDashboardScrollAnchor(scrollAnchor);

            (async () => {
              await waitForDetailJobsSeedReady();
              const resolved = await runWithBatching(
                items,
                DASH_DETAIL_BATCH_SIZE,
                DASH_DETAIL_CONCURRENCY,
                async (it) => {
                  const meta = cardMeta.get(it.name);
                  if (!meta) return null;

                  const cfg = await getConfigCached(it.name);
                  const appid = cfg?.appid ? String(cfg.appid) : null;
                  if (appid) {
                    meta.element.dataset.appid = appid;
                    meta.element.dataset._search = (
                      meta.element.dataset.display ||
                      meta.element.dataset.name ||
                      ""
                    )
                      .toString()
                      .concat(" ", appid)
                      .toLowerCase()
                      .normalize("NFD")
                      .replace(/\p{Diacritic}/gu, "");
                    meta.data.appid = appid;
                  }
                  const platform = cfg?.platform || null;
                  const normalizedPlatform =
                    normalizeDashboardImagePlatform(platform);
                  const cardBlacklisted =
                    appid && isAppIdInBlacklist(appid, platform);
                  meta.element.dataset.blacklisted = cardBlacklisted
                    ? "1"
                    : "0";
                  meta.data.blacklisted = cardBlacklisted;
                  if (platform) {
                    meta.data.platform = platform;
                    meta.element.dataset.platform = platform;
                  }
                  const isCurrentPortrait = beginDashboardPortraitRefresh(meta.img);
                  const applyDashboardImg = (img, src, options = {}) => {
                    if (isCurrentPortrait()) applyDashboardCardImage(img, src, options);
                  };
                  const customCoverPath = String(
                    cfg?.custom_cover_path || "",
                  ).trim();
                  let imgSrc = null;
                  if (customCoverPath) {
                    imgSrc =
                      appid
                        ? await resolveDashboardPortraitSrc(appid, normalizedPlatform || null, it.name)
                        : (await window.__resolveRenderableCustomCoverSrc?.(customCoverPath)) || null;
                    if (imgSrc) {
                      applyDashboardImg(meta.img, imgSrc);
                      attachDashboardCardImageErrorHandler(
                        meta.img,
                        meta.element,
                        it.name,
                      );
                    } else {
                      applyDashboardImg(meta.img, fallbackIcon);
                      attachDashboardCardImageErrorHandler(
                        meta.img,
                        meta.element,
                        it.name,
                      );
                    }
                  } else if (appid) {
                    const dashboardCacheKey = makeDashboardImageCacheKey(
                      appid,
                      normalizedPlatform,
                    );
                    try {
                      imgSrc = await resolveDashboardPortraitSrc(appid, normalizedPlatform || null);
                    } catch {
                      imgSrc = null;
                    }
                    if (isCurrentPortrait()) {
                      if (imgSrc) {
                        dashboardImageCache.set(dashboardCacheKey, imgSrc);
                        localStorage.setItem(IMG_CACHE_PREFIX + it.name, imgSrc);
                      } else {
                        dashboardImageCache.delete(dashboardCacheKey);
                        localStorage.removeItem(IMG_CACHE_PREFIX + it.name);
                        clearDashboardCoverEnsureState(appid, normalizedPlatform || null);
                      }
                    }

                    if (imgSrc) {
                      applyDashboardImg(meta.img, imgSrc);
                      if (isCurrentPortrait()) localStorage.setItem(IMG_CACHE_PREFIX + it.name, imgSrc);
                    } else {
                      applyDashboardImg(meta.img, fallbackIcon);
                    }
                    const cardImg = meta.img;
                    attachDashboardCardImageErrorHandler(
                      cardImg,
                      meta.element,
                      it.name,
                    );
                  } else {
                    applyDashboardImg(meta.img, fallbackIcon);
                    attachDashboardCardImageErrorHandler(
                      meta.img,
                      meta.element,
                      it.name,
                    );
                  }

                  if (appid && dashboardCardLayout === "landscape") {
                    await ensureDashboardLandscapeHeaderForCard(meta.element);
                  }

                  const cachedSummary = dashboardSummaryCache.get(it.name);
                  const summaryObservation = cachedSummary?.verified
                    ? null
                    : beginDashboardSummaryObservation(it.name, platform);
                  const progress = cachedSummary?.verified
                    ? normalizeDashboardProgress(cachedSummary)
                    : await computeCardProgress(it.name);
                  if (progress?.valid === false) {
                    queueDashboardSummaryValidation(it.name, {
                      resetAttempts: false,
                    });
                    scheduleDashboardValidationPoll(0);
                    return meta.data;
                  }
                  localStorage.setItem(
                    DASH_PROGRESS_PREFIX + it.name,
                    JSON.stringify(progress),
                  );
                  if (!cachedSummary?.verified) {
                    queueDashboardSummaryWrite(it.name, progress, {
                      platform,
                      appid,
                      ...summaryObservation,
                    });
                  }

                  meta.bar.style.width = `${progress.pct}%`;
                  meta.pill.textContent = tUiFmt(
                    "dashboardCompletePct",
                    { pct: progress.pct },
                    `${progress.pct}% Complete`,
                  );
                  meta.element.dataset.pct = String(progress.pct);
                  meta.element.dataset.unlocked = String(progress.unlocked);
                  meta.element.dataset.total = String(progress.total);
                  meta.element.dataset.updated = String(progress.updated || 0);
                  updateDashboardCardProgressCount(meta.element, progress.unlocked, progress.total);
                  meta.data.progress = progress;

                  return meta.data;
                },
              );
              const ready = resolved
                .map((r) => (r.status === "fulfilled" ? r.value : null))
                .filter((it) => it && it.progress);
              if (ready.length) {
                // An earlier build may finish after a config was deleted.
                // Read the current grid so stale jobs cannot restore old totals.
                refreshDashboardHeaderCountsFromGrid();
                scheduleIdle(refreshDashboardHeaderCountsFromGrid);
                requestDashboardSortAndFilter({
                  reason: "dashboard-detail-ready",
                });
                updateDashboardSelectionUI();
              }
              signalDashboardReady();
            })().catch(() => {
              signalDashboardReady();
            });

            (async function injectPlayButtons() {
              const cards = Array.from(gridEl.querySelectorAll(".dash-card"));
              const names = cards.map((c) => c.dataset.name).filter(Boolean);

              const chunkButtons = bootChunkMode && cards.length > 30;
              const processCard = async (card, idx) => {
                const cfgName = names[idx];
                const meta = cardMeta.get(cfgName);
                const data = meta?.data || {};
                const appidValue = data.appid ? String(data.appid) : null;
                const cardBlacklisted =
                  appidValue &&
                  isAppIdInBlacklist(appidValue, data.platform || null);
                if (card.querySelector(".dash-play")) return;

                const btn = document.createElement("button");
                btn.className = "dash-play is-disabled";
                btn.setAttribute("aria-label", tUi("dashboard.play", "Play"));
                btn.setAttribute("aria-disabled", "true");
                btn.setAttribute("tabindex", "-1");
                btn.innerHTML = faWithFallback("fas fa-play", "▶");
                let playRefreshRevision = 0;
                const refreshPlayButton = async (configHint) => {
                  const revision = ++playRefreshRevision;
                  try {
                    const current =
                      configHint === undefined
                        ? await window.api.getConfigByName(cfgName)
                        : configHint;
                    const exe = String(current?.executable || "").trim();
                    const blocked =
                      !!current?.appid &&
                      isAppIdInBlacklist(
                        String(current.appid), current.platform || null,
                      );
                    const exists =
                      !!exe && await window.api.checkExecutableExists(exe);
                    if (revision !== playRefreshRevision || !card.isConnected) return;
                    btn.classList.toggle("is-disabled", !exists || blocked);
                    btn.setAttribute(
                      "aria-disabled", !exists || blocked ? "true" : "false",
                    );
                    btn.title = blocked
                      ? tUi(
                          "play.blockedBlacklisted",
                          "Blocked while this game is blacklisted",
                        )
                      : exists
                        ? tUi("dashboard.play", "Play")
                        : exe
                          ? tUi(
                              "dashboard.executableNotFound",
                              "Executable not found",
                            )
                          : tUi("dashboard.noExecutable", "No executable set");
                  } catch (error) {
                    logUiEvent("warn", "dashboard:play-refresh-failed", {
                      configName: cfgName,
                      error: error?.message || String(error),
                    });
                  }
                };
                card.__refreshPlayButton = () => refreshPlayButton();
                card.addEventListener("pointerenter", () => {
                  if (btn.classList.contains("is-disabled")) void refreshPlayButton();
                });
                card.addEventListener("focusin", () => {
                  if (btn.classList.contains("is-disabled")) void refreshPlayButton();
                });
                await refreshPlayButton(data);

                const swallowIfDisabled = (e) => {
                  if (btn.classList.contains("is-disabled")) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    return false;
                  }
                };
                [
                  "click",
                  "pointerdown",
                  "pointerup",
                  "mousedown",
                  "mouseup",
                ].forEach((t) =>
                  btn.addEventListener(t, swallowIfDisabled, true),
                );

                btn.addEventListener("click", async (ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  if (btn.classList.contains("is-disabled")) return;
                  let launchConfig;
                  try {
                    // The card may predate Find/Edit. Launch from the saved
                    // config rather than the snapshot captured during its build.
                    launchConfig = await window.api.getConfigByName(cfgName);
                    if (
                      !launchConfig?.executable ||
                      (launchConfig.appid && isAppIdInBlacklist(
                        String(launchConfig.appid), launchConfig.platform || null,
                      ))
                    ) {
                      await refreshPlayButton(launchConfig);
                      return;
                    }
                    const preset =
                      document.getElementById("presetDropdown")?.value;
                    const position =
                      document.getElementById("positionDropdown")?.value;

                    const selectionResult = await window.api.selectActiveConfig(
                      {
                        configName: cfgName,
                        preset,
                        position,
                      },
                    );
                    if (!selectionResult?.success) {
                      logUiEvent("warn", "dashboard:play-selection-failed", {
                        configName: cfgName,
                        error: selectionResult?.error || null,
                      });
                      return;
                    }

                    const sel = document.getElementById("configList");
                    if (sel) {
                      sel.dataset.skipMainUpdateFor = cfgName;
                      sel.value = cfgName;
                      sel.dispatchEvent(new Event("change", { bubbles: true }));
                    }
                  } catch (error) {
                    logUiEvent("warn", "dashboard:play-selection-failed", {
                      configName: cfgName,
                      error: error?.message || String(error),
                    });
                    return;
                  }
                  closeDashboard?.();

                  setOptionsPanelExpanded(true);

                  if (launchConfig.executable) {
                    window.api.launchExecutable({
                      configName: cfgName,
                      executable: launchConfig.executable,
                      arguments: launchConfig.arguments || "",
                      workingDirectory: launchConfig.working_directory || "",
                    });
                  }
                });

                card.dataset.blacklisted = cardBlacklisted ? "1" : "0";

                const blockBtn = document.createElement("button");
                blockBtn.className = "dash-block";
                const removing =
                  blacklistState.showBlacklisted && cardBlacklisted;
                blockBtn.setAttribute(
                  "aria-label",
                  removing
                    ? tUi(
                        "dashboard.blacklistRemoveLabel",
                        "Remove from blacklist",
                      )
                    : tUi("dashboard.blacklistIgnoreLabel", "Ignore game"),
                );
                blockBtn.title = removing
                  ? tUi(
                      "dashboard.blacklistRemoveTitle",
                      "Remove this game from blacklist",
                    )
                  : tUi(
                      "dashboard.blacklistIgnoreTitle",
                      "Stop tracking this game",
                    );
                blockBtn.innerHTML = removing
                  ? faWithFallback("fa-solid fa-check", "✓")
                  : faWithFallback("fa-solid fa-ban", "⛔");
                blockBtn.addEventListener("click", async (ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  try {
                    if (!appidValue) return;
                    const removeMode =
                      blacklistState.showBlacklisted && cardBlacklisted;
                    await handleDashboardBlacklistAction(
                      cfgName,
                      appidValue,
                      data.platform || null,
                      removeMode,
                    );
                  } catch (err) {
                    logUiError("ui:blacklist-dashboard-failed", err);
                    alert(
                      tUi(
                        "alert.blacklistUpdateFailedDetails",
                        "Failed to update blacklist. See logs for details.",
                      ),
                    );
                  }
                });

                card.appendChild(blockBtn);
                card.appendChild(btn);
              };

              if (!chunkButtons) {
                for (let i = 0; i < cards.length; i++) {
                  await processCard(cards[i], i);
                }
              } else {
                const chunkSize = 20;
                for (let i = 0; i < cards.length; i += chunkSize) {
                  const promises = [];
                  const max = Math.min(i + chunkSize, cards.length);
                  for (let j = i; j < max; j += 1) {
                    promises.push(processCard(cards[j], j));
                  }
                  await Promise.all(promises);
                  await new Promise(requestAnimationFrame);
                }
              }
            })();
            computeGridCols();
            const cards = getDashCards();
          } finally {
            // no-op: loop in buildDashboard handles pending rebuilds
          }
        }

        if (dashboardContextMenu && !window.__dashboardContextMenuWired) {
          window.__dashboardContextMenuWired = true;
          window.__dashboardContextMenuIgnoreClick = false;

          dashboardContextMenu.addEventListener("click", async (e) => {
            const btn = e.target.closest(".dash-menu-item");
            if (!btn || btn.disabled) return;
            e.preventDefault();
            e.stopPropagation();
            const action = btn.dataset.action || "";
            const target = dashboardContextTarget;
            if (!target) return;

            if (target.kind === "collection") {
              const collection = dashboardCollections.find(
                (entry) => entry.id === target.collectionId,
              );
              closeDashboardContextMenu();
              if (!collection) return;
              try {
                const collectionAction = btn.dataset.collectionAction;
                if (
                  collectionAction === "manage" ||
                  collectionAction === "color"
                ) {
                  openDashboardCollectionsModal("manage");
                  requestAnimationFrame(() => {
                    const row = dashboardCollectionsList?.querySelector(
                      `.dashboard-collection-row[data-collection-id="${CSS.escape(collection.id)}"]`,
                    );
                    row?.scrollIntoView({ block: "nearest" });
                    const control =
                      collectionAction === "color"
                        ? row?.querySelector(".dashboard-collection-color")
                        : row?.querySelector(
                            ".dashboard-collection-row-action",
                          );
                    control?.focus({ preventScroll: true });
                  });
                  return;
                }
                if (collectionAction === "rename") {
                  await renameDashboardCollection(collection);
                  return;
                }
                if (collectionAction === "choose-image") {
                  const response = await window.api.chooseCollectionImage(
                    collection.id,
                    tUi("dashboard.collections.chooseImage", "Choose Image"),
                  );
                  if (!response?.success) {
                    throw new Error(
                      response?.error || "Image selection failed.",
                    );
                  }
                  if (!response.canceled) {
                    await refreshDashboardCollections({ applyFilter: true });
                  }
                  return;
                }
                if (collectionAction === "remove-image") {
                  const response = await window.api.removeCollectionImage(
                    collection.id,
                  );
                  if (!response?.success) {
                    throw new Error(response?.error || "Image removal failed.");
                  }
                  await refreshDashboardCollections({ applyFilter: true });
                  return;
                }
                if (collectionAction === "delete") {
                  await deleteDashboardCollection(collection);
                }
              } catch (error) {
                showNotification(
                  error?.message || "Collection update failed.",
                  "#f44336",
                );
              }
              return;
            }
            if (!target.name) return;

            if (action === "languages") {
              const isHidden =
                dashboardMenuLanguageControl?.classList.contains("hidden");
              if (isHidden) {
                closeDashboardCoverMenu();
                populateDashboardLanguageMenu();
                dashboardMenuLanguageControl?.classList.remove("hidden");
                dashboardMenuLanguageControl?.setAttribute(
                  "aria-hidden",
                  "false",
                );
                positionDashboardLanguageMenu();
                if (window.__dashboardControllerActivating !== true) {
                  dashboardMenuLanguageSelect?.focus({ preventScroll: true });
                }
              } else {
                closeDashboardLanguageMenu(true);
              }
              return;
            }

            if (action === "redownload-cover") {
              if (isDashboardCoverMenuOpen()) {
                closeDashboardCoverMenu(true);
              } else {
                dashboardMenuLanguageControl?.classList.add("hidden");
                dashboardMenuLanguageControl?.setAttribute(
                  "aria-hidden",
                  "true",
                );
                dashboardMenuCoverChoices?.classList.remove("hidden");
                dashboardMenuCoverChoices?.setAttribute("aria-hidden", "false");
                dashboardMenuRedownloadCover?.setAttribute(
                  "aria-expanded",
                  "true",
                );
                positionDashboardCoverMenu();
                getDashboardCoverMenuItems()[0]?.focus({ preventScroll: true });
              }
              return;
            }

            if (action === "remove-collections") {
              const expanded =
                !dashboardMenuRemoveCollectionChoices?.classList.contains(
                  "hidden",
                );
              dashboardMenuRemoveCollectionChoices?.classList.toggle(
                "hidden",
                expanded,
              );
              if (!expanded) {
                positionDashboardContextMenu(
                  Number.parseFloat(dashboardContextMenu.style.left) || 8,
                  Number.parseFloat(dashboardContextMenu.style.top) || 8,
                );
              }
              return;
            }

            closeDashboardContextMenu();
            try {
              if (action === "edit") {
                await window.openEditConfigModalByName?.(target.name);
                return;
              }
              if (action === "toggle-finished") {
                await window.toggleDashboardGameFinished?.(target.name);
                return;
              }
              if (action === "find-executable") {
                await window.findExecutableForConfig?.(target.name);
                return;
              }
              if (action === "backup-saves") {
                await window.backupGameSavesForConfig?.(target.name);
                return;
              }
              if (action === "restore-saves") {
                await window.restoreGameSavesForConfig?.(target.name);
                return;
              }
              if (action === "edit-collections") {
                openDashboardCollectionsModal(
                  "membership",
                  getDashboardContextCollectionGames(target),
                );
                return;
              }
              if (action === "remove-from-collection") {
                const collectionId = btn.dataset.collectionId;
                const games = getDashboardContextCollectionGames(target);
                if (!collectionId || !games.length) return;
                const response = await window.api.removeGamesFromCollection(
                  collectionId,
                  games,
                );
                if (!response?.success) {
                  throw new Error(
                    response?.error || "Collection update failed.",
                  );
                }
                await refreshDashboardCollections({ applyFilter: true });
                showNotification(
                  tUi("dashboard.collections.updated", "Collections updated."),
                  "#4CAF50",
                );
                return;
              }
              if (action === "select") {
                const card = target.el || null;
                if (card) {
                  toggleDashboardSelectionForCard(card);
                }
                return;
              }
              if (action === "select-visible") {
                selectAllVisibleDashboardCards();
                return;
              }
              if (action === "clear-selection") {
                clearDashboardSelection();
                return;
              }
              if (action === "delete") {
                const scope = getDashboardSelectionScope(target);
                if (scope?.mode === "selection") {
                  await deleteDashboardSelection();
                } else {
                  await deleteConfigByName(target.name, target.displayName);
                }
                return;
              }
              if (DASHBOARD_GAME_LINK_ACTIONS.includes(action)) {
                await executeDashboardGameLink(action, target);
                return;
              }
              if (action === "ignore") {
                const scope = getDashboardSelectionScope(target);
                if (scope?.mode === "selection") {
                  await ignoreDashboardSelection();
                } else {
                  const cfg = await getConfigCached(target.name);
                  const appid = target.appid || cfg?.appid || "";
                  const platform = target.platform || cfg?.platform || null;
                  const isBlacklisted = appid
                    ? isAppIdInBlacklist(String(appid), platform)
                    : false;
                  const removeMode = isBlacklisted;
                  await handleDashboardBlacklistAction(
                    target.name,
                    String(appid || ""),
                    platform,
                    removeMode,
                  );
                }
                return;
              }
              if (action === "regen") {
                const cfg = await getConfigCached(target.name);
                const appid = target.appid || cfg?.appid || "";
                const platform = target.platform || cfg?.platform || "auto";
                if (!appid) {
                  showNotification(
                    tUi(
                      "alert.missingAppIdConfigShort",
                      "Missing AppID for this config.",
                    ),
                    "#f44336",
                  );
                  return;
                }
                pendingSchemaRefresh = {
                  appid: String(appid).trim(),
                  name: target.name,
                };
                const result = await window.api.regenerateSchema({
                  name: target.name,
                  appid,
                  platform,
                });
                showNotification(
                  result?.message || "Schema regeneration finished.",
                  result?.success ? "#4CAF50" : "#f44336",
                );
                if (result?.success && configList?.value === target.name) {
                  const lang = getCurrentAchievementLanguage();
                  try {
                    await buildMainAchievementsTable(target.name, lang);
                  } catch (err) {
                    console.error(
                      tUi(
                        "log.refreshAchievementsFailed",
                        "Refresh achievements table failed:",
                      ),
                      err,
                    );
                  }
                }
              }
            } catch (err) {
              console.error(
                tUi(
                  "log.dashboardMenuActionFailed",
                  "Dashboard menu action failed:",
                ),
                err,
              );
            }
          });

          dashboardContextMenu.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
          });

          dashboardMenuLanguageSelect?.addEventListener(
            "change",
            async (event) => {
              const target = dashboardContextTarget;
              const selectedLanguage = String(event.target?.value || "");
              if (!target?.name || !selectedLanguage) return;
              const scope = getDashboardSelectionScope(target);
              const names = Array.isArray(scope?.names)
                ? [...scope.names]
                : [target.name];
              dashboardMenuLanguageSelect.disabled = true;
              closeDashboardContextMenu();
              try {
                await applyDashboardAchievementLanguage(
                  names,
                  selectedLanguage,
                );
              } catch (error) {
                logUiError("ui:dashboard-language-update-failed", error);
                showNotification(
                  error?.message ||
                    tUi(
                      "alert.configLoadFailed",
                      "Something went wrong updating the config.",
                    ),
                  "#f44336",
                );
              }
            },
          );

          dashboardMenuCoverChoices?.addEventListener(
            "click",
            async (event) => {
              const button = event.target.closest(".dash-menu-item");
              if (!button || button.disabled) return;
              event.preventDefault();
              event.stopPropagation();
              const configName =
                dashboardContextTarget?.kind === "config"
                  ? dashboardContextTarget.name
                  : "";
              if (!configName) return;
              const action = button.dataset.action;
              closeDashboardContextMenu();
              if (action === "redownload-portrait-cover") {
                await window.redownloadGameCoverForConfig?.(configName, {
                  refreshEmbedded: false,
                });
              } else if (action === "redownload-hero" || action === "redownload-all") {
                await window.GameArtworkControls?.open(configName, action === "redownload-all" ? "all" : "hero");
              } else if (action === "redownload-landscape-cover") {
                await window.redownloadGameLandscapeCoverForConfig?.(
                  configName,
                );
              }
            },
          );

          document.addEventListener(
            "pointerdown",
            (e) => {
              if (!window.__dashboardContextMenuOpen) return;
              if (e.target.closest("#dashboardMenuLanguageControl")) return;
              if (e.target.closest("#dashboardMenuCoverChoices")) return;
              if (e.target.closest("#dashboardContextMenu")) return;
              window.__dashboardContextMenuIgnoreClick = true;
              closeDashboardContextMenu();
              setTimeout(() => {
                window.__dashboardContextMenuIgnoreClick = false;
              }, 0);
            },
            true,
          );

          gridEl.addEventListener("contextmenu", (e) => {
            if (!window.__dashboardOpen) return;
            const card = e.target.closest(".dash-card");
            if (!card) return;
            e.preventDefault();
            e.stopPropagation();
            openDashboardContextMenuForCard(card, {
              x: e.clientX,
              y: e.clientY,
            });
          });
        }
        try {
          window.buildDashboard = buildDashboard;
        } catch {}

        const dashboardSchemaCache = new Map();
        const dashboardSavedCache = new Map();

        async function getSchemaCached(cfgName) {
          if (dashboardSchemaCache.has(cfgName)) {
            return dashboardSchemaCache.get(cfgName);
          }
          const achData = await window.api.loadAchievementData(cfgName, {
            includeRarity: false,
          });
          if (achData?.error) {
            throw new Error(String(achData.error));
          }
          const list = Array.isArray(achData?.achievements)
            ? achData.achievements
            : [];
          dashboardSchemaCache.set(cfgName, list);
          return list;
        }

        async function getSavedCached(cfgName) {
          if (dashboardSavedCache.has(cfgName)) {
            return dashboardSavedCache.get(cfgName);
          }
          const cfg = await getConfigCached(cfgName);
          const useCacheOnly =
            String(cfg?.platform || "")
              .trim()
              .toLowerCase() === "epic-official";
          const saved = await window.api.loadSavedAchievements(
            cfgName,
            useCacheOnly ? { cacheOnly: true } : {},
          );
          const savedMap =
            saved?.achievements && typeof saved.achievements === "object"
              ? saved.achievements
              : {};
          // Several platforms intentionally return a usable persisted cache
          // together with a source-unavailable warning. Reject only an empty
          // error fallback; otherwise the cached achievements remain valid.
          if (saved?.error && Object.keys(savedMap).length === 0) {
            throw new Error(String(saved.error));
          }
          dashboardSavedCache.set(cfgName, savedMap);
          return savedMap;
        }

        async function computeCardProgress(cfgName) {
          try {
            const [list, savedMap] = await Promise.all([
              getSchemaCached(cfgName),
              getSavedCached(cfgName),
            ]);
            if (!list.length) {
              return {
                pct: 0,
                unlocked: 0,
                total: 0,
                updated: 0,
                valid: false,
              };
            }

            let unlocked = 0;
            let maxTs = 0;
            for (const a of list) {
              const s = savedMap[a.name];
              if (s?.earned) unlocked++;
              const t = Number(s?.earned_time || 0);
              if (t > 0) {
                const tsMs = String(t).length === 10 ? t * 1000 : t;
                if (tsMs > maxTs) maxTs = tsMs;
              }
            }
            return {
              pct: Math.round((unlocked / list.length) * 100),
              unlocked,
              total: list.length,
              updated: maxTs,
              valid: true,
            };
          } catch {
            return {
              pct: 0,
              unlocked: 0,
              total: 0,
              updated: 0,
              valid: false,
            };
          }
        }

        async function updateCardProgressUI(cardEl, cfgName, options = {}) {
          const summaryObservation = beginDashboardSummaryObservation(
            cfgName,
            cardEl?.dataset?.platform,
          );
          const progress =
            options?.progress && typeof options.progress === "object"
              ? options.progress
              : await computeCardProgress(cfgName);
          if (progress?.valid === false) return progress;
          const { pct, unlocked, total, updated } = progress;
          const bar = cardEl.querySelector(".dash-progressbar > span");
          const pill = cardEl.querySelector(".dash-progresspill");
          if (bar) bar.style.width = pct + "%";
          if (pill) {
            pill.textContent = tUiFmt(
              "dashboardCompletePct",
              { pct },
              `${pct}% Complete`,
            );
            pill.title = total
              ? `Unlocked ${unlocked} / ${total}`
              : "No achievements found";
          }

          cardEl.dataset.pct = String(pct);
          cardEl.dataset.unlocked = String(unlocked);
          cardEl.dataset.total = String(total);
          cardEl.dataset.updated = String(updated || 0);
          updateDashboardCardProgressCount(cardEl, unlocked, total);
          try {
            localStorage.setItem(
              DASH_PROGRESS_PREFIX + cfgName,
              JSON.stringify({ pct, unlocked, total, updated }),
            );
          } catch {}
          const summaryQueued = queueDashboardSummaryWrite(
            cfgName,
            { pct, unlocked, total, updated },
            {
              platform: cardEl?.dataset?.platform || null,
              appid: cardEl?.dataset?.appid || null,
              ...summaryObservation,
            },
          );

          const st =
            typeof getMultiSortState === "function"
              ? getMultiSortState()
              : null;
          if (
            !options?.skipSort &&
            st &&
            (st.progress !== "off" || st.updated !== "off")
          ) {
            requestDashboardSortAndFilter({
              reason: options?.reason || "card-progress-update",
            });
          }
          if (!options?.skipSort) refreshDashboardHeaderCountsFromGrid();
          return { ...progress, summaryQueued };
        }

        try {
          window.updateCardProgressUI = updateCardProgressUI;
        } catch {}

        async function refreshDashboardCardProgress(cfgName, options = {}) {
          const safeName = String(cfgName || "").trim();
          if (!safeName) return false;
          clearDashboardSavedCache(safeName);
          if (options?.clearSchema === true) {
            clearDashboardSchemaCache(safeName);
          }
          if (!window.__dashboardOpen) {
            window.__dashboardNeedsRebuild = true;
            return false;
          }
          const card = document.querySelector(
            `.dash-card[data-name="${CSS.escape(safeName)}"]`,
          );
          if (!card) {
            window.__dashboardNeedsRebuild = true;
            return false;
          }
          const progress = await updateCardProgressUI(card, safeName, {
            skipSort: options?.skipSort === true,
            reason: options?.reason || "dashboard-card-refresh",
          });
          if (options?.skipSort === true)
            refreshDashboardHeaderCountsFromGrid();
          return (
            progress?.valid !== false &&
            Number(progress?.total) > 0 &&
            progress?.summaryQueued === true
          );
        }

        function clearDashboardSavedCache(cfgName) {
          if (!cfgName) return;
          dashboardSavedCache.delete(cfgName);
        }
        function clearDashboardSchemaCache(cfgName) {
          if (!cfgName) return;
          dashboardSchemaCache.delete(cfgName);
        }
        function clearDashboardCachesFor(cfgName) {
          if (!cfgName) return;
          dashboardConfigCache.delete(cfgName);
          clearDashboardSavedCache(cfgName);
          clearDashboardSchemaCache(cfgName);
        }

        async function getSteamOfficialDashboardConfigNames() {
          let configs = Array.from(configMetaIndex.values()).filter(Boolean);
          if (
            !configs.length &&
            typeof window.api?.loadConfigs === "function"
          ) {
            try {
              configs = normalizeConfigList(await window.api.loadConfigs());
              if (configs.length) {
                cacheConfigMeta(configs);
              }
            } catch {}
          }

          const out = new Set();
          for (const cfg of configs) {
            const name = String(cfg?.name || "").trim();
            const platform = String(cfg?.platform || "")
              .trim()
              .toLowerCase();
            if (name && platform === "steam-official") {
              out.add(name);
            }
          }

          const lastName = String(lastSelectedConfigMeta?.name || "").trim();
          const lastPlatform = String(lastSelectedConfigMeta?.platform || "")
            .trim()
            .toLowerCase();
          if (lastName && lastPlatform === "steam-official") {
            out.add(lastName);
          }

          return Array.from(out);
        }

        function clearDashboardProgressSnapshot(cfgName) {
          if (!cfgName) return;
          clearDashboardSavedCache(cfgName);
          dashboardSummaryCache.delete(cfgName);
          dashboardSummaryPendingWrites.delete(cfgName);
          completeDashboardSummaryValidation(cfgName);
          try {
            localStorage.removeItem(`${DASH_PROGRESS_PREFIX}${cfgName}`);
          } catch {}
        }

        async function refreshSteamOfficialDashboardAfterAccountChange() {
          const names = await getSteamOfficialDashboardConfigNames();
          if (!names.length) {
            if (!window.__dashboardOpen) {
              window.__dashboardNeedsRebuild = true;
            }
            return;
          }

          names.forEach(clearDashboardProgressSnapshot);

          if (!window.__dashboardOpen) {
            window.__dashboardNeedsRebuild = true;
            return;
          }

          if (typeof refreshDashboardProgress === "function") {
            await refreshDashboardProgress({
              reason: "steam-official-account-change",
            });
            return;
          }

          if (typeof buildDashboard === "function") {
            await buildDashboard();
          }
        }

        let dashboardProgressRefreshPromise = null;
        let dashboardProgressRefreshRequested = false;
        async function refreshDashboardProgress(options = {}) {
          const clearSchema = options?.clearSchema === true;
          const forceRebuild = options?.forceRebuild === true;
          dashboardProgressRefreshRequested = true;
          if (dashboardProgressRefreshPromise) {
            return dashboardProgressRefreshPromise;
          }
          dashboardProgressRefreshPromise = (async () => {
            while (dashboardProgressRefreshRequested) {
              dashboardProgressRefreshRequested = false;
              if (clearSchema) {
                dashboardSchemaCache.clear();
              }
              dashboardSavedCache.clear();
              if (!window.__dashboardOpen) {
                window.__dashboardNeedsRebuild = true;
                continue;
              }
              const cards = Array.from(
                gridEl?.querySelectorAll(".dash-card") || [],
              );
              if (forceRebuild || !cards.length) {
                await buildDashboard();
                continue;
              }
              let anyChange = false;
              let processed = 0;
              for (const card of cards) {
                const cfgName = card.getAttribute("data-name");
                if (!cfgName) continue;
                try {
                  const progress = await computeCardProgress(cfgName);
                  const refreshed = await updateCardProgressUI(card, cfgName, {
                    progress,
                    skipSort: true,
                  });
                  if (refreshed?.valid === false) {
                    queueDashboardSummaryValidation(cfgName, {
                      resetAttempts: false,
                    });
                  } else {
                    anyChange = true;
                  }
                } catch {}
                processed += 1;
                if (processed % DASH_POLL_BATCH_SIZE === 0) {
                  await yieldDashboardPoll();
                }
              }
              if (anyChange) {
                refreshDashboardHeaderCountsFromGrid();
                try {
                  requestDashboardSortAndFilter({
                    reason: options?.reason || "dashboard-progress-refresh",
                  });
                } catch {}
              }
              if (dashboardSummaryValidationQueue.size) {
                scheduleDashboardValidationPoll(0);
              }
            }
          })().finally(() => {
            dashboardProgressRefreshPromise = null;
          });
          return dashboardProgressRefreshPromise;
        }
        try {
          window.__clearDashboardSavedCache = clearDashboardSavedCache;
          window.__clearDashboardSchemaCache = clearDashboardSchemaCache;
          window.__clearDashboardCachesFor = clearDashboardCachesFor;
          window.refreshDashboardCardProgress = refreshDashboardCardProgress;
          window.refreshDashboardProgress = refreshDashboardProgress;
          window.refreshDashboardCardsFromSummary =
            refreshDashboardCardsFromSummary;
          window.refreshSteamOfficialDashboardAfterAccountChange =
            refreshSteamOfficialDashboardAfterAccountChange;
        } catch {}

        function selectConfigInDropdown(name) {
          const sel = document.getElementById("configList");
          if (!sel) return false;

          const options = Array.from(sel.options);
          let opt = options.find((o) => o.value === name);
          if (!opt) {
            const displayMatches = options.filter(
              (o) => o.text.trim() === name,
            );
            if (displayMatches.length === 1) opt = displayMatches[0];
          }
          if (opt) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          }
          return false;
        }
        async function openCardFromDashboard(card) {
          if (!card) return;
          const safeName = card.getAttribute("data-name");

          if (typeof window.setActiveCard === "function") {
            window.setActiveCard(safeName);
          } else {
            document.querySelectorAll(".dash-card").forEach((el) => {
              el.classList.toggle(
                "active",
                el.getAttribute("data-name") === safeName,
              );
            });
          }

          const selectInDropdown =
            typeof window.selectConfigInDropdown === "function"
              ? window.selectConfigInDropdown
              : function (name) {
                  const sel = document.getElementById("configList");
                  if (!sel) return false;
                  const options = Array.from(sel.options);
                  let opt = options.find((o) => o.value === name);
                  if (!opt) {
                    const displayMatches = options.filter(
                      (o) => o.text.trim() === name,
                    );
                    if (displayMatches.length === 1) opt = displayMatches[0];
                  }
                  if (opt) {
                    sel.value = opt.value;
                    sel.dispatchEvent(new Event("change", { bubbles: true }));
                    return true;
                  }
                  return false;
                };

          let ok = selectInDropdown(safeName);
          if (!ok && typeof reloadConfigsDropdown === "function") {
            await reloadConfigsDropdown(true);
            ok = selectInDropdown(safeName);
          }
          if (!ok && window.api?.updateConfig) {
            const cfg = await getConfigCached(safeName);
            const blocked =
              !!cfg?.appid &&
              isAppIdInBlacklist(String(cfg.appid), cfg?.platform || null);
            window.api.updateConfig({
              configName: safeName,
              allowBlacklistedSelection: blocked,
            });
            const lang = getCurrentAchievementLanguage();
            await buildMainAchievementsTable(safeName, lang).catch(() => {});
          }

          const input = document.getElementById("dashboardSearchInput");
          if (input && typeof input.resetSearch === "function")
            input.resetSearch();

          setOptionsPanelExpanded(true);

          closeDashboard();
        }
        window.openCardFromDashboard = openCardFromDashboard;
        window.setActiveCard = setActiveCard;
        window.selectConfigInDropdown = selectConfigInDropdown;
        gridEl.onclick = (e) => {
          if (
            window.__dashboardContextMenuOpen ||
            window.__dashboardContextMenuIgnoreClick
          ) {
            closeDashboardContextMenu();
            window.__dashboardContextMenuIgnoreClick = false;
            return;
          }
          const card = e.target.closest(".dash-card");
          if (!card) return;
          if ((e.ctrlKey || e.metaKey) && !e.target.closest(".dash-play")) {
            toggleDashboardSelectionForCard(card);
            card.focus({ preventScroll: true });
            return;
          }
          void openCardFromDashboard(card);
          const input = document.getElementById("dashboardSearchInput");
          if (input && typeof input.resetSearch === "function") {
            input.resetSearch();
          }

          openOptionsPanel();
          closeDashboard();
        };

        dashboardSelectionIgnoreBtn?.addEventListener("click", async () => {
          await ignoreDashboardSelection();
        });
        dashboardSelectionDeleteBtn?.addEventListener("click", async () => {
          await deleteDashboardSelection();
        });
        dashboardSelectionClearBtn?.addEventListener("click", () => {
          clearDashboardSelection();
        });
        dashboardSelectionCollectionBtn?.addEventListener("click", () => {
          const entries = getDashboardSelectedEntriesFromCards();
          if (entries.length) {
            openDashboardCollectionsModal("membership", entries);
          }
        });
        dashboardCollectionFilter?.addEventListener("change", () => {
          selectDashboardCollection(dashboardCollectionFilter.value || "all");
        });
        dashboardViewModeSelect?.addEventListener("click", (event) => {
          const moveBtn = event.target.closest("[data-view-move]");
          if (moveBtn) {
            const key = moveBtn.dataset.viewMove;
            const dir = Number(moveBtn.dataset.dir || 0);
            const selected = window.DashboardViewSettings.move(getDashboardViewSelection(), key, dir);
            saveDashboardSettings({ viewSections: selected.join(",") });
            return;
          }
          const fmtBtn = event.target.closest("[data-view-format]");
          if (fmtBtn) {
            const fmt = fmtBtn.dataset.viewFormat;
            for (const b of dashboardViewModeSelect.querySelectorAll("[data-view-format]")) {
              b.setAttribute("aria-pressed", String(b === fmtBtn));
            }
            void window.DashboardExperience?.setSectionFormat?.(fmt);
            return;
          }
          const option = event.target.closest("[data-view]");
          if (!option) return;
          explicitGlobalSortActive = false;
          const selected = window.DashboardViewSettings.toggle(getDashboardViewSelection(), option.dataset.view);
          saveDashboardSettings({ viewSections: selected.join(","), viewMode: selected.includes("collections")
            ? selected.includes("configs") ? "both" : "collections" : "configs" });
          selectDashboardCollection("all");
        });
        dashboardCardLayoutToggle?.addEventListener("click", () => {
          const next =
            dashboardCardLayout === "landscape" ? "portrait" : "landscape";
          void persistDashboardCardLayout(next);
        });
        dashboardCollectionBackBtn?.addEventListener("click", () => {
          selectDashboardCollection("all");
          if (getDashboardViewMode() === "collections") {
            dashboardCollectionCards
              ?.querySelector(".dashboard-collection-card")
              ?.focus({ preventScroll: true });
          }
        });
        dashboardCollectionsHomeCreateBtn?.addEventListener("click", () => {
          openDashboardCollectionCreateModal();
        });
        dashboardCollectionsHomeManageBtn?.addEventListener("click", () => {
          openDashboardCollectionsModal("manage");
        });
        dashboardCollectionsCreateBtn?.addEventListener("click", () => {
          openDashboardCollectionCreateModal();
        });
        dashboardCollectionCreateColor?.addEventListener(
          "input",
          updateDashboardCollectionCreatePreview,
        );
        document
          .getElementById("dashboardCollectionCreateChooseImage")
          ?.addEventListener("click", () => {
            if (dashboardCollectionCreateBusy) return;
            const request = ++dashboardCollectionCreateImageRequest;
            void window.api
              .pickCollectionImage(
                tUi("dashboard.collections.chooseImage", "Choose Image"),
              )
              .then((response) => {
                if (!response?.success) {
                  throw new Error(response?.error || "Image selection failed.");
                }
                if (
                  request !== dashboardCollectionCreateImageRequest ||
                  dashboardCollectionCreateBusy ||
                  dashboardCollectionCreateModal.classList.contains("hidden") ||
                  response.canceled ||
                  !response.sourcePath
                )
                  return;
                dashboardCollectionCreateImagePath = response.sourcePath;
                dashboardCollectionCreatePreviewImage.src = response.previewUrl;
                updateDashboardCollectionCreatePreview();
              })
              .catch((error) =>
                showNotification(
                  error?.message || "Image selection failed.",
                  "#f44336",
                ),
              );
          });
        dashboardCollectionCreateRemoveImage?.addEventListener("click", () => {
          if (dashboardCollectionCreateBusy) return;
          dashboardCollectionCreateImageRequest += 1;
          dashboardCollectionCreateImagePath = "";
          updateDashboardCollectionCreatePreview();
        });
        dashboardCollectionCreateForm?.addEventListener("submit", (event) => {
          event.preventDefault();
          void createDashboardCollection().catch((error) =>
            showNotification(
              error?.message ||
                tUi(
                  "alert.configLoadFailed",
                  "Failed to create the collection.",
                ),
              "#f44336",
            ),
          );
        });
        document
          .getElementById("dashboardCollectionCreateClose")
          ?.addEventListener("click", closeDashboardCollectionCreateModal);
        dashboardCollectionCreateModal?.addEventListener("click", (event) => {
          if (event.target === dashboardCollectionCreateModal) {
            closeDashboardCollectionCreateModal();
          }
        });
        dashboardCollectionsApplyBtn?.addEventListener("click", () => {
          dashboardCollectionsApplyBtn.disabled = true;
          void applyDashboardCollectionMemberships()
            .catch((error) =>
              showNotification(
                error?.message ||
                  tUi(
                    "alert.configLoadFailed",
                    "Failed to update collections.",
                  ),
                "#f44336",
              ),
            )
            .finally(() => {
              dashboardCollectionsApplyBtn.disabled = false;
            });
        });
        dashboardCollectionsCloseBtn?.addEventListener(
          "click",
          closeDashboardCollectionsModal,
        );
        dashboardCollectionsModal?.addEventListener("click", (event) => {
          if (event.target === dashboardCollectionsModal) {
            closeDashboardCollectionsModal();
          }
        });
        document.addEventListener("keydown", (event) => {
          if (
            event.key === "Escape" &&
            !dashboardCollectionCreateModal?.classList.contains("hidden")
          ) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeDashboardCollectionCreateModal();
          } else if (
            event.key === "Escape" &&
            isDashboardCollectionsModalOpen()
          ) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeDashboardCollectionsModal();
          }
        });

        window.api?.onCollectionsChanged?.(() => {
          void refreshDashboardCollections({
            renderModal: true,
            applyFilter: true,
          }).catch((error) =>
            console.error("Failed to refresh collections:", error),
          );
        });
        updateDashboardCardLayoutUi();
        void loadPreferencesCached()
          .then((prefs) =>
            updateDashboardCardLayoutUi(prefs?.dashboardCardLayout),
          )
          .catch(() => updateDashboardCardLayoutUi("portrait"));
        renderDashboardCollectionGallery();
        void ensureDashboardCollectionsLoaded();

        // --- MULTI-SORT ---
        const SORT_KEYS = ["name", "progress", "updated", "lastPlayed", "added"];
        const STORE = {
          name: dashboardUiStorageKeys.nameSort,
          progress: dashboardUiStorageKeys.progressSort,
          updated: dashboardUiStorageKeys.updatedSort,
          lastPlayed: dashboardUiStorageKeys.lastPlayedSort,
          added: dashboardUiStorageKeys.addedSort,
        };

        function getMultiSortState() {
          return {
            name: getDashboardSetting("nameSort", STORE.name) || "asc",
            progress:
              getDashboardSetting("progressSort", STORE.progress) || "off",
            updated: getDashboardSetting("updatedSort", STORE.updated) || "off",
            lastPlayed: getDashboardSetting("lastPlayedSort", STORE.lastPlayed) || "off",
            added: getDashboardSetting("addedSort", STORE.added) || "off",
          };
        }
        function getDashboardSortPriority() {
          const saved = getDashboardSetting("sortPriority", dashboardUiStorageKeys.sortPriority);
          const keys = isValidDashboardSetting("sortPriority", saved) ? saved.split(",") : [];
          return [...keys, ...DASH_SORT_PRIORITY_DEFAULT.filter(key => !keys.includes(key))];
        }
        function cycle(v) {
          return v === "off" ? "asc" : v === "asc" ? "desc" : "off";
        }

        let explicitGlobalSortActive = false;
        function isGlobalSortHidingShelves(st = getMultiSortState()) {
          if (explicitGlobalSortActive) return true;
          return st.name === "desc" || ["progress", "updated", "lastPlayed", "added"].some(k => st[k] !== "off");
        }
        function setSort(mode) {
          if (!SORT_KEYS.includes(mode)) return;
          if (mode === "name" && isDashboardCollectionGallerySort()) {
            saveDashboardSetting(
              "collectionNameSort",
              DASH_COLLECTION_NAME_SORT_STORE,
              cycle(getDashboardCollectionNameSort()),
            );
            renderDashboardCollectionGallery();
            updateSortIconsUI();
            return;
          }
          const st = getMultiSortState();
          st[mode] = mode === "lastPlayed" || mode === "added"
            ? st[mode] === "off" ? "desc" : st[mode] === "desc" ? "asc" : "off"
            : cycle(st[mode]);
          const priority = getDashboardSortPriority();
          // The latest enabled/changed criterion becomes primary. The others
          // retain their directions and their relative order for tie-breaking.
          const nextPriority = st[mode] !== "off"
            ? [mode, ...priority.filter((key) => key !== mode)] : priority;
          const hasAnyNonDefault = st.name !== "asc" || ["progress", "updated", "lastPlayed", "added"].some(k => st[k] !== "off");
          explicitGlobalSortActive = st[mode] !== "off" && (mode !== "name" || hasAnyNonDefault || st.name === "asc");
          saveDashboardSettings({
            [`${mode}Sort`]: st[mode],
            sortPriority: nextPriority.join(","),
          });
          updateSortIconsUI(st);
          applyDashboardSortAndFilter();
          if (mode === "lastPlayed" && st.lastPlayed !== "off") {
            void refreshDashboardLastPlayed();
          }
        }
        window.__dashboardCycleSort = setSort;

        const dashboardPlatformMenu = document.getElementById("dashboardPlatformMenu");
        const dashboardPlatformOptionsHost = document.getElementById("dashboardPlatformOptions");
        const applyPlatformFilterSelection = (rawPlatform) => {
          const selected = normalizeDashboardPlatformValue(rawPlatform);
          if (!dashboardPlatformFilterOptions.includes(selected)) return;
          saveDashboardSetting(
            "platformFilter",
            DASH_PLATFORM_FILTER_STORE,
            selected,
          );
          updateDashboardPlatformFilterUi();
          applyDashboardSortAndFilter();
        };
        dashboardPlatformFilterSelect?.addEventListener("change", () => {
          applyPlatformFilterSelection(dashboardPlatformFilterSelect.value);
        });
        dashboardPlatformOptionsHost?.addEventListener("click", (event) => {
          const btn = event.target.closest("button[data-platform]");
          if (!btn) return;
          applyPlatformFilterSelection(btn.dataset.platform);
          if (dashboardPlatformMenu) {
            dashboardPlatformMenu.open = false;
            dashboardPlatformMenu
              .querySelector("summary")
              ?.focus({ preventScroll: true });
          }
        });
        dashboardClearFiltersBtn?.addEventListener("click", () => {
          saveDashboardSetting(
            "platformFilter",
            DASH_PLATFORM_FILTER_STORE,
            "all",
          );
          updateDashboardPlatformFilterUi();
          const searchInput = document.getElementById("dashboardSearchInput");
          if (searchInput) searchInput.value = "";
          filterDashboardCollectionCards();
          applyDashboardSortAndFilter({ preserveScroll: true });
          updateDashboardClearFiltersUi();
          document.getElementById("dashboardSearchInput")?.focus({
            preventScroll: true,
          });
        });

        function updateSortIconsUI(st = getMultiSortState()) {
          const gallerySort = isDashboardCollectionGallerySort();
          const nameSort = gallerySort
            ? getDashboardCollectionNameSort()
            : st.name;
          const activeOrder = gallerySort ? (nameSort === "off" ? [] : ["name"])
            : getDashboardSortPriority().filter((key) => st[key] !== "off");
          const setBtn = (id, state, title, key) => {
            const btn = document.getElementById(id);
            if (!btn) return;
            btn.classList.toggle("active", state !== "off");
            btn.setAttribute(
              "aria-pressed",
              state !== "off" ? "true" : "false",
            );
            const dirEl = btn.querySelector(".dir");
            if (dirEl)
              dirEl.textContent =
                state === "asc" ? "↑" : state === "desc" ? "↓" : "·";
            const rank = activeOrder.indexOf(key) + 1;
            let badge = btn.querySelector(".sort-priority");
            if (!badge) {
              badge = document.createElement("span");
              badge.className = "sort-priority";
              badge.setAttribute("aria-hidden", "true");
              btn.insertBefore(badge, btn.querySelector(".dashboard-sort-label"));
            }
            badge.hidden = rank === 0;
            badge.textContent = rank ? `${rank}.` : "";
            if (title) {
              btn.title = rank ? `${rank}. ${title}` : title;
              btn.setAttribute("aria-label", btn.title);
            }
          };
          setBtn(
            "sort-name",
            nameSort,
            tUi("title.sort-name-cycle", "Sort by name (A-Z / Z-A / Off)"),
            "name",
          );
          setBtn(
            "sort-progress",
            st.progress,
            tUi(
              "title.sort-progress-cycle",
              "Sort by progress (low-high / high-low / Off)",
            ),
            "progress",
          );
          setBtn(
            "sort-last-played",
            st.lastPlayed,
            tUi("dashboard.sort.lastPlayedTooltip", "Sort by last played (newest / oldest / Off)"),
            "lastPlayed",
          );
          setBtn(
            "sort-time",
            st.updated,
            tUi(
              "title.sort-time-cycle",
              "Sort by last updated (oldest-newest / newest-oldest / Off)",
            ),
            "updated",
          );
          setBtn("sort-last-added", st.added,
            tUi("dashboard.sort.lastAddedTooltip", "Sort by last added (newest / oldest / Off)"), "added");
          const summary = document.getElementById("dashboardSortSummaryText");
          if (summary) {
            const labels = {
              lastPlayed: tUi("dashboard.sort.lastPlayed", "Last Played"),
              added: tUi("dashboard.sort.lastAdded", "Last added"),
              updated: tUi("achievements.sortDateLabel", "Date"),
              progress: tUi("overlay.progressLabel", "Progress"),
              name: tUi("achievements.sortNameLabel", "Name"),
            };
            const activeSorts = activeOrder.map((key, index) => {
              const direction = key === "name" ? (nameSort === "asc" ? "A–Z" : "Z–A")
                : st[key] === "asc" ? "↑" : "↓";
              return `${activeOrder.length > 1 ? `${index + 1}. ` : ""}${labels[key]} ${direction}`;
            });
            summary.textContent =
              activeSorts.join(" · ") || tUi("dashboard.sort.label", "Sort");
            summary.title = summary.textContent;
            const sortSummary = summary.closest("summary");
            if (sortSummary) {
              sortSummary.setAttribute(
                "aria-label",
                `${tUi("dashboard.sort.label", "Sort")}: ${summary.textContent}`,
              );
            }
          }
        }
        updateSortIconsUI();
        const dashboardSortMenu = document.getElementById("dashboardSortMenu");
        dashboardViewModeSelect?.addEventListener("toggle", () => {
          if (dashboardViewModeSelect.open) {
            if (dashboardSortMenu) dashboardSortMenu.open = false;
            if (dashboardPlatformMenu) dashboardPlatformMenu.open = false;
          }
        });
        dashboardSortMenu?.addEventListener("toggle", () => {
          if (dashboardSortMenu.open) {
            if (dashboardViewModeSelect) dashboardViewModeSelect.open = false;
            if (dashboardPlatformMenu) dashboardPlatformMenu.open = false;
          }
        });
        dashboardPlatformMenu?.addEventListener("toggle", () => {
          dashboardPlatformMenu
            .querySelector("summary")
            ?.setAttribute(
              "aria-expanded",
              dashboardPlatformMenu.open ? "true" : "false",
            );
          if (dashboardPlatformMenu.open) {
            if (dashboardViewModeSelect) dashboardViewModeSelect.open = false;
            if (dashboardSortMenu) dashboardSortMenu.open = false;
          }
        });
        document.addEventListener("pointerdown", (event) => {
          if (dashboardViewModeSelect?.open && !dashboardViewModeSelect.contains(event.target)) dashboardViewModeSelect.open = false;
          if (
            dashboardSortMenu?.open &&
            !dashboardSortMenu.contains(event.target)
          ) {
            dashboardSortMenu.open = false;
          }
          if (
            dashboardPlatformMenu?.open &&
            !dashboardPlatformMenu.contains(event.target)
          ) {
            dashboardPlatformMenu.open = false;
          }
        });
        document.addEventListener(
          "keydown",
          (event) => {
            if (event.key === "Escape" && dashboardViewModeSelect?.open && window.__dashboardOpen && !dashboard?.inert) {
              event.preventDefault(); event.stopImmediatePropagation();
              dashboardViewModeSelect.open = false;
              dashboardViewModeSelect.querySelector("summary")?.focus({ preventScroll: true });
              return;
            }
            if (event.key === "Escape" && dashboardPlatformMenu?.open && window.__dashboardOpen && !dashboard?.inert) {
              event.preventDefault(); event.stopImmediatePropagation();
              dashboardPlatformMenu.open = false;
              dashboardPlatformMenu.querySelector("summary")?.focus({ preventScroll: true });
              return;
            }
            if (
              event.key !== "Escape" ||
              !dashboardSortMenu?.open ||
              !window.__dashboardOpen ||
              dashboard?.inert
            )
              return;
            event.preventDefault();
            event.stopImmediatePropagation();
            dashboardSortMenu.open = false;
            dashboardSortMenu
              .querySelector("summary")
              ?.focus({ preventScroll: true });
          },
          true,
        );

        function shouldHideZeroCompletionGamesInDashboard() {
          const prefs =
            typeof getCachedPreferences === "function"
              ? getCachedPreferences()
              : {};
          if (
            prefs &&
            Object.prototype.hasOwnProperty.call(
              prefs,
              "hideZeroCompletionGames",
            )
          ) {
            return prefs.hideZeroCompletionGames === true;
          }
          const checkbox = document.getElementById(
            "settings-hideZeroCompletionGamesCheckbox",
          );
          return checkbox ? checkbox.checked === true : false;
        }

        function applyDashboardSortAndFilter(options = {}) {
          const grid = document.getElementById("dashboardGrid");
          if (!grid) return;
          updateDashboardClearFiltersUi();
          if (
            dashboardPanel?.classList.contains(
              "dashboard-collections-only-home",
            )
          ) {
            updateDashboardSelectionUI();
            return;
          }
          const scrollAnchor =
            options?.preserveScroll === true
              ? captureDashboardScrollAnchor()
              : null;
          const dashboardBody = document.getElementById("dashboardBody");
          const searchInput = document.getElementById("dashboardSearchInput");
          const activeElement = document.activeElement;
          const preserveControlFocus =
            !!activeElement &&
            (activeElement === searchInput ||
              activeElement.closest?.("#dashboardHeader, .dashboard-home-sections, #dashboardGameDetails"));
          const query = getDashboardSearchQuery();
          const hideBlacklisted = !blacklistState.showBlacklisted;
          const platformFilter = getDashboardPlatformFilter();
          const collectionFilter = getDashboardCollectionFilter();
          const isCardVisibleInViewport = (card) => {
            if (!card) return false;
            if (
              card.offsetParent === null ||
              getComputedStyle(card).display === "none"
            ) {
              return false;
            }
            if (!dashboardBody) return true;
            const bodyRect = dashboardBody.getBoundingClientRect();
            const rect = card.getBoundingClientRect();
            return (
              rect.bottom > bodyRect.top + 1 && rect.top < bodyRect.bottom - 1
            );
          };

          const st = getMultiSortState();
          const globalSortActive = isGlobalSortHidingShelves(st) && !isDashboardCollectionGallerySort();
          if (dashboardPanel) {
            const changedGlobalSort = dashboardPanel.classList.contains("dashboard-global-sort-active") !== globalSortActive;
            dashboardPanel.classList.toggle("dashboard-global-sort-active", globalSortActive);
            if (changedGlobalSort) {
              window.dispatchEvent(new CustomEvent("dashboard:sort-changed", { detail: { globalSortActive } }));
            }
          }
          if (dashboardBody) {
            dashboardBody.classList.toggle(
              "dashboard-section-views",
              !globalSortActive && !getDashboardViewSelection().includes("configs"),
            );
          }
          let keepName = null;
          if (!preserveControlFocus) {
            const focusedEl = grid.querySelector(".dash-card:focus");
            const activeEl = grid.querySelector(".dash-card.active");
            const keepEl = isCardVisibleInViewport(focusedEl)
              ? focusedEl
              : isCardVisibleInViewport(activeEl)
                ? activeEl
                : null;
            keepName = keepEl?.dataset?.name || null;
          }
          const cardStates = Array.from(
            grid.querySelectorAll(".dash-card"),
          ).map((card) => ({
            card,
          }));

          const pri = getDashboardSortPriority();
          const mult = (k) => (st[k] === "asc" ? 1 : st[k] === "desc" ? -1 : 0);
          const ignoreLeadingArticles = shouldIgnoreLeadingArticlesInGameSort();
          const sortTitleMode = ignoreLeadingArticles ? "1" : "0";
          const getRawTitle = (card) =>
            card.getAttribute("data-display") ||
            card.getAttribute("data-name") ||
            "";
          const getSortTitle = (card) => {
            if (card.dataset._sortTitleMode === sortTitleMode && card.dataset._sortTitle !== undefined) {
              return card.dataset._sortTitle;
            }
            const normalized = normalizeGameTitleForSort(getRawTitle(card), {
              ignoreLeadingArticles,
            });
            card.dataset._sortTitle = normalized;
            card.dataset._sortTitleMode = sortTitleMode;
            return normalized;
          };

          const shouldShowDashboardCard = (card) => {
            return matchesDashboardCardCurrentFilters(card, {
              query,
              hideBlacklisted,
              platformFilter,
              collectionFilter,
            });
          };

          const cmp = (a, b) => {
            const cardA = a.card;
            const cardB = b.card;
            for (const k of pri) {
              const m = mult(k);
              if (!m) continue;

              if (k === "lastPlayed") {
                const da = dashboardLastPlayed.get(sanitizeOptionalConfigName(cardA.dataset.name)) || 0;
                const db = dashboardLastPlayed.get(sanitizeOptionalConfigName(cardB.dataset.name)) || 0;
                // Unknown history stays last in both directions.
                if (!!da !== !!db) return da ? -1 : 1;
                if (da !== db) return (da - db) * m;
              } else if (k === "added") {
                const da = Number(cardA.dataset.added || 0), db = Number(cardB.dataset.added || 0);
                if (!!da !== !!db) return da ? -1 : 1;
                if (da !== db) return (da - db) * m;
              } else if (k === "updated") {
                const da = Number(cardA.dataset.updated || 0),
                  db = Number(cardB.dataset.updated || 0);
                if (da !== db) return (da - db) * m;
              } else if (k === "progress") {
                const pa = Number(cardA.dataset.pct || 0),
                  pb = Number(cardB.dataset.pct || 0);
                if (pa !== pb) return (pa - pb) * m;
              } else if (k === "name") {
                const na = getSortTitle(cardA);
                const nb = getSortTitle(cardB);
                const res = na.localeCompare(nb, undefined, {
                  sensitivity: "base",
                });
                if (res !== 0) return res * m;
              }
            }
            const sa = getSortTitle(cardA);
            const sb = getSortTitle(cardB);
            const sortRes = sa.localeCompare(sb, undefined, {
              sensitivity: "base",
            });
            if (sortRes !== 0) return sortRes;
            const na = getRawTitle(cardA);
            const nb = getRawTitle(cardB);
            return na.localeCompare(nb, undefined, { sensitivity: "base" });
          };

          const beforeOrder = cardStates.map(({ card }) => card);
          cardStates.sort(cmp);
          let orderChanged = beforeOrder.length !== cardStates.length;
          let visibleCount = 0;
          for (let i = 0; i < cardStates.length; i++) {
            const { card } = cardStates[i];
            if (!orderChanged && beforeOrder[i] !== card) {
              orderChanged = true;
            }
            const visible = shouldShowDashboardCard(card);
            const nextDisplay = visible ? "" : "none";
            if (card.style.display !== nextDisplay) {
              card.style.display = nextDisplay;
            }
            if (visible) {
              visibleCount += 1;
            } else {
              dashboardSelection.delete(String(card.dataset.name || "").trim());
            }
          }
          if (orderChanged) {
            const move = Object.hasOwn(Element.prototype, "moveBefore")
              ? (node) => grid.moveBefore(node, null)
              : (node) => grid.append(node);
            for (const { card } of cardStates) {
              move(card);
            }
          }
          if (dashboardVisibleCount) {
            dashboardVisibleCount.dataset.count = String(visibleCount);
            dashboardVisibleCount.textContent = tUiFmt(
              "dashboard.collections.gameCount",
              { count: visibleCount },
              `${visibleCount} games`,
            );
          }
          let restoredFocus = false;
          if (!preserveControlFocus && keepName) {
            const keepCard = grid.querySelector(
              `.dash-card[data-name="${CSS.escape(keepName)}"]`,
            );
            if (keepCard) {
              const keepVisible = isCardVisibleInViewport(keepCard);
              if (keepVisible) {
                setActiveCard(keepName);
                if (document.activeElement !== keepCard) {
                  keepCard.focus({ preventScroll: true });
                }
                try {
                  __dashNav.index = Math.max(
                    0,
                    getDashCards(false).indexOf(keepCard),
                  );
                } catch {}
                restoredFocus = true;
              }
            }
          }

          if (!preserveControlFocus && !restoredFocus) {
            window.focusFirstVisibleDashCard?.();
          }
          refreshDashboardHeaderCountsFromGrid();
          updateDashboardSelectionUI();
          restoreDashboardScrollAnchor(scrollAnchor);
        }

        window.applyDashboardSortAndFilter = applyDashboardSortAndFilter;

        (function () {
          document.getElementById("sort-last-added")?.addEventListener("click", () => setSort("added"));
          document
            .getElementById("sort-last-played")
            ?.addEventListener("click", () => setSort("lastPlayed"));
          document
            .getElementById("sort-name")
            ?.addEventListener("click", () => setSort("name"));
          document
            .getElementById("sort-progress")
            ?.addEventListener("click", () => setSort("progress"));
          document
            .getElementById("sort-time")
            ?.addEventListener("click", () => setSort("updated"));

          window.addEventListener("DOMContentLoaded", updateSortIconsUI);
        })();

        document.addEventListener("keydown", (e) => {
          if (window.__unifiedNavActive) return;
          if (e.key !== "Escape") return;
          if (window.__dashboardContextMenuOpen) {
            closeDashboardContextMenu();
            return;
          }
          const settingsOpen = !document
            .getElementById("settingsMenu")
            ?.classList.contains("hidden");
          if (settingsOpen) return;
          const onboardingOpen = !document
            .getElementById("bootOnboardingModal")
            ?.classList.contains("hidden");
          if (onboardingOpen) return;
          closeDashboard();
        });

        window.api?.on?.("auto-select-config", (safeName) =>
          setActiveCard(safeName),
        );
        window.api?.on?.("refresh-achievements-table", () => {});
        const bootLoadingEl = document.getElementById("bootLoading");
        let bootImageDrainTimer = null;
        let bootLoadingExitTimer = null;
        const BOOT_LOADING_EXIT_MS = 280;
        const scheduleBootImageDrain = () => {
          if (bootImageDrainTimer) return;
          bootImageDrainTimer = setTimeout(() => {
            bootImageDrainTimer = null;
            const runDrain = () => {
              try {
                window.__drainDashboardImageQueue?.();
              } catch {}
            };
            if (typeof window.requestIdleCallback === "function") {
              window.requestIdleCallback(runDrain, { timeout: 1200 });
            } else {
              setTimeout(runDrain, 0);
            }
          }, 450);
        };
        const setBootLoading = (visible) => {
          if (!bootLoadingEl) return;
          if (visible) {
            if (bootLoadingExitTimer) {
              clearTimeout(bootLoadingExitTimer);
              bootLoadingExitTimer = null;
            }
            document.body.classList.add("booting");
            bootLoadingEl.classList.remove("hidden");
            bootLoadingEl.classList.remove("boot-loading-exit");
            bootLoadingEl.setAttribute("aria-hidden", "false");
            if (bootImageDrainTimer) {
              clearTimeout(bootImageDrainTimer);
              bootImageDrainTimer = null;
            }
            return;
          }
          document.body.classList.remove("booting");
          bootLoadingEl.classList.remove("hidden");
          bootLoadingEl.classList.add("boot-loading-exit");
          bootLoadingEl.setAttribute("aria-hidden", "true");
          scheduleBootImageDrain();
          if (bootLoadingExitTimer) {
            clearTimeout(bootLoadingExitTimer);
          }
          bootLoadingExitTimer = setTimeout(() => {
            bootLoadingExitTimer = null;
            bootLoadingEl.classList.add("hidden");
            bootLoadingEl.classList.remove("boot-loading-exit");
          }, BOOT_LOADING_EXIT_MS);
        };
        setBootLoading(true);
        const bootTitleEl = document.querySelector(
          "#bootLoading .boot-loading-title",
        );
        const bootSubEl = document.querySelector(
          "#bootLoading .boot-loading-sub",
        );
        let bootLoadingMode = "boot";
        const refreshBootLoadingText = () => {
          if (bootLoadingMode === "import") {
            if (bootTitleEl) {
              bootTitleEl.textContent = tUi(
                "settings.backup.importingTitle",
                "Importing…",
              );
            }
            if (bootSubEl) {
              bootSubEl.textContent = tUi(
                "settings.backup.restoring",
                "Preparing restore and restarting…",
              );
            }
            return;
          }
          if (bootTitleEl) {
            bootTitleEl.textContent = tUi("boot.loading.title", "Booting…");
          }
          if (bootSubEl) {
            bootSubEl.textContent = tUi(
              "boot.loading.sub",
              "Preparing achievements cache",
            );
          }
        };
        window.refreshBootLoadingText = refreshBootLoadingText;
        window.__setProfileImportLoading = (visible) => {
          if (visible === true) {
            bootLoadingMode = "import";
            document.body.classList.add("profile-importing");
            refreshBootLoadingText();
            setBootLoading(true);
            return;
          }
          bootLoadingMode = "boot";
          document.body.classList.remove("profile-importing");
          refreshBootLoadingText();
          setBootLoading(false);
        };
        refreshBootLoadingText();
        let bootNoticeShown = false;
        window.__bootUiReady = false;
        window.__bootDone = false;
        window.__bootManualSeedComplete = false;
        window.__uiDataReady = false;
        window.__uiConfigsReady = false;
        window.__uiPresetsReady = false;
        if (window.__dashboardReady !== true) {
          window.__dashboardReady = false;
        }
        if (window.__dashboardShowOnStart === undefined) {
          window.__dashboardShowOnStart = null;
        }
        const bootOnboardingModal = document.getElementById(
          "bootOnboardingModal",
        );
        const bootOnboardingTitle = document.getElementById(
          "bootOnboardingTitle",
        );
        const bootOnboardingMessage = document.getElementById(
          "bootOnboardingMessage",
        );
        const bootOnboardingList =
          document.getElementById("bootOnboardingList");
        const foldersRescanSelectionActions = document.getElementById(
          "foldersRescanSelectionActions",
        );
        const foldersRescanSelectAllBtn = document.getElementById(
          "foldersRescanSelectAllBtn",
        );
        const foldersRescanDeselectAllBtn = document.getElementById(
          "foldersRescanDeselectAllBtn",
        );
        const bootOnboardingHint =
          document.getElementById("bootOnboardingHint");
        const bootOnboardingActions = document.getElementById(
          "bootOnboardingActions",
        );
        const bootOnboardingBackBtn = document.getElementById(
          "bootOnboardingBackBtn",
        );
        const bootOnboardingStartBtn = document.getElementById(
          "bootOnboardingStartBtn",
        );
        const bootOnboardingSkipBtn = document.getElementById(
          "bootOnboardingSkipBtn",
        );
        const bootOnboardingDone =
          document.getElementById("bootOnboardingDone");
        const bootOnboardingDoneMessage = document.getElementById(
          "bootOnboardingDoneMessage",
        );
        const bootOnboardingDoneOkBtn = document.getElementById(
          "bootOnboardingDoneOkBtn",
        );
        let bootOnboardingPromptActive = false;
        let bootOnboardingPromptDone = false;
        let bootOnboardingBusy = false;
        let bootOnboardingCandidates = [];
        let bootOnboardingLastFocus = null;
        let bootOnboardingPausedForProfileRestore = false;
        let folderSelectionModalMode = "boot";
        const BOOT_ONBOARDING_SEARCH_STAGE_MIN_MS = 900;
        const BOOT_ONBOARDING_POST_RESULT_DELAY_MS = 280;
        const BOOT_ONBOARDING_EMPTY_STAGE_DELAY_MS = 750;
        const waitOnboardingDelay = (ms) =>
          ms > 0
            ? new Promise((resolve) => setTimeout(resolve, ms))
            : Promise.resolve();

        const setBootOnboardingModalVisible = (visible) => {
          if (!bootOnboardingModal) return;
          if (visible) {
            const profileRestoreModal = document.getElementById(
              "profileRestoreOnboardingModal",
            );
            const profileRestoreVisible = Boolean(
              profileRestoreModal &&
              !profileRestoreModal.classList.contains("hidden"),
            );
            bootOnboardingLastFocus = document.activeElement;
            bootOnboardingModal.inert = profileRestoreVisible;
            bootOnboardingModal.classList.remove("hidden");
            bootOnboardingModal.setAttribute(
              "aria-hidden",
              profileRestoreVisible ? "true" : "false",
            );
            document.body.classList.add("modal-open");
            return;
          }
          bootOnboardingModal.classList.add("hidden");
          bootOnboardingModal.setAttribute("aria-hidden", "true");
          bootOnboardingModal.inert = true;
          document.body.classList.remove("modal-open");
          if (
            bootOnboardingLastFocus &&
            typeof bootOnboardingLastFocus.focus === "function"
          ) {
            try {
              bootOnboardingLastFocus.focus({ preventScroll: true });
            } catch {}
          }
          bootOnboardingLastFocus = null;
        };

        const setBootOnboardingBusy = (busy) => {
          bootOnboardingBusy = busy === true;
          if (bootOnboardingStartBtn) bootOnboardingStartBtn.disabled = busy;
          if (bootOnboardingSkipBtn) bootOnboardingSkipBtn.disabled = busy;
          if (bootOnboardingBackBtn) {
            bootOnboardingBackBtn.disabled = busy;
          }
          if (foldersRescanSelectAllBtn) {
            foldersRescanSelectAllBtn.disabled =
              busy || bootOnboardingCandidates.length === 0;
          }
          if (foldersRescanDeselectAllBtn) {
            foldersRescanDeselectAllBtn.disabled =
              busy || bootOnboardingCandidates.length === 0;
          }
        };

        const renderBootOnboardingSearchingState = () => {
          if (!bootOnboardingList) return;
          bootOnboardingList.innerHTML = "";
          const searching = document.createElement("div");
          searching.className = "boot-onboarding-hint";
          searching.textContent = tUi(
            "boot.onboarding.searching",
            "Searching folders…",
          );
          bootOnboardingList.appendChild(searching);
        };

        const onboardingSignalLabel = (id) => {
          const key = String(id || "").trim();
          if (!key) return "";
          const map = {
            "achievements-json": "achievements.json",
            "achievements-ini": "achievements.ini",
            "stats-bin": "stats.bin",
            "user-stats-ini": "user_stats.ini",
            "xenia-gpd": ".gpd",
            "rpcs3-trophy": "tropusr.dat/tropconf.sfm",
            "ps4-trophy": "trop.xml",
            "steam-official-bin": "UserGameStatsSchema_*.bin",
            "tenoke-ini": "tenoke.ini",
            "gog-info": "*.info",
          };
          return map[key] || key;
        };

        const renderBootOnboardingCandidates = (candidates) => {
          if (!bootOnboardingList) return;
          bootOnboardingList.innerHTML = "";
          const list = Array.isArray(candidates) ? candidates : [];
          if (!list.length) {
            const empty = document.createElement("div");
            empty.className = "boot-onboarding-hint";
            empty.textContent =
              folderSelectionModalMode === "rescan"
                ? tUi("folders.empty", "No watched folders yet.")
                : tUi(
                    "boot.onboarding.empty",
                    "No folders with known achievement files were discovered.",
                  );
            bootOnboardingList.appendChild(empty);
            return;
          }
          for (const candidate of list) {
            const pathValue = String(candidate?.path || "").trim();
            if (!pathValue) continue;
            const row = document.createElement("label");
            row.className = "boot-onboarding-row";
            row.setAttribute("role", "listitem");

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = pathValue;
            checkbox.checked = candidate?.blocked !== true;

            const main = document.createElement("span");
            main.className = "boot-onboarding-row-main";

            const pathEl = document.createElement("span");
            pathEl.className = "boot-onboarding-path";
            pathEl.textContent = pathValue;

            const meta = document.createElement("span");
            meta.className = "boot-onboarding-meta";
            const signals = Array.isArray(candidate?.signals)
              ? candidate.signals.map(onboardingSignalLabel).filter(Boolean)
              : [];
            const tags = [];
            if (candidate?.recommended) {
              tags.push(
                `<span class="recommended">${tUi(
                  "boot.onboarding.recommended",
                  "Recommended",
                )}</span>`,
              );
            }
            if (candidate?.blocked) {
              tags.push(
                `<span class="muted">${tUi(
                  "boot.onboarding.muted",
                  "Muted currently",
                )}</span>`,
              );
            }
            if (signals.length) tags.push(signals.join(", "));
            meta.innerHTML = tags.join(" • ");

            main.append(pathEl, meta);
            row.append(checkbox, main);
            bootOnboardingList.appendChild(row);
          }
        };

        const getBootOnboardingSelectedPaths = () => {
          if (!bootOnboardingList) return [];
          const checked = Array.from(
            bootOnboardingList.querySelectorAll(
              'input[type="checkbox"]:checked',
            ),
          );
          return checked
            .map((input) => String(input?.value || "").trim())
            .filter(Boolean);
        };

        const updateFoldersRescanSelectionState = () => {
          if (folderSelectionModalMode !== "rescan") return;
          const hasCandidates = bootOnboardingCandidates.length > 0;
          const selectedCount = getBootOnboardingSelectedPaths().length;
          if (bootOnboardingStartBtn) {
            bootOnboardingStartBtn.disabled =
              bootOnboardingBusy || selectedCount === 0;
          }
          if (foldersRescanSelectAllBtn) {
            foldersRescanSelectAllBtn.disabled =
              bootOnboardingBusy || !hasCandidates;
          }
          if (foldersRescanDeselectAllBtn) {
            foldersRescanDeselectAllBtn.disabled =
              bootOnboardingBusy || !hasCandidates;
          }
        };

        const setFoldersRescanSelection = (checked) => {
          if (!bootOnboardingList || folderSelectionModalMode !== "rescan") {
            return;
          }
          bootOnboardingList
            .querySelectorAll('input[type="checkbox"]')
            .forEach((input) => {
              if (!input.disabled) input.checked = checked === true;
            });
          updateFoldersRescanSelectionState();
        };

        const closeFoldersRescanModal = () => {
          if (folderSelectionModalMode !== "rescan" || bootOnboardingBusy)
            return;
          setBootOnboardingModalVisible(false);
          folderSelectionModalMode = "boot";
          window.__foldersRescanModalActive = false;
          bootOnboardingCandidates = [];
          foldersRescanSelectionActions?.classList.add("hidden");
        };

        const runFoldersRescanSelection = async () => {
          if (folderSelectionModalMode !== "rescan" || bootOnboardingBusy) {
            return;
          }
          const selectedPaths = getBootOnboardingSelectedPaths();
          if (!selectedPaths.length) {
            if (bootOnboardingHint) {
              bootOnboardingHint.textContent = tUi(
                "folders.rescan.message",
                "Select the active folders that should be rescanned. Ignored folders and their contents will remain excluded.",
              );
            }
            return;
          }

          setBootOnboardingBusy(true);
          if (bootOnboardingHint) {
            bootOnboardingHint.textContent = tUi(
              "boot.onboarding.searching",
              "Searching folders…",
            );
          }
          let result = null;
          try {
            result = window.folders?.rescan
              ? await window.folders.rescan(selectedPaths)
              : await window.api?.invoke?.("folders:rescan", { selectedPaths });
          } catch (err) {
            result = { ok: false, error: err?.message || String(err) };
          }

          if (!result?.ok) {
            if (bootOnboardingHint) {
              bootOnboardingHint.textContent =
                result?.error ||
                tUi("alert.watcherRestartFailed", "Failed to restart watchers");
            }
            setBootOnboardingBusy(false);
            return;
          }

          const scanned = Math.max(
            0,
            Number(result?.scanned ?? selectedPaths.length) || 0,
          );
          showNotification(
            `${tUi("foldersRescanBtn", "Rescan")}: ${scanned}`,
            "#4CAF50",
          );
          try {
            window.refreshFoldersList?.();
          } catch {}
          setBootOnboardingBusy(false);
          closeFoldersRescanModal();
        };

        window.openFoldersRescanModal = async () => {
          if (
            bootOnboardingBusy ||
            (bootOnboardingModal &&
              !bootOnboardingModal.classList.contains("hidden"))
          ) {
            return;
          }

          folderSelectionModalMode = "rescan";
          window.__foldersRescanModalActive = true;
          bootOnboardingCandidates = [];
          if (bootOnboardingTitle) {
            bootOnboardingTitle.textContent = tUi("foldersRescanBtn", "Rescan");
          }
          if (bootOnboardingMessage) {
            bootOnboardingMessage.textContent = tUi(
              "folders.rescan.message",
              "Select the active folders that should be rescanned. Ignored folders and their contents will remain excluded.",
            );
          }
          if (bootOnboardingActions) {
            bootOnboardingActions.classList.remove("hidden");
          }
          bootOnboardingBackBtn?.classList.add("hidden");
          if (foldersRescanSelectionActions) {
            foldersRescanSelectionActions.classList.remove("hidden");
          }
          if (foldersRescanSelectAllBtn) {
            foldersRescanSelectAllBtn.textContent = tUi(
              "settings-schemaLanguagesSelectAllBtn",
              "Select All",
            );
          }
          if (foldersRescanDeselectAllBtn) {
            foldersRescanDeselectAllBtn.textContent = tUi(
              "settings-schemaLanguagesDeselectAllBtn",
              "Deselect All",
            );
          }
          if (bootOnboardingDone) bootOnboardingDone.classList.add("hidden");
          if (bootOnboardingStartBtn) {
            bootOnboardingStartBtn.textContent = tUi(
              "foldersRescanBtn",
              "Rescan",
            );
          }
          if (bootOnboardingSkipBtn) {
            bootOnboardingSkipBtn.textContent = tUi(
              "appConfirmCancelBtn",
              "Cancel",
            );
          }
          if (bootOnboardingHint) bootOnboardingHint.textContent = "";
          if (bootOnboardingList) {
            bootOnboardingList.setAttribute(
              "aria-label",
              tUi("aria.bootOnboardingList", "Auto-config folder selection"),
            );
          }

          setBootOnboardingModalVisible(true);
          setBootOnboardingBusy(true);
          renderBootOnboardingSearchingState();

          let response = null;
          try {
            response = window.folders?.list
              ? await window.folders.list()
              : await window.api?.invoke?.("folders:list");
          } catch (err) {
            response = { ok: false, folders: [], error: err?.message };
          }
          if (folderSelectionModalMode !== "rescan") return;

          bootOnboardingCandidates = (
            Array.isArray(response?.folders) ? response.folders : []
          )
            .filter(
              (entry) =>
                entry?.path &&
                entry?.exists !== false &&
                entry?.blocked !== true,
            )
            .map((entry) => ({
              path: entry.path,
              blocked: false,
              recommended: false,
              signals: [],
            }));
          renderBootOnboardingCandidates(bootOnboardingCandidates);

          if (bootOnboardingHint) {
            if (!response?.ok) {
              bootOnboardingHint.textContent =
                response?.error ||
                tUi("alert.watcherRestartFailed", "Failed to restart watchers");
            } else if (!bootOnboardingCandidates.length) {
              bootOnboardingHint.textContent = tUi(
                "folders.empty",
                "No watched folders yet.",
              );
            } else {
              bootOnboardingHint.textContent = tUiFmt(
                "boot.onboarding.foundCount",
                { count: String(bootOnboardingCandidates.length) },
                `${bootOnboardingCandidates.length} active folder(s) available.`,
              );
            }
          }
          setBootOnboardingBusy(false);
          if (bootOnboardingStartBtn) {
            bootOnboardingStartBtn.disabled =
              bootOnboardingCandidates.length === 0;
          }
          updateFoldersRescanSelectionState();
          setTimeout(
            () =>
              (bootOnboardingCandidates.length
                ? bootOnboardingStartBtn
                : bootOnboardingSkipBtn
              )?.focus(),
            0,
          );
        };

        const showBootOnboardingCompletion = (messageText) => {
          if (bootOnboardingActions)
            bootOnboardingActions.classList.add("hidden");
          if (bootOnboardingDone) bootOnboardingDone.classList.remove("hidden");
          if (bootOnboardingDoneMessage) {
            bootOnboardingDoneMessage.textContent = messageText || "";
          }
          if (bootOnboardingHint) bootOnboardingHint.textContent = "";
          if (bootOnboardingDoneOkBtn) {
            setTimeout(() => bootOnboardingDoneOkBtn.focus(), 0);
          }
        };

        const finalizeBootOnboardingSkipAll = async (options = {}) => {
          const { showCompletion = true, closeModalOnSuccess = false } =
            options || {};
          setBootOnboardingBusy(true);
          let result = null;
          try {
            result = await window.api.skipBootOnboarding();
          } catch (err) {
            result = { ok: false, error: err?.message || String(err) };
          }
          if (!result?.ok) {
            if (bootOnboardingHint) {
              bootOnboardingHint.textContent =
                result?.error ||
                tUi("boot.onboarding.skipFailed", "Failed to skip onboarding.");
            }
            setBootOnboardingBusy(false);
            return result;
          }
          bootOnboardingPromptDone = true;
          if (showCompletion) {
            showBootOnboardingCompletion(
              tUi(
                "boot.onboarding.skippedDone",
                "Auto-config was skipped. Discovered folders were muted.",
              ),
            );
          } else if (closeModalOnSuccess) {
            setBootOnboardingModalVisible(false);
          }
          try {
            window.refreshFoldersList?.();
          } catch {}
          setBootOnboardingBusy(false);
          return result;
        };

        const runBootOnboardingFlow = async () => {
          if (bootOnboardingPromptActive || bootOnboardingPromptDone) return;
          if (!window.api?.getBootOnboardingState) {
            bootOnboardingPromptDone = true;
            return;
          }
          bootOnboardingPromptActive = true;
          let state = null;
          try {
            state = await window.api.getBootOnboardingState();
          } catch {}
          if (!state?.required) {
            bootOnboardingPromptDone = true;
            bootOnboardingPromptActive = false;
            return;
          }
          if (typeof window.NoviumOnboarding?.maybeRunFirstSetup === "function") {
            const handled = await window.NoviumOnboarding.maybeRunFirstSetup(state);
            bootOnboardingPromptDone = true;
            bootOnboardingPromptActive = false;
            if (handled) return;
          }
          await promptProfileRestoreOnboarding();
          if (bootOnboardingPromptDone) {
            bootOnboardingPromptActive = false;
            return;
          }
          if (
            !bootOnboardingModal ||
            !bootOnboardingList ||
            !bootOnboardingStartBtn ||
            !bootOnboardingSkipBtn
          ) {
            try {
              await window.api.skipBootOnboarding?.();
            } catch {}
            bootOnboardingPromptDone = true;
            bootOnboardingPromptActive = false;
            return;
          }
          folderSelectionModalMode = "boot";
          window.__foldersRescanModalActive = false;
          if (bootOnboardingList) {
            bootOnboardingList.setAttribute(
              "aria-label",
              tUi("aria.bootOnboardingList", "Auto-config folder selection"),
            );
          }
          if (bootOnboardingTitle) {
            bootOnboardingTitle.textContent = tUi(
              "boot.onboarding.title",
              "Choose folders for Auto-Config",
            );
          }
          if (bootOnboardingMessage) {
            bootOnboardingMessage.textContent = tUi(
              "boot.onboarding.message",
              "Was found folders with achievement data. Select which folders should be scanned automatically.",
            );
          }
          if (bootOnboardingActions) {
            bootOnboardingActions.classList.remove("hidden");
          }
          bootOnboardingBackBtn?.classList.remove("hidden");
          if (bootOnboardingDone) bootOnboardingDone.classList.add("hidden");
          if (bootOnboardingStartBtn) {
            bootOnboardingStartBtn.textContent = tUi(
              "boot.onboarding.start",
              "Start Auto-Config",
            );
          }
          if (bootOnboardingSkipBtn) {
            bootOnboardingSkipBtn.textContent = tUi(
              "boot.onboarding.skip",
              "Skip and mute all",
            );
          }
          if (bootOnboardingDoneOkBtn) {
            bootOnboardingDoneOkBtn.textContent = tUi(
              "boot.onboarding.ok",
              "OK",
            );
          }
          if (bootOnboardingHint) {
            bootOnboardingHint.textContent = "";
          }
          setBootOnboardingModalVisible(true);
          setBootOnboardingBusy(true);
          renderBootOnboardingSearchingState();
          const discoveryStartedAt = Date.now();
          let discovery = null;
          try {
            discovery = await window.api.discoverBootOnboardingFolders?.();
          } catch (err) {
            discovery = { ok: false, candidates: [], error: err?.message };
          }
          const discoveryElapsedMs = Date.now() - discoveryStartedAt;
          if (discoveryElapsedMs < BOOT_ONBOARDING_SEARCH_STAGE_MIN_MS) {
            await waitOnboardingDelay(
              BOOT_ONBOARDING_SEARCH_STAGE_MIN_MS - discoveryElapsedMs,
            );
          }
          if (bootOnboardingPromptDone) {
            bootOnboardingPromptActive = false;
            return;
          }
          bootOnboardingCandidates = Array.isArray(discovery?.candidates)
            ? discovery.candidates
            : [];
          renderBootOnboardingCandidates(bootOnboardingCandidates);
          if (bootOnboardingHint) {
            if (!discovery?.ok) {
              bootOnboardingHint.textContent = tUi(
                "boot.onboarding.searchFailed",
                "Folder search failed. You can skip and continue.",
              );
            } else if (!bootOnboardingCandidates.length) {
              bootOnboardingHint.textContent = tUi(
                "boot.onboarding.noCandidates",
                "No candidate folders found. Use Skip and mute all to continue.",
              );
              await waitOnboardingDelay(BOOT_ONBOARDING_EMPTY_STAGE_DELAY_MS);
            } else {
              const count = bootOnboardingCandidates.length;
              bootOnboardingHint.textContent = tUiFmt(
                "boot.onboarding.foundCount",
                { count: String(count) },
                `Found ${count} folder(s).`,
              );
              await waitOnboardingDelay(BOOT_ONBOARDING_POST_RESULT_DELAY_MS);
            }
          }
          setBootOnboardingBusy(false);
          if (bootOnboardingStartBtn) {
            bootOnboardingStartBtn.disabled =
              bootOnboardingBusy || bootOnboardingCandidates.length === 0;
          }
          if (bootOnboardingSkipBtn) {
            bootOnboardingSkipBtn.disabled = bootOnboardingBusy;
          }
          setTimeout(() => {
            const firstCheckbox = bootOnboardingList?.querySelector?.(
              'input[type="checkbox"]',
            );
            if (firstCheckbox) {
              firstCheckbox.focus({ preventScroll: true });
            } else if (bootOnboardingCandidates.length === 0) {
              bootOnboardingSkipBtn?.focus();
            } else {
              bootOnboardingStartBtn?.focus();
            }
          }, 0);
        };

        const maybeStartBootOnboarding = () => {
          if (bootOnboardingPromptDone || bootOnboardingPromptActive) return;
          if (document.body.classList.contains("booting")) return;
          runBootOnboardingFlow().catch(() => {
            bootOnboardingPromptActive = false;
          });
        };

        const maybeHideBootLoading = () => {
          if (bootNoticeShown) return;
          if (!window.__uiDataReady) return;
          bootNoticeShown = true;
          setBootLoading(false);
          try {
            window.api?.bootOverlayHidden?.();
          } catch {}
          maybeStartBootOnboarding();
          try {
            window.requestAnimationFrame(() => {
              window.NoviumOnboarding?.initAfterDashboardReady?.();
            });
          } catch {}
          Promise.resolve(window.__maybeOpenStartupDashboard?.())
            .catch(() => {})
            .finally(() => {
              let revealed = false;
              let revealTimer = 0;
              const finishReveal = () => {
                if (revealed) return;
                revealed = true;
                if (revealTimer) clearTimeout(revealTimer);
                window.__mainBootRevealed = true;
                try {
                  void window.api?.bootRevealMainWindow?.();
                } catch {}
              };
              if (!document.hidden && typeof requestAnimationFrame === "function") {
                revealTimer = setTimeout(finishReveal, 48);
                requestAnimationFrame(() => requestAnimationFrame(finishReveal));
              } else {
                finishReveal();
              }
            });
        };
        window.__maybeHideBootLoading = maybeHideBootLoading;
        window.__markUiDataReady = () => {
          if (window.__uiDataReady) return;
          const dashPref = window.__dashboardShowOnStart;
          if (dashPref === null) return;
          if (!window.__uiConfigsReady || !window.__uiPresetsReady) return;
          if (window.__bootDone !== true) return;
          window.__prepareDashboardForStartup?.();
          window.__uiDataReady = true;
          try {
            window.api?.appNavigationReady?.();
          } catch {}
          maybeHideBootLoading();
        };
        window.api
          ?.getBootStatus?.()
          .then((status) => {
            if (status?.uiReady) {
              window.__bootUiReady = true;
            }
            if (status?.bootDone) {
              window.__bootDone = true;
            }
            if (status?.bootManualSeedComplete) {
              window.__bootManualSeedComplete = true;
              window.__onBootManualSeedComplete?.();
            }
            if (status?.profileRestore?.applied) {
              showNotification(
                tUi(
                  "settings.backup.restoreSuccess",
                  "Profile backup restored successfully.",
                ),
                "#4CAF50",
              );
            } else if (status?.profileRestore?.error) {
              showNotification(
                tUiFmt(
                  "settings.backup.restoreStartupFailed",
                  { error: String(status.profileRestore.error) },
                  `Profile restore failed: ${status.profileRestore.error}`,
                ),
                "#f44336",
              );
            }
            window.__prepareDashboardForStartup?.();
            window.__markUiDataReady?.();
            maybeHideBootLoading();
            maybeStartBootOnboarding();
            if (status?.bootDone) {
              refreshSteamOfficialAccountDropdownAfterBoot().catch(() => {});
            }
          })
          .catch(() => {});
        window.api?.on?.("boot:ui-ready", () => {
          window.__bootUiReady = true;
          maybeStartBootOnboarding();
        });
        let steamOfficialAccountRefreshRequested = false;

        async function refreshSteamOfficialAccountDropdownAfterBoot() {
          if (steamOfficialAccountRefreshRequested) return;
          steamOfficialAccountRefreshRequested = true;
          try {
            const prefs = await loadPreferencesFromDisk();
            await syncSteamOfficialAccountDropdown(prefs);
          } catch (err) {
            console.warn(
              "Failed to refresh Steam official account dropdown after boot:",
              err,
            );
          }
        }

        window.api?.on?.("boot:complete", () => {
          window.__bootDone = true;
          showNotification(
            tUi("notify.bootComplete", "Boot Complete!"),
            "#4CAF50",
          );
          window.__prepareDashboardForStartup?.();
          window.__markUiDataReady?.();
          maybeStartBootOnboarding();
          refreshSteamOfficialAccountDropdownAfterBoot().catch(() => {});
        });
        window.api?.on?.("boot:onboarding:show", () => {
          maybeStartBootOnboarding();
        });
        window.api?.on?.("boot:onboarding:done", () => {
          bootOnboardingPromptDone = true;
          bootOnboardingPromptActive = false;
        });
        window.api?.on?.("boot:onboarding:attention", (payload = {}) => {
          if (
            bootOnboardingPromptDone ||
            bootOnboardingPausedForProfileRestore
          ) {
            return;
          }
          maybeStartBootOnboarding();
          const waitedMs = Math.max(0, Number(payload?.waitedMs || 0) || 0);
          const waitedSec = Math.max(1, Math.round(waitedMs / 1000));
          const hintText = tUiFmt(
            "boot.onboarding.attention",
            { seconds: String(waitedSec) },
            `Startup is waiting for your folder selection (${waitedSec}s).`,
          );
          if (
            bootOnboardingModal &&
            !bootOnboardingModal.classList.contains("hidden") &&
            bootOnboardingHint &&
            !bootOnboardingBusy
          ) {
            bootOnboardingHint.textContent = hintText;
            return;
          }
          if (
            bootOnboardingModal &&
            bootOnboardingPromptActive &&
            bootOnboardingModal.classList.contains("hidden")
          ) {
            setBootOnboardingModalVisible(true);
            if (bootOnboardingHint && !bootOnboardingBusy) {
              bootOnboardingHint.textContent = hintText;
            }
          }
        });
        window.api?.on?.("boot:onboarding:error", (payload = {}) => {
          const message =
            payload?.message ||
            tUi("boot.onboarding.error", "Boot onboarding error.");
          if (
            bootOnboardingModal &&
            !bootOnboardingModal.classList.contains("hidden") &&
            bootOnboardingHint
          ) {
            bootOnboardingHint.textContent = message;
          }
          showNotification(message, "#ff9800");
        });
        if (bootOnboardingStartBtn) {
          bootOnboardingStartBtn.addEventListener("click", async () => {
            if (folderSelectionModalMode === "rescan") {
              await runFoldersRescanSelection();
              return;
            }
            if (bootOnboardingBusy) return;
            setBootOnboardingBusy(true);
            const selectedPaths = getBootOnboardingSelectedPaths();
            let result = null;
            try {
              result =
                await window.api.applyBootOnboardingSelection(selectedPaths);
            } catch (err) {
              result = { ok: false, error: err?.message || String(err) };
            }
            if (!result?.ok) {
              if (bootOnboardingHint) {
                bootOnboardingHint.textContent =
                  result?.error ||
                  tUi(
                    "boot.onboarding.applyFailed",
                    "Failed to apply folder selection.",
                  );
              }
              setBootOnboardingBusy(false);
              return;
            }
            const message =
              selectedPaths.length > 0
                ? tUiFmt(
                    "boot.onboarding.startedWithCount",
                    { count: String(selectedPaths.length) },
                    `Auto-Config started in background for ${selectedPaths.length} folder(s). Games will appear after config creation.`,
                  )
                : tUi(
                    "boot.onboarding.startedMuted",
                    "No folders selected. All discovered folders were muted for auto-config.",
                  );
            bootOnboardingPromptDone = true;
            showBootOnboardingCompletion(message);
            try {
              window.refreshFoldersList?.();
            } catch {}
            setBootOnboardingBusy(false);
          });
        }
        if (bootOnboardingBackBtn) {
          bootOnboardingBackBtn.addEventListener("click", () => {
            if (folderSelectionModalMode !== "boot" || bootOnboardingBusy) {
              return;
            }
            bootOnboardingPausedForProfileRestore = true;
            setBootOnboardingModalVisible(false);
            const reopened = reopenProfileRestoreOnboarding(() => {
              bootOnboardingPausedForProfileRestore = false;
              if (bootOnboardingPromptDone) return;
              setBootOnboardingModalVisible(true);
              setTimeout(() => bootOnboardingBackBtn.focus(), 0);
            });
            if (!reopened) {
              bootOnboardingPausedForProfileRestore = false;
              setBootOnboardingModalVisible(true);
            }
          });
        }
        if (bootOnboardingSkipBtn) {
          bootOnboardingSkipBtn.addEventListener("click", async () => {
            if (folderSelectionModalMode === "rescan") {
              closeFoldersRescanModal();
              return;
            }
            if (bootOnboardingBusy) return;
            await finalizeBootOnboardingSkipAll({
              showCompletion: true,
              closeModalOnSuccess: false,
            });
          });
        }
        if (bootOnboardingDoneOkBtn) {
          bootOnboardingDoneOkBtn.addEventListener("click", () => {
            setBootOnboardingModalVisible(false);
          });
        }
        if (bootOnboardingList) {
          bootOnboardingList.addEventListener("change", () => {
            updateFoldersRescanSelectionState();
          });
          bootOnboardingList.addEventListener("keydown", (event) => {
            if (
              !bootOnboardingModal ||
              bootOnboardingModal.classList.contains("hidden")
            ) {
              return;
            }
            const scrollable =
              bootOnboardingList.scrollHeight >
              bootOnboardingList.clientHeight + 2;
            if (!scrollable) return;
            if (event.key === "PageDown") {
              event.preventDefault();
              event.stopPropagation();
              bootOnboardingList.scrollTop += Math.max(
                120,
                Math.round(bootOnboardingList.clientHeight * 0.9),
              );
              return;
            }
            if (event.key === "PageUp") {
              event.preventDefault();
              event.stopPropagation();
              bootOnboardingList.scrollTop -= Math.max(
                120,
                Math.round(bootOnboardingList.clientHeight * 0.9),
              );
              return;
            }
            if (event.key === "Home") {
              event.preventDefault();
              event.stopPropagation();
              bootOnboardingList.scrollTop = 0;
              return;
            }
            if (event.key === "End") {
              event.preventDefault();
              event.stopPropagation();
              bootOnboardingList.scrollTop = bootOnboardingList.scrollHeight;
            }
          });
        }
        foldersRescanSelectAllBtn?.addEventListener("click", () => {
          setFoldersRescanSelection(true);
        });
        foldersRescanDeselectAllBtn?.addEventListener("click", () => {
          setFoldersRescanSelection(false);
        });
        document.addEventListener("keydown", (event) => {
          if (
            !bootOnboardingModal ||
            bootOnboardingModal.classList.contains("hidden")
          ) {
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (folderSelectionModalMode === "rescan") {
              closeFoldersRescanModal();
            }
          }
        });
        window.api?.on?.("boot:manual-seed-complete", () => {
          window.__bootManualSeedComplete = true;
          window.__onBootManualSeedComplete?.();
          dashboardSavedCache.clear();
          if (!window.__dashboardOpen) {
            window.__dashboardNeedsRebuild = true;
          } else if (
            window.__dashboardReady === true &&
            typeof refreshDashboardCardsFromSummary === "function"
          ) {
            scheduleIdle(() => {
              refreshDashboardCardsFromSummary(
                "boot-manual-seed-complete",
              ).catch(() => {});
            });
          }
        });
        window.api?.on?.("epic-official:background-ready", () => {
          dashboardSavedCache.clear();
          const selectedName =
            document.getElementById("configList")?.value || "";
          (async () => {
            if (
              selectedName &&
              typeof window.api?.getConfigByName === "function"
            ) {
              try {
                const selectedMeta =
                  await window.api.getConfigByName(selectedName);
                if (
                  String(selectedMeta?.platform || "").toLowerCase() ===
                    "epic-official" &&
                  typeof buildMainAchievementsTable === "function"
                ) {
                  await buildMainAchievementsTable(
                    selectedName,
                    getCurrentAchievementLanguage(),
                  );
                }
              } catch {}
            }
            if (!window.__dashboardOpen) {
              window.__dashboardNeedsRebuild = true;
              return;
            }
            if (
              window.__dashboardReady === true &&
              typeof refreshDashboardCardsFromSummary === "function"
            ) {
              scheduleIdle(() => {
                refreshDashboardCardsFromSummary(
                  "epic-official-background-ready",
                ).catch(() => {});
              });
              return;
            }
            window.__dashboardNeedsRebuild = true;
          })().catch(() => {});
        });
        window.api?.on?.("dashboard:poll-pause", (state) => {
          if (state) {
            pauseDashboardPoll();
          } else {
            __dashboardPollInterval = DASH_POLL_SLOW_MS;
            resumeDashboardPoll();
          }
        });
        window.api?.on?.("show-notification", (_data) => {
          window.__notificationBusy = true;
          setTimeout(() => {
            window.__notificationBusy = false;
            if (__dashboardPollSkipped && window.__dashboardOpen) {
              __dashboardPollSkipped = false;
              stopDashboardPoll();
              startDashboardPoll();
            }
          }, 1200);
        });
        window.api?.on?.("achievements:file-updated", (payload) => {
          const cfg = payload?.configName;
          if (cfg) {
            clearDashboardSavedCache(cfg);
            queueDashboardSummaryValidation(cfg);
            if (window.__dashboardOpen) scheduleDashboardValidationPoll(0);
          }
        });
        window.api?.on?.("configs:changed", () => {
          dashboardConfigCache.clear();
          dashboardCoverEnsureState.clear();
          dashboardSchemaCache.clear();
          dashboardSavedCache.clear();
          if (window.__dashboardOpen && gridEl) {
            const seenPairs = new Set();
            for (const card of gridEl.querySelectorAll(".dash-card")) {
              const img = card.querySelector(".dash-thumb");
              const curSrc = String(img?.src || img?.getAttribute("src") || "");
              const appid = String(card.dataset?.appid || "").trim();
              const plat = String(card.dataset?.platform || "").trim();
              const pairKey = `${plat}:${appid}`;
              if (
                appid &&
                (!curSrc || curSrc === fallbackIcon) &&
                !seenPairs.has(pairKey)
              ) {
                seenPairs.add(pairKey);
                void refreshDashboardImageByAppId(appid, plat || null);
              }
            }
          }
        });
        window.api?.on?.("dashboard:refresh", (payload = {}) => {
          const requestedMode = String(payload?.mode || "full")
            .trim()
            .toLowerCase();
          const mode = ["summary", "targeted", "full"].includes(requestedMode)
            ? requestedMode
            : "full";
          const reason = String(payload?.reason || "dashboard-refresh");
          const configNames = Array.from(
            new Set(
              (Array.isArray(payload?.configNames)
                ? payload.configNames
                : payload?.configName != null
                  ? [payload.configName]
                  : []
              )
                .map((name) => String(name || "").trim())
                .filter(Boolean),
            ),
          );
          scheduleIdle(() => {
            const runRefresh = async () => {
              if (mode === "full") {
                if (typeof refreshDashboardProgress === "function") {
                  await refreshDashboardProgress({ reason });
                  return;
                }
                dashboardSavedCache.clear();
                window.__dashboardNeedsRebuild = true;
                return;
              }

              if (mode === "summary") {
                const snapshot = await loadDashboardSummarySnapshot(true);
                if (snapshot?.ok === false) {
                  // Keep the previous behavior as a recovery path when the
                  // persisted summary is unavailable or cannot be parsed.
                  if (typeof refreshDashboardProgress === "function") {
                    await refreshDashboardProgress({
                      reason: `${reason}:summary-fallback`,
                    });
                  } else {
                    dashboardSavedCache.clear();
                    window.__dashboardNeedsRebuild = true;
                  }
                  return;
                }
                await refreshDashboardCardsFromSummary(reason, {
                  skipLoad: true,
                  snapshot,
                });
              }

              if (configNames.length) {
                await refreshDashboardCardsTargeted(configNames, reason);
              } else if (mode === "targeted") {
                // Invalid targeted payloads retain the safe legacy behavior.
                if (typeof refreshDashboardProgress === "function") {
                  await refreshDashboardProgress({
                    reason: `${reason}:target-missing`,
                  });
                }
              }
            };
            runRefresh().catch(() => {});
          });
        });
      })();
