
      const presetDropdown = document.getElementById("presetDropdown");
      const positionDropdown = document.getElementById("positionDropdown");
      const configList = document.getElementById("configList");
      // Load the searchable config picker on first pointer interaction.
      configList?.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || configList.disabled || window.ConfigListSearch) return;
        event.preventDefault();
        void window
          .loadUiModule("utils/config-list-search.js")
          .then(() => window.ConfigListSearch?.open())
          .catch((error) => console.warn("config-list-search:load-failed", error));
      });
      const deleteConfigBtn = document.getElementById("deleteConfigBtn");
      const editConfigBtn = document.getElementById("editConfigBtn");
      const backButton = document.getElementById("backButton");
      const blacklistConfigBtn = document.getElementById("blacklistConfigBtn");
      const muteProgressRow = document.getElementById("muteProgressRow");
      const muteProgressCheckbox = document.getElementById(
        "muteProgressCheckbox",
      );
      const showBlacklistedCheckbox = document.getElementById(
        "settings-showBlacklistedCheckbox",
      );
      const resetBlacklistBtn = document.getElementById(
        "settings-resetBlacklistBtn",
      );
      const addManualBlacklistBtn = document.getElementById(
        "settings-addBlacklistedAppIdsBtn",
      );

      const configMetaIndex = new Map();
      const blacklistState = {
        appids: new Set(),
        configKeys: new Set(),
        entries: [],
        showBlacklisted: false,
        hydrated: false,
      };
      let lastSelectedConfigMeta = null;
      let configChangeRequestSeq = 0;
      const CONFIG_UI_SELECTION_IN_FLIGHT_TTL_MS = 15000;
      const CONFIG_UI_SELECTION_DISPATCH_GRACE_MS = 1200;
      let configUiAppliedName = "";
      let configUiSelectionInFlight = {
        name: "",
        requestSeq: 0,
        startedAt: 0,
      };

      function sanitizeOptionalConfigName(raw) {
        const value = String(raw ?? "").trim();
        return value ? sanitizeConfigName(value) : "";
      }

      function markConfigUiSelectionStarted(configName, requestSeq) {
        const safeName = sanitizeOptionalConfigName(configName);
        configUiSelectionInFlight = {
          name: safeName,
          requestSeq: Number(requestSeq) || 0,
          startedAt: Date.now(),
        };
        if (configUiAppliedName !== safeName) configUiAppliedName = "";
      }

      function markConfigUiSelectionApplied(configName, requestSeq) {
        const safeName = sanitizeOptionalConfigName(configName);
        if (
          configUiSelectionInFlight.requestSeq !== (Number(requestSeq) || 0) ||
          configUiSelectionInFlight.name !== safeName
        ) {
          return false;
        }
        configUiAppliedName = safeName;
        configUiSelectionInFlight = {
          name: "",
          requestSeq: 0,
          startedAt: 0,
        };
        return true;
      }

      function clearConfigUiSelectionState(configName = "") {
        const safeName = sanitizeOptionalConfigName(configName);
        if (!safeName || configUiAppliedName === safeName) {
          configUiAppliedName = "";
        }
        if (!safeName || configUiSelectionInFlight.name === safeName) {
          configUiSelectionInFlight = {
            name: "",
            requestSeq: 0,
            startedAt: 0,
          };
        }
      }

      function isConfigUiSelectionInFlight(
        configName,
        maxAgeMs = CONFIG_UI_SELECTION_IN_FLIGHT_TTL_MS,
      ) {
        const safeName = sanitizeOptionalConfigName(configName);
        if (!safeName || configUiSelectionInFlight.name !== safeName) {
          return false;
        }
        const ageMs = Date.now() - configUiSelectionInFlight.startedAt;
        if (ageMs < 0 || ageMs > CONFIG_UI_SELECTION_IN_FLIGHT_TTL_MS) {
          configUiSelectionInFlight = {
            name: "",
            requestSeq: 0,
            startedAt: 0,
          };
          return false;
        }
        return ageMs <= maxAgeMs;
      }

      function normalizeConfigEntry(entry) {
        if (!entry) return null;
        if (typeof entry === "string") {
          return {
            name: entry,
            displayName: entry,
            appid: null,
            platform: null,
            blacklisted: false,
            executable: null,
            arguments: "",
            process_name: "",
            custom_cover_path: "",
            custom_cover_source_path: "",
            portraitImagePath: "",
            portraitImageMtime: 0,
            headerImagePath: "",
            headerImageMtime: 0,
            custom_header_path: "",
            epic_product_id: "",
            epic_catalog_item_id: "",
            epic_namespace: "",
            epic_app_name: "",
            epic_store_slug: "",
            gog_client_id: "",
            gog_user_id: "",
            gog_gameplay_db: "",
            ea_offer_id: "",
            ps_content_id: "",
            ps_store_url: "",
          };
        }
        const name = entry.name || entry.configName || "";
        if (!name) return null;
        return {
          name,
          displayName:
            entry.displayName || entry.title || entry.name || entry.configName,
          addedAt: Number(entry.addedAt) || 0,
          appid: entry.appid ? String(entry.appid) : null,
          platform: entry.platform || null,
          blacklisted: !!entry.blacklisted,
          executable: entry.executable || null,
          arguments: entry.arguments || "",
          process_name: entry.process_name || entry.processName || "",
          custom_cover_path: entry.custom_cover_path || "",
          custom_cover_source_path: entry.custom_cover_source_path || "",
          portraitImagePath: entry.portraitImagePath || "",
          portraitImageMtime: Number(entry.portraitImageMtime) || 0,
          headerImagePath: entry.headerImagePath || "",
          headerImageMtime: Number(entry.headerImageMtime) || 0,
          custom_header_path: entry.custom_header_path || "",
          epic_product_id: entry.epic_product_id || entry.epicProductId || "",
          epic_catalog_item_id:
            entry.epic_catalog_item_id || entry.epicCatalogItemId || "",
          epic_namespace: entry.epic_namespace || entry.epicNamespace || "",
          epic_app_name: entry.epic_app_name || entry.epicAppName || "",
          epic_store_slug: entry.epic_store_slug || entry.epicStoreSlug || "",
          gog_client_id: entry.gog_client_id || entry.gogClientId || "",
          gog_user_id: entry.gog_user_id || entry.gogUserId || "",
          gog_gameplay_db: entry.gog_gameplay_db || entry.gogGameplayDb || "",
          ea_offer_id: entry.ea_offer_id || entry.eaOfferId || "",
          ps_content_id:
            entry.ps_content_id ||
            entry.psContentId ||
            entry.content_id ||
            entry.contentId ||
            entry.playstation_content_id ||
            entry.playstationContentId ||
            "",
          ps_store_url:
            entry.ps_store_url ||
            entry.psStoreUrl ||
            entry.playstation_store_url ||
            entry.playstationStoreUrl ||
            "",
        };
      }

      function serializeProcessNameFieldValue(value) {
        if (Array.isArray(value)) {
          return value
            .map((item) => String(item || "").trim())
            .filter(Boolean)
            .join(", ");
        }
        return String(value || "").trim();
      }

      function appendProcessNameFieldValue(value) {
        const input = document.getElementById("processName");
        const basename = (name) => String(name || "").trim().replace(/\\/g, "/").split("/").pop();
        const seen = new Set(serializeProcessNameFieldValue(input.value).split(/[\r\n,;]+/).map((name) => basename(name).toLowerCase()));
        const added = [];
        for (const item of serializeProcessNameFieldValue(value).split(/[\r\n,;]+/)) {
          const name = basename(item);
          if (!/\.exe$/i.test(name) || seen.has(name.toLowerCase())) continue;
          seen.add(name.toLowerCase());
          added.push(name);
        }
        if (added.length) input.value = [input.value.trim(), ...added].filter(Boolean).join(", ");
      }

      function normalizeConfigList(list) {
        return Array.isArray(list)
          ? list
              .map((item) => normalizeConfigEntry(item))
              .filter((item) => item && item.name)
          : [];
      }

      const GAME_SORT_IGNORED_ARTICLES = new Set(["a", "an", "the"]);

      function shouldIgnoreLeadingArticlesInGameSort() {
        const prefs =
          typeof getCachedPreferences === "function"
            ? getCachedPreferences()
            : {};
        if (
          prefs &&
          Object.prototype.hasOwnProperty.call(
            prefs,
            "ignoreLeadingArticlesSort",
          )
        ) {
          return prefs.ignoreLeadingArticlesSort !== false;
        }
        const checkbox = document.getElementById(
          "settings-ignoreLeadingArticlesSortCheckbox",
        );
        return checkbox ? checkbox.checked !== false : true;
      }

      function normalizeGameTitleForSort(
        rawTitle,
        { ignoreLeadingArticles = true } = {},
      ) {
        const title = String(rawTitle || "")
          .trim()
          .replace(/\s+/g, " ");
        if (!title || !ignoreLeadingArticles) return title;
        const match = title.match(/^(the|an|a)\s+(.+)$/i);
        if (!match) return title;
        const article = String(match[1] || "")
          .trim()
          .toLowerCase();
        const body = String(match[2] || "").trim();
        if (!body || !GAME_SORT_IGNORED_ARTICLES.has(article)) return title;
        return `${body}, ${article}`;
      }

      function compareGameTitlesForSort(
        leftTitle,
        rightTitle,
        ignoreLeadingArticles = shouldIgnoreLeadingArticlesInGameSort(),
      ) {
        const left = normalizeGameTitleForSort(leftTitle, {
          ignoreLeadingArticles,
        });
        const right = normalizeGameTitleForSort(rightTitle, {
          ignoreLeadingArticles,
        });
        const normalizedResult = left.localeCompare(right, undefined, {
          sensitivity: "base",
        });
        if (normalizedResult !== 0) return normalizedResult;
        return String(leftTitle || "").localeCompare(
          String(rightTitle || ""),
          undefined,
          { sensitivity: "base" },
        );
      }

      function sortConfigsForGameDropdown(configs) {
        const ignoreLeadingArticles = shouldIgnoreLeadingArticlesInGameSort();
        return [...(Array.isArray(configs) ? configs : [])].sort((a, b) => {
          const titleA = a?.displayName || a?.name || "";
          const titleB = b?.displayName || b?.name || "";
          const titleResult = compareGameTitlesForSort(
            titleA,
            titleB,
            ignoreLeadingArticles,
          );
          if (titleResult !== 0) return titleResult;
          return String(a?.name || "").localeCompare(
            String(b?.name || ""),
            undefined,
            { sensitivity: "base" },
          );
        });
      }

      function insertConfigOptionInSortOrder(dropdown, option, rawTitle) {
        if (!dropdown || !option) return;
        const title = String(rawTitle || option.textContent || "");
        option.dataset.sortTitle = title;
        const ignoreLeadingArticles = shouldIgnoreLeadingArticlesInGameSort();
        const before = Array.from(dropdown.options || []).find((existing) => {
          if (!existing?.value) return false;
          const existingTitle =
            existing.dataset.sortTitle || existing.textContent || "";
          return (
            compareGameTitlesForSort(
              title,
              existingTitle,
              ignoreLeadingArticles,
            ) < 0
          );
        });
        dropdown.insertBefore(option, before || null);
      }

      function cacheConfigMeta(list) {
        configMetaIndex.clear();
        list.forEach((cfg) => {
          if (cfg && cfg.name) {
            configMetaIndex.set(cfg.name, cfg);
          }
        });
      }

      function normalizeBlacklistPlatformValue(platform) {
        const normalized = String(platform || "")
          .trim()
          .toLowerCase();
        return normalized || "steam";
      }

      function buildBlacklistConfigKey(appid, platform) {
        const id = appid ? String(appid).trim() : "";
        const rawPlatform = String(platform || "").trim();
        if (!id || !rawPlatform) return "";
        return `${id}::${normalizeBlacklistPlatformValue(platform)}`;
      }

      function applyBlacklistPayload(payload = {}, options = {}) {
        blacklistState.appids = new Set(payload?.appids || []);
        blacklistState.configKeys = new Set(payload?.configKeys || []);
        blacklistState.entries = Array.isArray(payload?.entries)
          ? payload.entries
          : [];
        blacklistState.hydrated = options.hydrated !== false;
      }

      function isAppIdInBlacklist(appid, platform = null) {
        return getBlacklistMatchState(appid, platform).effective;
      }

      function getBlacklistMatchState(appid, platform = null) {
        const normalizedId = String(appid || "").trim();
        const configKey = buildBlacklistConfigKey(normalizedId, platform);
        const globalMatch =
          !!normalizedId && blacklistState.appids.has(normalizedId);
        const scopedMatch =
          !!configKey && blacklistState.configKeys.has(configKey);
        return {
          global: globalMatch,
          scoped: scopedMatch,
          effective: globalMatch || scopedMatch,
          configKey: configKey || null,
        };
      }

      function getBlacklistMutationScopes(appid, platform, remove) {
        if (!remove) return platform ? ["platform"] : ["global"];
        const match = getBlacklistMatchState(appid, platform);
        return [
          ...(match.global ? ["global"] : []),
          ...(match.scoped ? ["platform"] : []),
        ];
      }

      async function syncBlacklistList() {
        try {
          const res = await window.api.getBlacklist();
          applyBlacklistPayload(res);
        } catch (err) {
          console.warn(
            tUi("log.blacklistLoadFailed", "Failed to load blacklist:"),
            err,
          );
          applyBlacklistPayload({}, { hydrated: false });
        }
      }

      function resolveBlacklistName(appid, platform = null) {
        if (!appid) return null;
        // Prefer cached meta by appid
        for (const meta of configMetaIndex.values()) {
          if (!meta?.appid) continue;
          if (String(meta.appid) === String(appid)) {
            if (
              platform &&
              normalizeBlacklistPlatformValue(meta.platform) !==
                normalizeBlacklistPlatformValue(platform)
            ) {
              continue;
            }
            return (
              meta.displayName ||
              meta.name ||
              meta.appid ||
              meta.appId ||
              `App ${appid}`
            );
          }
        }
        if (
          lastSelectedConfigMeta &&
          String(lastSelectedConfigMeta.appid || "") === String(appid || "") &&
          (!platform ||
            normalizeBlacklistPlatformValue(lastSelectedConfigMeta.platform) ===
              normalizeBlacklistPlatformValue(platform))
        ) {
          return (
            lastSelectedConfigMeta.displayName ||
            lastSelectedConfigMeta.name ||
            `App ${appid}`
          );
        }
        return null;
      }

      async function renderBlacklistList() {
        const listEl = document.getElementById("blacklistList");
        if (!listEl) return;
        listEl.innerHTML = "";

        const entries = Array.from(blacklistState.entries || []);
        if (entries.length === 0) {
          listEl.innerHTML = `<div class="hint" style="padding:12px;"><small>${tUi(
            "blacklist.empty",
            "No blacklisted apps.",
          )}</small></div>`;
          return;
        }

        // Build a map appid::platform -> displayName from cached configs
        const nameByKey = new Map();
        configMetaIndex.forEach((cfg) => {
          if (cfg?.appid) {
            const id = buildBlacklistConfigKey(cfg.appid, cfg.platform);
            const name =
              cfg.displayName ||
              cfg.name ||
              cfg.appid ||
              cfg.appId ||
              `App ${cfg.appid}`;
            nameByKey.set(id, name);
          }
        });

        for (const entry of entries) {
          const appid = String(entry?.appid || "").trim();
          const platform = entry?.platform || null;
          const entryScope =
            entry?.scope ||
            (platform && !entry?.legacy ? "platform" : "global");
          const rowKey = entry?.key || buildBlacklistConfigKey(appid, platform);
          const displayKey =
            platform && !entry?.legacy ? `${appid} [${platform}]` : appid;
          const row = document.createElement("div");
          row.className = "wf-row";
          row.setAttribute("role", "listitem");
          row.dataset.blacklistKey = rowKey;

          const pathEl = document.createElement("div");
          pathEl.className = "wf-path";
          const cachedLabel = blacklistLabelCache.get(rowKey);
          const nameKey = buildBlacklistConfigKey(appid, platform);
          const label =
            cachedLabel ||
            nameByKey.get(nameKey) ||
            resolveBlacklistName(appid, platform) ||
            `App ${appid}`;
          pathEl.textContent = `${displayKey} — ${label}`;
          pathEl.title = pathEl.textContent;

          const actions = document.createElement("div");
          actions.className = "wf-actions";

          const btnRemove = document.createElement("button");
          btnRemove.className = "icon-btn remove";
          btnRemove.title = tUi(
            "tooltip.blacklistRemove",
            "Remove from blacklist",
          );
          btnRemove.innerHTML = faWithFallback("fa-regular fa-trash-can", "🗑");
          btnRemove.addEventListener("click", async () => {
            try {
              const response = await window.api.blacklistConfig({
                appid,
                platform,
                scope: entryScope,
                remove: true,
              });
              if (!response?.success) {
                throw new Error(
                  response?.error || "blacklist-entry-remove-failed",
                );
              }
              if (response?.blacklistPayload) {
                applyBlacklistPayload(response.blacklistPayload);
              } else {
                await syncBlacklistList();
              }
              renderBlacklistList();
              await reloadConfigsDropdown(true);
              if (typeof buildDashboard === "function") {
                await buildDashboard();
              }
            } catch (err) {
              console.error(
                tUi(
                  "log.blacklistRemoveFailed",
                  "Failed to remove from blacklist:",
                ),
                err,
              );
              alert(
                tUi(
                  "alert.blacklistRemoveFailed",
                  "Failed to remove this AppID from blacklist.",
                ),
              );
            }
          });

          actions.appendChild(btnRemove);
          row.appendChild(pathEl);
          row.appendChild(actions);
          listEl.appendChild(row);

          // Async resolve label from config if missing
          if (
            !cachedLabel &&
            !nameByKey.has(nameKey) &&
            label === `App ${appid}`
          ) {
            (async () => {
              try {
                const res = await window.api.getConfigByAppId(appid);
                const fetchedLabel =
                  res?.displayName || res?.name || `App ${appid}`;
                blacklistLabelCache.set(rowKey, fetchedLabel);
                const currentRow = listEl.querySelector(
                  `.wf-row[data-blacklist-key="${CSS.escape(rowKey)}"] .wf-path`,
                );
                if (currentRow) {
                  currentRow.textContent = `${displayKey} — ${fetchedLabel}`;
                  currentRow.title = currentRow.textContent;
                }
              } catch {}
            })();
          }
        }
      }
      window.refreshBlacklistList = renderBlacklistList;

      function applyShowBlacklistPreference(value) {
        const next = !!value;
        blacklistState.showBlacklisted = next;
        if (showBlacklistedCheckbox) {
          showBlacklistedCheckbox.checked = next;
        }
        renderBlacklistList();
      }

      function updateMainPlayButtonState(configMeta) {
        const playBtn = document.getElementById("playBtn");
        if (!playBtn) return;
        const executable =
          typeof configMeta?.executable === "string"
            ? configMeta.executable.trim()
            : "";
        const hasExecutable = !!executable;
        const appid = configMeta?.appid ? String(configMeta.appid) : "";
        const blocked =
          hasExecutable &&
          appid &&
          isAppIdInBlacklist(appid, configMeta?.platform || null);

        playBtn.style.display = hasExecutable ? "inline-block" : "none";
        playBtn.disabled = !!blocked;
        playBtn.classList.toggle("is-disabled", !!blocked);
        playBtn.setAttribute("aria-disabled", blocked ? "true" : "false");
        if (blocked) {
          playBtn.title = tUi(
            "play.blockedBlacklisted",
            "Blocked while this game is blacklisted",
          );
        } else if (hasExecutable) {
          playBtn.title = tUi("dashboard.play", "Play");
        } else {
          playBtn.removeAttribute("title");
        }
      }

      function updateMainSavesButtonState(configName) {
        const savesBtn = document.getElementById("mainSavesBtn");
        if (!savesBtn) return;
        const hasConfig = !!String(configName || "").trim();
        savesBtn.hidden = !hasConfig;
        savesBtn.disabled = !hasConfig;
      }

      (function initMainSavesDialog() {
        const savesBtn = document.getElementById("mainSavesBtn");
        const dialog = document.getElementById("mainSaveCheckpointsDialog");
        const host = document.getElementById("mainSaveCheckpointsHost");
        const titleEl = document.getElementById("mainSaveCheckpointsTitle");
        if (!savesBtn || !dialog || !host) return;
        const ac = new AbortController();

        const currentConfigName = () =>
          String(document.getElementById("configList")?.value || "").trim();

        const ensureSavesWidget = () =>
          window.SaveCheckpointsWidget
            ? Promise.resolve()
            : window.loadUiModule("utils/save-checkpoints-widget.js");

        const renderHost = (configName) => {
          if (!window.SaveCheckpointsWidget) {
            void ensureSavesWidget()
              .then(() => {
                if (dialog.open && currentConfigName() === configName) {
                  renderHost(configName);
                }
              })
              .catch((error) =>
                console.warn("save-checkpoints:load-failed", error),
              );
            return;
          }
          window.SaveCheckpointsWidget.render({
            targetEl: host,
            configName,
            text: tUi,
            signal: ac.signal,
            onReload: (force) => void refreshMainSaves(configName, force),
          });
        };

        const refreshMainSaves = async (configName, force = false) => {
          if (!configName || !dialog.open) return;
          await ensureSavesWidget();
          if (!dialog.open || currentConfigName() !== configName) return;
          await window.SaveCheckpointsWidget?.loadSlots({
            configName,
            force,
            onLoaded: () => {
              if (dialog.open && currentConfigName() === configName) {
                renderHost(configName);
              }
            },
          });
        };

        savesBtn.addEventListener(
          "click",
          () => {
            const configName = currentConfigName();
            if (!configName) return;
            if (titleEl) {
              titleEl.textContent = `${configName} — ${tUi("saveBackup.sidebarTitle", "Saves & Checkpoints")}`;
            }
            if (!dialog.open) dialog.showModal();
            renderHost(configName);
            void refreshMainSaves(configName, true).catch((error) =>
              console.warn("save-checkpoints:load-failed", error),
            );
          },
          { signal: ac.signal },
        );

        dialog.addEventListener(
          "close",
          () => {
            dialog.returnValue = "";
          },
          { signal: ac.signal },
        );

        if (!("closedBy" in HTMLDialogElement.prototype)) {
          const isOutside = (e) => {
            const r = dialog.getBoundingClientRect();
            return (
              e.clientX < r.left ||
              e.clientX > r.right ||
              e.clientY < r.top ||
              e.clientY > r.bottom
            );
          };
          let pressedOutside = false;
          dialog.addEventListener(
            "pointerdown",
            (e) => {
              pressedOutside = isOutside(e);
            },
            { signal: ac.signal },
          );
          dialog.addEventListener(
            "pointerup",
            (e) => {
              if (pressedOutside && isOutside(e)) dialog.close();
            },
            { signal: ac.signal },
          );
        }

        window.api?.on?.("save-backup:updated", (payload) => {
          if (!dialog.open) return;
          const activeName = currentConfigName();
          const eventName = String(
            payload?.configName || payload?.entry?.configName || "",
          ).trim();
          if (activeName && (!eventName || eventName === activeName)) {
            void refreshMainSaves(activeName, true);
          }
        });
      })();

      function updateBlacklistButtonState(configOrAppid, platform = null) {
        if (!blacklistConfigBtn) return;
        const appid =
          configOrAppid && typeof configOrAppid === "object"
            ? configOrAppid?.appid
              ? String(configOrAppid.appid)
              : ""
            : configOrAppid
              ? String(configOrAppid)
              : "";
        const resolvedPlatform =
          configOrAppid && typeof configOrAppid === "object"
            ? configOrAppid?.platform || platform || null
            : platform || null;
        if (!appid) {
          blacklistConfigBtn.disabled = true;
          blacklistConfigBtn.textContent = tUi(
            "dashboardMenuIgnore",
            "Ignore Game",
          );
          return;
        }
        blacklistConfigBtn.disabled = false;
        const isBlacklisted = isAppIdInBlacklist(appid, resolvedPlatform);
        if (isBlacklisted) {
          blacklistConfigBtn.textContent = tUi(
            "dashboardMenuRemoveBlacklist",
            "Remove from Blacklist",
          );
        } else {
          blacklistConfigBtn.textContent = tUi(
            "dashboardMenuIgnore",
            "Ignore Game",
          );
        }
      }

      const confirmModal = document.getElementById("appConfirmModal");
      const confirmTitleEl = document.getElementById("appConfirmTitle");
      const confirmMessageEl = document.getElementById("appConfirmMessage");
      const confirmDetailEl = document.getElementById("appConfirmDetail");
      const confirmInputRow = document.getElementById("appConfirmInputRow");
      const confirmInputLabel = document.getElementById("appConfirmInputLabel");
      const confirmInput = document.getElementById("appConfirmInput");
      const confirmNotesEl = document.getElementById("appConfirmNotes");
      const confirmNotesTitleEl = document.getElementById(
        "appConfirmNotesTitle",
      );
      const confirmNotesBodyEl = document.getElementById("appConfirmNotesBody");
      const confirmCheckboxRow = document.getElementById(
        "appConfirmCheckboxRow",
      );
      const confirmCheckbox = document.getElementById("appConfirmCheckbox");
      const confirmCheckboxLabel = document.getElementById(
        "appConfirmCheckboxLabel",
      );
      const confirmCheckboxRow2 = document.getElementById(
        "appConfirmCheckboxRow2",
      );
      const confirmCheckbox2 = document.getElementById("appConfirmCheckbox2");
      const confirmCheckboxLabel2 = document.getElementById(
        "appConfirmCheckboxLabel2",
      );
      const confirmOkBtn = document.getElementById("appConfirmOkBtn");
      const confirmCancelBtn = document.getElementById("appConfirmCancelBtn");
      let confirmResolve = null;
      let confirmLastFocus = null;
      let confirmCheckboxValue = false;
      let confirmCheckboxValue2 = false;
      let confirmInputValue = "";
      let confirmInputRequired = false;
      const tUi = (key, fallback) =>
        window.i18nUi && typeof window.i18nUi.getString === "function"
          ? window.i18nUi.getString(key, fallback)
          : fallback;

      function closeAppConfirm(result) {
        if (!confirmModal || !confirmResolve) return;
        const resolver = confirmResolve;
        confirmResolve = null;
        confirmModal.classList.add("hidden");
        confirmModal.setAttribute("aria-hidden", "true");
        confirmModal.inert = false;
        if (typeof confirmModal.close === "function" && confirmModal.open) {
          try {
            confirmModal.close();
          } catch {}
        }
        document.body.classList.remove("modal-open");
        if (confirmInputRow && confirmInput) {
          confirmInputValue = !confirmInputRow.classList.contains("hidden")
            ? confirmInput.value.trim()
            : "";
          confirmInputRow.classList.add("hidden");
          confirmInput.value = "";
          confirmInput.removeAttribute("placeholder");
          if (confirmInputLabel) confirmInputLabel.textContent = "";
        } else {
          confirmInputValue = "";
        }
        confirmInputRequired = false;
        if (confirmOkBtn) confirmOkBtn.disabled = false;
        if (confirmCheckboxRow && confirmCheckbox) {
          confirmCheckboxValue = !confirmCheckboxRow.classList.contains(
            "hidden",
          )
            ? confirmCheckbox.checked === true
            : false;
          confirmCheckboxRow.classList.add("hidden");
          confirmCheckbox.checked = false;
          if (confirmCheckboxLabel) confirmCheckboxLabel.textContent = "";
        } else {
          confirmCheckboxValue = false;
        }
        if (confirmCheckboxRow2 && confirmCheckbox2) {
          confirmCheckboxValue2 = !confirmCheckboxRow2.classList.contains(
            "hidden",
          )
            ? confirmCheckbox2.checked === true
            : false;
          confirmCheckboxRow2.classList.add("hidden");
          confirmCheckbox2.checked = false;
          if (confirmCheckboxLabel2) confirmCheckboxLabel2.textContent = "";
        } else {
          confirmCheckboxValue2 = false;
        }
        if (confirmLastFocus && typeof confirmLastFocus.focus === "function") {
          try {
            confirmLastFocus.focus();
          } catch {}
        }
        confirmLastFocus = null;
        resolver(result);
      }

      async function showAppConfirm(opts = {}) {
        if (
          !confirmModal ||
          !confirmTitleEl ||
          !confirmMessageEl ||
          !confirmDetailEl ||
          !confirmNotesEl ||
          !confirmNotesTitleEl ||
          !confirmNotesBodyEl ||
          !confirmOkBtn ||
          !confirmCancelBtn
        ) {
          const fallbackMessage = [
            opts?.message ||
              tUi("main.dialog.confirm.message", "Are you sure?"),
            opts?.detail || "",
            opts?.notesTitle || "",
            opts?.notes || "",
          ]
            .filter((part) => typeof part === "string" && part.trim())
            .join("\n\n");
          return window.confirm(
            fallbackMessage ||
              tUi("main.dialog.confirm.message", "Are you sure?"),
          );
        }

        if (confirmResolve) {
          closeAppConfirm(false);
        }

        try {
          await safeRefocus();
        } catch {}

        confirmLastFocus = document.activeElement;
        confirmTitleEl.textContent =
          opts.title || tUi("appConfirmTitle", "Confirm");
        confirmMessageEl.textContent =
          opts.message || tUi("main.dialog.confirm.message", "Are you sure?");
        if (opts.detail) {
          confirmDetailEl.textContent = opts.detail;
          confirmDetailEl.style.whiteSpace = opts.preformattedDetail ? "pre-wrap" : "";
          confirmDetailEl.style.maxHeight = opts.preformattedDetail ? "30vh" : "";
          confirmDetailEl.style.overflowY = opts.preformattedDetail ? "auto" : "";
          confirmDetailEl.classList.remove("hidden");
        } else {
          confirmDetailEl.textContent = "";
          confirmDetailEl.classList.add("hidden");
        }
        if (opts.notes) {
          confirmNotesBodyEl.textContent = opts.notes;
          if (opts.notesTitle) {
            confirmNotesTitleEl.textContent = opts.notesTitle;
            confirmNotesTitleEl.classList.remove("hidden");
          } else {
            confirmNotesTitleEl.textContent = "";
            confirmNotesTitleEl.classList.add("hidden");
          }
          confirmNotesEl.classList.remove("hidden");
        } else {
          confirmNotesBodyEl.textContent = "";
          confirmNotesTitleEl.textContent = "";
          confirmNotesTitleEl.classList.add("hidden");
          confirmNotesEl.classList.add("hidden");
        }
        if (confirmInputRow && confirmInput && confirmInputLabel) {
          if (opts.inputLabel) {
            confirmInputLabel.textContent = opts.inputLabel;
            confirmInput.value = String(opts.inputValue || "");
            confirmInputRequired = opts.inputRequired === true;
            if (opts.inputPlaceholder) {
              confirmInput.setAttribute("placeholder", opts.inputPlaceholder);
            } else {
              confirmInput.removeAttribute("placeholder");
            }
            confirmInputRow.classList.remove("hidden");
          } else {
            confirmInputRow.classList.add("hidden");
            confirmInput.value = "";
            confirmInput.removeAttribute("placeholder");
            confirmInputLabel.textContent = "";
            confirmInputRequired = false;
          }
        }
        confirmOkBtn.textContent = opts.okText || tUi("appConfirmOkBtn", "OK");
        confirmCancelBtn.textContent =
          opts.cancelText || tUi("appConfirmCancelBtn", "Cancel");
        confirmCancelBtn.hidden = opts.hideCancel === true;
        if (confirmCheckboxRow && confirmCheckbox && confirmCheckboxLabel) {
          if (opts.checkboxLabel) {
            confirmCheckboxLabel.textContent = opts.checkboxLabel;
            confirmCheckbox.checked = opts.checkboxDefault === true;
            confirmCheckboxRow.classList.remove("hidden");
          } else {
            confirmCheckboxRow.classList.add("hidden");
            confirmCheckbox.checked = false;
            confirmCheckboxLabel.textContent = "";
          }
        }
        if (confirmCheckboxRow2 && confirmCheckbox2 && confirmCheckboxLabel2) {
          if (opts.checkboxLabel2) {
            confirmCheckboxLabel2.textContent = opts.checkboxLabel2;
            confirmCheckbox2.checked = opts.checkboxDefault2 === true;
            confirmCheckboxRow2.classList.remove("hidden");
          } else {
            confirmCheckboxRow2.classList.add("hidden");
            confirmCheckbox2.checked = false;
            confirmCheckboxLabel2.textContent = "";
          }
        }
        confirmModal.inert = false;
        confirmModal.classList.remove("hidden");
        confirmModal.setAttribute("aria-hidden", "false");
        if (typeof confirmModal.showModal === "function" && !confirmModal.open) {
          try {
            confirmModal.showModal();
          } catch {
            confirmModal.setAttribute("open", "");
          }
        }
        document.body.classList.add("modal-open");
        confirmOkBtn.disabled =
          confirmInputRequired && !String(confirmInput?.value || "").trim();
        (opts.inputLabel && confirmInput ? confirmInput : confirmOkBtn).focus();

        return new Promise((resolve) => {
          confirmResolve = resolve;
        });
      }

      if (confirmOkBtn) {
        confirmOkBtn.addEventListener("click", () => closeAppConfirm(true));
      }
      if (confirmCancelBtn) {
        confirmCancelBtn.addEventListener("click", () =>
          closeAppConfirm(false),
        );
      }
      if (confirmInput) {
        confirmInput.addEventListener("input", () => {
          if (!confirmOkBtn || !confirmInputRequired) return;
          confirmOkBtn.disabled = !confirmInput.value.trim();
        });
      }
      if (confirmModal) {
        confirmModal.addEventListener("click", (event) => {
          if (event.target === confirmModal) {
            closeAppConfirm(false);
          }
        });
        confirmModal.addEventListener("cancel", (event) => {
          event.preventDefault();
          closeAppConfirm(false);
        });
      }
      document.addEventListener("keydown", (event) => {
        if (!confirmResolve) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeAppConfirm(false);
          return;
        }
        if (event.key === "Enter") {
          if (
            confirmInputRow &&
            !confirmInputRow.classList.contains("hidden") &&
            event.target === confirmInput &&
            !event.ctrlKey &&
            !event.metaKey
          ) {
            event.stopImmediatePropagation();
            return;
          }
          if (
            (event.target === confirmCheckbox ||
              event.target === confirmCheckbox2) &&
            !event.target.closest?.(".confirm-checkbox-row.hidden")
          ) {
            event.preventDefault();
            event.stopImmediatePropagation();
            event.target.click();
            return;
          }
          if (event.target === confirmCancelBtn) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeAppConfirm(false);
            return;
          }
          if (confirmOkBtn?.disabled) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          closeAppConfirm(true);
        }
      });

      async function showAppTextPrompt(opts = {}) {
        if (!confirmInputRow || !confirmInput || !confirmInputLabel) {
          const fallbackValue = window.prompt(
            opts.message || "",
            opts.inputValue || "",
          );
          return {
            confirmed: fallbackValue !== null,
            value: String(fallbackValue || "").trim(),
          };
        }
        const confirmed = await showAppConfirm({
          ...opts,
          inputLabel: opts.inputLabel || "AppIDs",
        });
        return { confirmed, value: confirmInputValue };
      }

      function logUiEvent(level, message, meta) {
        try {
          const safeLevel = level || "info";
          window.api?.logUiEvent?.(safeLevel, message, meta);
        } catch {}
      }

      async function safeConfirm(opts) {
        logUiEvent("info", "ui:confirm:start", {
          title: opts?.title || "",
          message: opts?.message || "",
        });
        try {
          const result = await showAppConfirm(opts);
          logUiEvent("info", "ui:confirm:result", { result });
          return result;
        } catch (err) {
          logUiEvent("warn", "ui:confirm-failed", {
            message: err?.message || String(err),
          });
        }
        try {
          const message = opts?.message || "Are you sure?";
          const result = window.confirm(message);
          logUiEvent("info", "ui:confirm:fallback-result", { result });
          return result;
        } catch {
          return false;
        }
      }

      async function safeConfirmWithCheckbox(opts) {
        logUiEvent("info", "ui:confirm:start", {
          title: opts?.title || "",
          message: opts?.message || "",
          checkbox: !!opts?.checkboxLabel,
        });
        try {
          const result = await showAppConfirm(opts);
          const checked = confirmCheckboxValue === true;
          const checked2 = confirmCheckboxValue2 === true;
          logUiEvent("info", "ui:confirm:result", {
            result,
            checked,
            checked2,
          });
          return { confirmed: result === true, checked, checked2 };
        } catch (err) {
          logUiEvent("warn", "ui:confirm-failed", {
            message: err?.message || String(err),
          });
        }
        try {
          const message = opts?.message || "Are you sure?";
          const result = window.confirm(message);
          logUiEvent("info", "ui:confirm:fallback-result", { result });
          return {
            confirmed: result === true,
            checked: false,
            checked2: false,
          };
        } catch {
          return { confirmed: false, checked: false, checked2: false };
        }
      }
      window.safeConfirmWithCheckbox = safeConfirmWithCheckbox;

      let appUpdateAvailablePromptVersion = "";
      let appUpdateDownloadedPromptVersion = "";
      let appUpdateAvailablePromptBusy = false;
      let appUpdateDownloadedPromptBusy = false;

      function normalizeUpdateNotesText(raw = "") {
        const source = String(raw || "").trim();
        if (!source) return "";
        if (!/[<>]/.test(source)) return source;
        try {
          const parser = new DOMParser();
          const doc = parser.parseFromString(source, "text/html");
          const text = formatUpdateNotesNode(doc.body, 0)
            .replace(/\n{3,}/g, "\n\n")
            .trim();
          return text || source;
        } catch {
          return source
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/(p|div|li|ul|ol|h[1-6])>/gi, "\n")
            .replace(/<[^>]+>/g, "")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
        }
      }

      function formatUpdateNotesNode(node, depth = 0) {
        if (!node) return "";
        if (node.nodeType === Node.TEXT_NODE) {
          return node.textContent || "";
        }
        if (node.nodeType !== Node.ELEMENT_NODE) {
          return "";
        }

        const tag = node.tagName.toLowerCase();
        if (tag === "br") return "\n";

        if (tag === "ul" || tag === "ol") {
          const items = Array.from(node.children).filter(
            (child) => child.tagName?.toLowerCase() === "li",
          );
          return items
            .map((item, index) =>
              formatUpdateNotesListItem(
                item,
                depth,
                tag === "ol" ? index + 1 : null,
              ),
            )
            .filter(Boolean)
            .join("\n");
        }

        const childText = Array.from(node.childNodes)
          .map((child) => formatUpdateNotesNode(child, depth))
          .join("");

        if (/^h[1-6]$/.test(tag) || tag === "p" || tag === "div") {
          return `${childText.trim()}\n\n`;
        }

        return childText;
      }

      function formatUpdateNotesListItem(node, depth = 0, orderedIndex = null) {
        let inlineText = "";
        const nestedBlocks = [];
        for (const child of Array.from(node.childNodes)) {
          const childTag = child.tagName?.toLowerCase?.() || "";
          if (childTag === "ul" || childTag === "ol") {
            const nestedText = formatUpdateNotesNode(child, depth + 1).trim();
            if (nestedText) nestedBlocks.push(nestedText);
            continue;
          }
          inlineText += formatUpdateNotesNode(child, depth);
        }

        const cleanedInline = inlineText
          .replace(/\s+\n/g, "\n")
          .replace(/\n\s+/g, "\n")
          .replace(/[ \t]{2,}/g, " ")
          .trim();
        const prefix = `${"  ".repeat(depth)}${
          orderedIndex != null ? `${orderedIndex}. ` : "- "
        }`;
        const inlineLines = cleanedInline
          ? cleanedInline
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
          : [];

        let formatted = "";
        if (inlineLines.length > 0) {
          formatted = `${prefix}${inlineLines[0]}`;
          if (inlineLines.length > 1) {
            formatted += inlineLines
              .slice(1)
              .map((line) => `\n${"  ".repeat(depth + 1)}${line}`)
              .join("");
          }
        } else {
          formatted = prefix.trimEnd();
        }

        if (nestedBlocks.length > 0) {
          formatted += `\n${nestedBlocks.join("\n")}`;
        }
        return formatted.trimEnd();
      }

      async function handleAppUpdateAvailable(payload = {}) {
        const version = String(payload?.version || "").trim();
        const releaseName = String(payload?.releaseName || "").trim();
        const releaseNotes = normalizeUpdateNotesText(payload?.releaseNotes);
        if (!version) return;
        if (appUpdateAvailablePromptBusy) return;
        if (appUpdateAvailablePromptVersion === version) return;
        appUpdateAvailablePromptBusy = true;
        appUpdateAvailablePromptVersion = version;
        try {
          const confirmed = await safeConfirm({
            title: tUi("main.update.available.title", "Update available"),
            message: tUiFmt(
              "main.update.available.message",
              { version },
              `Version ${version} is available.`,
            ),
            detail: tUi(
              "main.update.available.detail",
              "Do you want to download and install it now?",
            ),
            notesTitle: releaseName,
            notes: releaseNotes,
            okText: tUi("main.update.available.updateNow", "Update now"),
            cancelText: tUi("main.update.available.later", "Later"),
          });
          if (!confirmed) {
            logUiEvent("info", "app-update:download-deferred-ui", {
              version,
            });
            return;
          }
          const result = await window.api?.downloadAppUpdate?.();
          if (!result?.success) {
            showNotification(
              result?.error
                ? `${tUi("main.update.error.message", "The update could not be downloaded.")}\n${result.error}`
                : tUi(
                    "main.update.error.message",
                    "The update could not be downloaded.",
                  ),
              "#f44336",
            );
            return;
          }
          logUiEvent("info", "app-update:download-requested-ui", {
            version,
            state: result?.state || null,
          });
        } catch (err) {
          logUiEvent("error", "app-update:available-prompt-failed", {
            version,
            message: err?.message || String(err),
          });
        } finally {
          appUpdateAvailablePromptBusy = false;
        }
      }

      async function handleAppUpdateDownloaded(payload = {}) {
        const version = String(payload?.version || "").trim();
        if (!version) return;
        if (appUpdateDownloadedPromptBusy) return;
        if (appUpdateDownloadedPromptVersion === version) return;
        appUpdateDownloadedPromptBusy = true;
        appUpdateDownloadedPromptVersion = version;
        try {
          const confirmed = await safeConfirm({
            title: tUi("main.update.downloaded.title", "Update downloaded"),
            message: tUiFmt(
              "main.update.downloaded.message",
              { version },
              `Update ${version} downloaded. Restart to install.`,
            ),
            detail: tUi(
              "main.update.downloaded.detail",
              "The update will install after the application restarts.",
            ),
            okText: tUi("main.update.downloaded.restartNow", "Restart now"),
            cancelText: tUi("main.update.downloaded.later", "Later"),
          });
          if (!confirmed) {
            logUiEvent("info", "app-update:install-deferred-ui", {
              version,
            });
            return;
          }
          await window.api?.installAppUpdate?.();
        } catch (err) {
          logUiEvent("error", "app-update:downloaded-prompt-failed", {
            version,
            message: err?.message || String(err),
          });
        } finally {
          appUpdateDownloadedPromptBusy = false;
        }
      }

      window.api?.onAppUpdateAvailable?.((payload) => {
        void handleAppUpdateAvailable(payload);
      });
      window.api?.onAppUpdateDownloaded?.((payload) => {
        void handleAppUpdateDownloaded(payload);
      });

      async function safeRefocus() {
        try {
          if (window.ui?.refocus) {
            logUiEvent("info", "ui:refocus:start");
            await window.ui.refocus();
          }
        } catch (err) {
          console.warn(tUi("log.refocusFailed", "Refocus failed:"), err);
          logUiEvent("warn", "ui:refocus-failed", {
            message: err?.message || String(err),
          });
        }
      }

      function logUiError(label, err) {
        const source = err && typeof err === "object" ? err : null;
        const errorObject = source?.error || source?.reason || null;
        const message = String(
          errorObject?.message ||
            source?.message ||
            (typeof err === "string" ? err : "Unknown UI error"),
        );
        const stack = errorObject?.stack || source?.stack || undefined;
        const details = {
          message,
          stack,
          filename: source?.filename || undefined,
          line: Number.isFinite(source?.lineno) ? source.lineno : undefined,
          column: Number.isFinite(source?.colno) ? source.colno : undefined,
        };
        try {
          window.api?.logUiEvent?.("error", label, details);
        } catch {}
        try {
          console.error(label, details);
        } catch {}
      }

      window.addEventListener("error", (event) => {
        if (
          /^ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)\.?$/i.test(
            String(event?.message || "").trim(),
          )
        ) {
          event.preventDefault();
          return;
        }
        logUiError("ui:error", event?.error || event?.message || event);
      });

      window.addEventListener("unhandledrejection", (event) => {
        logUiError("ui:unhandled-rejection", event?.reason || event);
      });

      function normalizeProgressMutePath(value) {
        if (!value) return "";
        return String(value).trim().replace(/\//g, "\\").toLowerCase();
      }

      function buildProgressMuteKey(configPath, configName) {
        if (configPath) return `path:${normalizeProgressMutePath(configPath)}`;
        if (configName) return `name:${String(configName)}`;
        return "";
      }

      async function resolveProgressMuteKey() {
        const selectedName = configList?.value || "";
        if (!selectedName) return "";
        let cfg = lastSelectedConfigMeta;
        if (!cfg || cfg.name !== selectedName) {
          try {
            cfg = await window.api.getConfigByName(selectedName);
          } catch {
            cfg = null;
          }
        }
        return buildProgressMuteKey(
          cfg?.config_path || cfg?.configPath || "",
          selectedName,
        );
      }

      async function updateMuteProgressUI() {
        if (!muteProgressRow || !muteProgressCheckbox) return;
        const selectedName = configList?.value || "";
        if (!selectedName) {
          muteProgressRow.style.display = "none";
          muteProgressCheckbox.checked = false;
          return;
        }
        try {
          await loadPreferencesCached();
        } catch {}
        const key = await resolveProgressMuteKey();
        const prefs = getCachedPreferences() || {};
        const list = Array.isArray(prefs.progressMutedConfigs)
          ? prefs.progressMutedConfigs
          : [];
        muteProgressCheckbox.checked = key ? list.includes(key) : false;
        muteProgressRow.style.display = "flex";
      }

      function updateMainConfig() {
        const selectedConfig = configList.value;
        const preset = presetDropdown.value;
        const position = positionDropdown.value;

        if (selectedConfig) {
          window.api.updateConfig({
            configName: selectedConfig,
            preset: preset,
            position: position,
          });
        }
      }

      async function deleteConfigByName(configName, displayName = "") {
        if (!configName) return;
        const label = displayName || configName;
        const confirmDelete = await safeConfirmWithCheckbox({
          title: tUi("confirm.deleteConfig.title", "Delete config"),
          message: tUiFmt(
            "confirm.deleteConfig.message",
            { name: label },
            `Do you want to delete: ${label}?`,
          ),
          checkboxLabel: tUi(
            "confirm.deleteConfig.deleteExtras",
            "Do you want to delete also the Schema, Cache and Images?",
          ),
          checkboxLabel2: tUi(
            "confirm.deleteConfig.deleteSave",
            "Do you want to delete save data from the Achievements Save Path?",
          ),
        });
        if (!confirmDelete?.confirmed) return;

        await safeRefocus();

        try {
          const wasSelected = configList?.value === configName;
          logUiEvent("info", "ui:delete-config:request", {
            configName,
            label,
            wasSelected,
            deleteExtras: confirmDelete.checked === true,
            deleteSaveFiles: confirmDelete.checked2 === true,
          });

          if (wasSelected && configList) {
            await preclearDeletedConfigUi(configName);
          }

          const response = await window.api.deleteConfig(configName, {
            deleteExtras: confirmDelete.checked === true,
            deleteSaveFiles: confirmDelete.checked2 === true,
          });
          if (response?.success) {
            if (Array.isArray(response?.warnings) && response.warnings.length) {
              console.warn("Delete config warnings:", response.warnings);
              logUiEvent("warn", "ui:delete-config:warnings", {
                configName,
                warnings: response.warnings,
              });
            }
            if (typeof reloadConfigsDropdown === "function") {
              await reloadConfigsDropdown(true);
            }

            if (typeof buildDashboard === "function") {
              await buildDashboard();
            }
            logUiEvent("info", "ui:delete-config:success", {
              configName,
              warnings: Array.isArray(response?.warnings)
                ? response.warnings.length
                : 0,
            });
          } else {
            logUiEvent("error", "ui:delete-config:error", {
              configName,
              error: response?.error || String(response || ""),
            });
            console.error(
              tUi("log.deleteError", "Error on delete:"),
              response?.error || response,
            );
          }
        } catch (error) {
          logUiEvent("error", "ui:delete-config:error", {
            configName,
            error: error?.message || String(error),
          });
          console.error(tUi("log.deleteError", "Error on delete:"), error);
        }
      }

      async function preclearDeletedConfigUi(configName) {
        if (!configName || !configList || configList.value !== configName) {
          return false;
        }
        logUiEvent("info", "ui:delete-config:preclear:start", {
          configName,
        });
        configChangeRequestSeq += 1;
        clearConfigUiSelectionState(configName);
        clearWatcherAutoSelect(configName);
        lastSelectedConfigMeta = null;
        configList.value = "";
        setMainConfigSelectionVisual(false);
        document.getElementById("backButton").style.display = "none";

        const selectOption = configList.querySelector('option[value=""]');
        if (selectOption) {
          selectOption.selected = true;
          selectOption.disabled = true;
        }

        document.getElementById("deleteConfigBtn").style.display = "none";
        document.getElementById("blacklistConfigBtn").style.display = "none";
        document.getElementById("editConfigBtn").style.display = "none";
        document.getElementById("playBtn").style.display = "none";
        document.getElementById("achStats").style.display = "none";
        updateMainPlayButtonState(null);
        updateBlacklistButtonState(null);
        setAchievementsHeaderVisible(false);
        updateMuteProgressUI().catch(() => {});
        resetConfigForm();

        const tableBody = document.getElementById("achievementsTableBody");
        if (tableBody) tableBody.innerHTML = "";

        window.__showFallbackLogo?.();
        window.__setEmbeddedPlatinumBadgeByConfig?.(null);

        try {
          const clearResponse = await window.api.clearActiveConfig({
            reason: "delete-config-ui",
            configName,
          });
          logUiEvent("info", "ui:delete-config:preclear:result", {
            configName,
            success: clearResponse?.success === true,
            error: clearResponse?.error || null,
          });
        } catch (clearError) {
          logUiEvent("warn", "ui:delete-config:preclear:failed", {
            configName,
            error: clearError?.message || String(clearError),
          });
        }
        return true;
      }

      async function deleteConfigsBulk(entries) {
        const batch = Array.isArray(entries)
          ? entries.filter((entry) => entry?.name)
          : [];
        if (!batch.length) return false;

        const plural = batch.length !== 1;
        const confirmDelete = await safeConfirmWithCheckbox({
          title: plural
            ? tUi("confirm.deleteConfigBulk.title", "Delete selected configs")
            : tUi("confirm.deleteConfig.title", "Delete config"),
          message: plural
            ? tUiFmt(
                "confirm.deleteConfigBulk.message",
                { count: batch.length },
                `Do you want to delete ${batch.length} selected configs?`,
              )
            : tUiFmt(
                "confirm.deleteConfig.message",
                { name: batch[0].displayName || batch[0].name },
                `Do you want to delete: ${batch[0].displayName || batch[0].name}?`,
              ),
          checkboxLabel: tUi(
            "confirm.deleteConfig.deleteExtras",
            "Do you want to delete also the Schema, Cache and Images?",
          ),
          checkboxLabel2: tUi(
            "confirm.deleteConfig.deleteSave",
            "Do you want to delete save data from the Achievements Save Path?",
          ),
        });
        if (!confirmDelete?.confirmed) return false;

        await safeRefocus();

        const names = new Set(batch.map((entry) => String(entry.name)));
        const activeName = String(configList?.value || "");
        if (activeName && names.has(activeName)) {
          await preclearDeletedConfigUi(activeName);
        }

        const warnings = [];
        const failures = [];
        for (const entry of batch) {
          try {
            const response = await window.api.deleteConfig(entry.name, {
              deleteExtras: confirmDelete.checked === true,
              deleteSaveFiles: confirmDelete.checked2 === true,
            });
            if (response?.success) {
              localStorage.removeItem(`dashboard:lastProgress:${entry.name}`);
              localStorage.removeItem(`dashboard:lastImage:${entry.name}`);
              if (
                Array.isArray(response?.warnings) &&
                response.warnings.length
              ) {
                warnings.push(...response.warnings);
              }
            } else {
              failures.push(
                `${entry.displayName || entry.name}: ${response?.error || "delete-failed"}`,
              );
            }
          } catch (error) {
            failures.push(
              `${entry.displayName || entry.name}: ${error?.message || String(error)}`,
            );
          }
        }

        if (typeof reloadConfigsDropdown === "function") {
          await reloadConfigsDropdown(true);
        }
        if (typeof window.buildDashboard === "function") {
          await window.buildDashboard();
        }

        if (warnings.length) {
          console.warn("Delete config warnings:", warnings);
        }
        if (failures.length) {
          alert(failures.join("\n"));
        }
        return true;
      }
      window.deleteConfigByName = deleteConfigByName;

      presetDropdown.addEventListener("change", updateMainConfig);

      positionDropdown.addEventListener("change", updateMainConfig);

      if (muteProgressCheckbox) {
        muteProgressCheckbox.addEventListener("change", async () => {
          const key = await resolveProgressMuteKey();
          if (!key) return;
          await loadPreferencesCached();
          const prefs = getCachedPreferences() || {};
          const list = Array.isArray(prefs.progressMutedConfigs)
            ? [...prefs.progressMutedConfigs]
            : [];
          const hasKey = list.includes(key);
          let next = list;
          if (muteProgressCheckbox.checked && !hasKey) {
            next = [...list, key];
          } else if (!muteProgressCheckbox.checked && hasKey) {
            next = list.filter((item) => item !== key);
          }
          await window.api.savePreferences({ progressMutedConfigs: next });
          await updateMuteProgressUI();
        });
      }

      function getSafeLocalizedText(input, lang = "english") {
        if (!input) return "Hidden";
        if (typeof input === "string") return input.trim() || "Hidden";
        if (typeof input === "object") {
          const requestedLang = String(lang || "english").trim();
          const requestedLower = requestedLang.toLowerCase();
          if (
            requestedLang &&
            typeof input[requestedLang] === "string" &&
            input[requestedLang].trim() !== ""
          ) {
            return input[requestedLang];
          }
          const caseInsensitiveKey = Object.keys(input).find((key) => {
            return (
              String(key || "").toLowerCase() === requestedLower &&
              typeof input[key] === "string" &&
              input[key].trim() !== ""
            );
          });
          if (caseInsensitiveKey) {
            return input[caseInsensitiveKey];
          }
          return (
            input.english ||
            Object.values(input).find(
              (v) => typeof v === "string" && v.trim() !== "",
            ) ||
            "Hidden"
          );
        }
        return "Hidden";
      }

      function getEffectiveAchievementProgress(saved) {
        const isEarned = saved?.earned === true || saved?.earned === 1;
        const rawProgress = Number(saved?.progress);
        const rawMax = Number(saved?.max_progress);
        const hasProgress = Number.isFinite(rawProgress);
        const hasMax = Number.isFinite(rawMax) && rawMax > 0;

        if (!hasProgress || !hasMax) {
          return {
            show: false,
            progress: null,
            max: hasMax ? rawMax : null,
            percent: null,
            isFloat: saved?.progress_is_float === true,
          };
        }

        if (isEarned) {
          return {
            show: true,
            progress: rawMax,
            max: rawMax,
            percent: 100,
            isFloat: saved?.progress_is_float === true,
          };
        }

        return {
          show: true,
          progress: rawProgress,
          max: rawMax,
          percent: Math.max(0, Math.min(100, Math.round((rawProgress / rawMax) * 100))),
          isFloat: saved?.progress_is_float === true,
        };
      }

      function formatAchievementProgressValue(value, isFloat = false) {
        const n = Number(value);
        if (!Number.isFinite(n)) return isFloat ? "0.00" : "0";
        return isFloat && !Number.isInteger(n) ? n.toFixed(2) : String(n);
      }

      window.addEventListener("DOMContentLoaded", async () => {
        try {
          const [prefs, , configsRaw] = await Promise.all([
            loadPreferencesFromDisk(),
            syncBlacklistList(),
            window.api.loadConfigs(),
          ]);
          applyShowBlacklistPreference(prefs?.showBlacklistedGames);
          const configs = normalizeConfigList(configsRaw);
          cacheConfigMeta(configs);
          rememberCoverNamesFromList(configs);
          const configList = document.getElementById("configList");
          if (configList) {
            configList.innerHTML =
              '<option value="" disabled selected>Select</option>';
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
              configList.appendChild(option);
            });
          }
        } catch (error) {
          console.error(
            tUi("log.configLoadError", "Config Load Error:"),
            error,
          );
        } finally {
          window.__uiConfigsReady = true;
          window.__markUiDataReady?.();
        }

        function formatTimestamp(timestamp) {
          if (!timestamp) return "N/A";
          const date = new Date(timestamp * 1000);
          return date.toLocaleString();
        }

        configList.addEventListener("change", async () => {
          clearAppNavigationAchievementTarget();
          const selectedConfig = configList.value;
          const skipMainUpdate =
            !!selectedConfig &&
            configList.dataset.skipMainUpdateFor === selectedConfig;
          if (configList.dataset.skipMainUpdateFor) {
            delete configList.dataset.skipMainUpdateFor;
          }
          const requestSeq = ++configChangeRequestSeq;
          markConfigUiSelectionStarted(selectedConfig, requestSeq);
          const isStaleSelection = () =>
            requestSeq !== configChangeRequestSeq ||
            configList.value !== selectedConfig;
          if (!selectedConfig) {
            clearConfigUiSelectionState();
            window.__cancelEmbeddedCoverLoads?.();
            lastSelectedConfigMeta = null;
            updateBlacklistButtonState(null);
            const tableBody = document.querySelector("#achievementsTableBody");
            if (tableBody) tableBody.innerHTML = "";
            const achStats = document.getElementById("achStats");
            if (achStats) achStats.style.display = "none";
            setMainConfigSelectionVisual(false);
            const heroTitle = document.getElementById("heroGameTitle");
            if (heroTitle) heroTitle.textContent = "";
            updateMainPlayButtonState(null);
            updateMainSavesButtonState(null);
            setAchievementsHeaderVisible(false);
            window.__showFallbackLogo?.();
            window.__setEmbeddedPlatinumBadgeByConfig?.(null);
            await syncAchievementLanguageForConfig(null);
            updateMuteProgressUI().catch(() => {});
            return;
          }
          window.__setEmbeddedPlatinumBadgeByConfig?.(null);
          const cachedMeta = configMetaIndex.get(selectedConfig) || null;
          const blocked =
            !!cachedMeta?.appid &&
            isAppIdInBlacklist(cachedMeta.appid, cachedMeta?.platform || null);

          updateBlacklistButtonState(cachedMeta || null);
          updateMainPlayButtonState(cachedMeta);
          updateMainSavesButtonState(selectedConfig);

          if (selectedConfig && !skipMainUpdate) {
            window.api.updateConfig({
              configName: selectedConfig,
              preset: presetDropdown.value,
              position: positionDropdown.value,
              allowBlacklistedSelection: !!blocked,
              selectionSource: getConfigSelectionSource(selectedConfig),
            });
          }
          const achievementsDataObj = await window.api.loadAchievementData(
            selectedConfig,
            {
              includeRarity: true,
            },
          );
          if (isStaleSelection()) return;
          const currentConfig =
            await window.api.getConfigByName(selectedConfig);
          if (isStaleSelection()) return;
          const effectiveLanguage = await syncAchievementLanguageForConfig(
            selectedConfig,
            currentConfig,
          );
          if (isStaleSelection()) return;
          const cacheOnlyEpicOfficial =
            blocked &&
            String(currentConfig?.platform || "")
              .trim()
              .toLowerCase() === "epic-official";
          const savedAchievementsObj = await window.api.loadSavedAchievements(
            selectedConfig,
            cacheOnlyEpicOfficial ? { cacheOnly: true } : {},
          );
          if (isStaleSelection()) return;
          const platinumResult = await maybeRequestPlatinum(
            currentConfig,
            achievementsDataObj?.achievements || [],
            savedAchievementsObj,
          );
          if (isStaleSelection()) return;
          let configForUi = currentConfig || null;
          if (platinumResult?.triggered) {
            configForUi = await window.api.getConfigByName(selectedConfig);
            if (isStaleSelection()) return;
          }
          lastSelectedConfigMeta = configForUi || null;
          window.__setEmbeddedPlatinumBadgeByConfig?.(
            configForUi || null,
            achievementsDataObj?.achievements,
            savedAchievementsObj,
          );
          updateBlacklistButtonState(configForUi || null);
          setMainConfigSelectionVisual(true);
          const heroTitle = document.getElementById("heroGameTitle");
          if (heroTitle) {
            heroTitle.textContent =
              configForUi?.displayName || configForUi?.name || "";
          }
          void updateMainHeroHeader(
            configForUi,
            cachedMeta,
            selectedConfig,
            isStaleSelection,
          );
          if (configForUi?.appid) {
            const resolvedName =
              configForUi.displayName || configForUi.name || configForUi.appid;
            rememberCoverName(configForUi.appid, resolvedName);
            window.__cancelEmbeddedCoverLoads?.();
            window.__showFallbackLogo?.();
            window
              .__applyEmbeddedGameImageForAppId(
                configForUi.appid,
                configForUi.platform || null,
                { configName: selectedConfig },
              )
              ?.catch(() => {});
          } else {
            window.__showFallbackLogo?.();
          }
          updateMainPlayButtonState(configForUi);

          const tableBody = document.querySelector("#achievementsTableBody");
          if (tableBody) {
            tableBody.innerHTML = "";
          } else {
            clearConfigUiSelectionState(selectedConfig);
            console.error(
              tUi("log.tableBodyMissing", "Table body could not be found."),
            );
            return;
          }

          if (achievementsDataObj.error) {
            setAchievementsHeaderVisible(false);
            markConfigUiSelectionApplied(selectedConfig, requestSeq);
            alert(achievementsDataObj.error);
            return;
          }

          if (!Array.isArray(achievementsDataObj.achievements)) {
            setAchievementsHeaderVisible(false);
            if (achievementsDataObj.achievements == null) {
              await showEmptyAchievementStats(selectedConfig);
              if (!isStaleSelection()) {
                markConfigUiSelectionApplied(selectedConfig, requestSeq);
              }
              return;
            }
            markConfigUiSelectionApplied(selectedConfig, requestSeq);
            console.warn(
              "Achievements payload is not an array; skipping table render.",
            );
            return;
          }

          await buildMainAchievementsTable(selectedConfig, effectiveLanguage, {
            skipPlatinumCheck: true,
          });
          if (isStaleSelection()) return;

          const statsArray = achievementsDataObj.achievements.map((a) => {
            const saved = savedAchievementsObj?.achievements?.[a.name];
            return { ...a, earned: !!saved?.earned };
          });
          updateAchievementStats(statsArray);
          const achStatsEl = document.getElementById("achStats");
          if (achStatsEl) achStatsEl.style.display = "block";
          updateMuteProgressUI().catch(() => {});
          markConfigUiSelectionApplied(selectedConfig, requestSeq);
          window.dispatchEvent(
            new CustomEvent("app-navigation:table-ready", {
              detail: { configName: selectedConfig },
            }),
          );
        });
      });
