
      const scaleSlider = document.getElementById("scaleSlider");
      const scaleValue = document.getElementById("scaleValue");

      function updateScaleLabel() {
        const value = parseFloat(scaleSlider.value);
        scaleValue.textContent = `${Math.round(value * 100)}%`;
        const min = Number(scaleSlider.min || 0);
        const max = Number(scaleSlider.max === "" ? 100 : scaleSlider.max);
        const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
        scaleSlider.style.removeProperty("background");
        scaleSlider.style.setProperty("--ds-range-pct", `${pct.toFixed(2)}%`);
      }
      scaleSlider.addEventListener("input", () => {
        updateScaleLabel();
        window.api.savePreferences({ mainNotificationScale: scaleSlider.value });
      });
      updateScaleLabel();

      window.addEventListener("DOMContentLoaded", () => {
        const minimizeBtn = document.getElementById("minimizeBtn");
        const maximizeBtn = document.getElementById("maximizeBtn");
        const closeBtn = document.getElementById("closeBtn");
        const configModal = document.getElementById("configModal");
        if (configModal && configModal.parentElement !== document.body) {
          document.body.appendChild(configModal);
        }

        document
          .getElementById("closeConfigModal")
          .addEventListener("click", () => {
            const modal = document.getElementById("configModal");
            modal.classList.add("hidden");
            modal.setAttribute("aria-hidden", "true");
            modal.inert = true;
            document.body.classList.remove("modal-open");
            if (window.__dashboardOpen) {
              const dashboard = document.getElementById("dashboardOverlay");
              if (dashboard) setElementModalInert(dashboard, false);
              setBackgroundInert(true);
              [
                "dashboardCreateNewConfigBtn",
                "dashboardCollectionsHomeCreate",
                "closeDashboard",
              ]
                .map((id) => document.getElementById(id))
                .find((element) => element?.getClientRects().length)
                ?.focus({ preventScroll: true });
            } else {
              setBackgroundInert(false);
            }
            resetConfigForm();
          });
      });

      const platformSelect = document.getElementById("platformSelect");
      const steamAppIdInput = document.getElementById("steamAppIdInput");
      const steamAppIdRow = document.getElementById("steamAppIdRow");
      const lookupSteamIdBtn = document.getElementById("lookupSteamIdBtn");

      function toggleSteamAppIdRow(shouldShow) {
        if (!steamAppIdRow) return;
        steamAppIdRow.style.display = shouldShow ? "flex" : "none";
        if (!shouldShow && steamAppIdInput) {
          steamAppIdInput.value = "";
        }
      }

      async function lookupSteamAppId(manualTrigger = false) {
        if (!steamAppIdInput) return;
        const appidInput = document.getElementById("appid");
        const appIdValue = appidInput?.value.trim();
        if (!appIdValue) {
          if (manualTrigger) {
            showNotification(
              tUi("notify.enterAppId", "Enter the AppID."),
              "#FFC107",
            );
          }
          return;
        }
        try {
          const mapped = await window.api.getSteamLookupAppId(appIdValue);
          if (mapped) {
            steamAppIdInput.value = mapped;
            if (manualTrigger) {
              showNotification(
                tUiFmt(
                  "notify.steamAppIdFound",
                  { appid: mapped },
                  `Steam AppID found: ${mapped}`,
                ),
                "#4CAF50",
              );
            }
            console.info("[platform] steam-id-resolved", {
              appid: appIdValue,
              steamAppId: mapped,
              manual: manualTrigger,
            });
          } else if (manualTrigger) {
            showNotification(
              tUi(
                "notify.steamAppIdNotFound",
                "No mapping found. Enter Steam AppID manually.",
              ),
              "#FFC107",
            );
          }
          if (!mapped) {
            console.warn(tUi("log.platformSteamIdMiss", "steam-id-miss"), {
              appid: appIdValue,
              manual: manualTrigger,
            });
          }
        } catch (err) {
          if (manualTrigger) {
            showNotification(
              tUi("notify.steamAppIdLookupFailed", "Lookup Steam ID failed."),
              "#f44336",
            );
          }
          console.error(
            tUi("log.platformSteamIdLookupError", "steam-id-lookup-error"),
            {
              appid: appIdValue,
              error: err?.message || String(err),
            },
          );
        }
      }

      if (platformSelect) {
        platformSelect.addEventListener("change", async (event) => {
          const nextValue = (event.target.value || "").toLowerCase();
          const showSteamField = nextValue === "uplay";
          toggleSteamAppIdRow(showSteamField);
          if (
            showSteamField &&
            steamAppIdInput &&
            !steamAppIdInput.value.trim()
          ) {
            await lookupSteamAppId(false);
          }
        });
      }

      if (lookupSteamIdBtn) {
        lookupSteamIdBtn.addEventListener("click", async (e) => {
          e.preventDefault();
          await lookupSteamAppId(true);
        });
      }

      let editingConfigName = null;
      let executableSearchRunning = false;
      function executableSearchMessage(result) {
        const status = result?.status || "error";
        showNotification(tUi(`executableFinder.${status}`, status), status === "found" || status === "complete" ? "#4CAF50" : "#ff9800");
      }
      window.findExecutableForConfig = async (name) => {
        showNotification(tUi("executableFinder.searching", "Searching…"), "#2196F3");
        const result = await window.api.findGameExecutable({ name, persist: true });
        executableSearchMessage(result);
        return result;
      };
      document.getElementById("findExecutableBtn").addEventListener("click", async (event) => {
        const button = event.currentTarget;
        if (button.dataset.searching === "true") { await window.api.cancelExecutableSearch(); return; }
        if (document.getElementById("executablePath").value.trim()) return;
        button.dataset.searching = "true"; button.setAttribute("aria-busy", "true");
        button.title = tUi("cancel", "Cancel"); button.setAttribute("aria-label", button.title);
        showNotification(tUi("executableFinder.searching", "Searching…"), "#2196F3");
        const requestIdentity = { name: document.getElementById("configName").value, appid: document.getElementById("appid").value, editing: editingConfigName };
        const requestArguments = document.getElementById("exeArgs").value;
        try {
          const result = await window.api.findGameExecutable({ name: editingConfigName || undefined, persist: false,
            draft: { name: document.getElementById("configName").value, appid: document.getElementById("appid").value,
              platform: platformSelect?.value || "steam", save_path: document.getElementById("savePath").value,
              process_name: document.getElementById("processName").value, executable: "",
              arguments: document.getElementById("exeArgs").value } });
          if (result?.status === "found") {
            const c = result.candidate, input = document.getElementById("executablePath");
            if (requestIdentity.name !== document.getElementById("configName").value || requestIdentity.appid !== document.getElementById("appid").value || requestIdentity.editing !== editingConfigName || input.value.trim()) return;
            input.value = c.executable; input.dataset.shortcutPath = "";
            input.dataset.workingDirectory = c.working_directory || "";
            if (c.ownsArguments && document.getElementById("exeArgs").value === requestArguments) document.getElementById("exeArgs").value = c.arguments || "";
            appendProcessNameFieldValue(c.process_name);
          }
          executableSearchMessage(result);
        } catch { executableSearchMessage({ status: "error" }); }
        finally { delete button.dataset.searching; button.removeAttribute("aria-busy"); button.title = tUi("executableFinder.menu", "Find Executable"); button.setAttribute("aria-label", button.title); button.disabled = !!document.getElementById("executablePath").value.trim(); }
      });
      document.getElementById("executablePath").addEventListener("input", () => {
        document.getElementById("findExecutableBtn").disabled = !!document.getElementById("executablePath").value.trim();
      });
      let executableSearchRailId = "";
      let executableSearchLastProgress = {};
      let executableSearchCancelling = false;
      function updateExecutableSearchRail(progress, finished = false) {
        const checked = Number(progress.checked) || 0, total = Number(progress.total) || 0;
        const resultStatus = finished ? progress.status || "error" : "searching";
        const status = !finished ? "running" : resultStatus === "complete" ? Number(progress.errors) > 0 ? "partial" : "success" : resultStatus === "cancelled" ? "partial" : "failed";
        applyGenerationProgressState({
          id: executableSearchRailId, kind: "executable-search", status, resultStatus,
          cancelling: !finished && executableSearchCancelling,
          current: checked, total, itemName: finished ? "" : progress.name || "",
          percent: finished && resultStatus === "complete" ? 100 : total > 0 ? checked / total * 100 : 0,
        }, { replace: true, autoHide: finished });
      }
      document.getElementById("generationProgressCancelExecutableBtn").addEventListener("click", async () => {
        if (!executableSearchRunning || executableSearchCancelling) return;
        executableSearchCancelling = true;
        updateExecutableSearchRail(executableSearchLastProgress);
        try { await window.api.cancelExecutableSearch(); }
        catch {
          if (!executableSearchRunning) return;
          executableSearchCancelling = false;
          updateExecutableSearchRail(executableSearchLastProgress);
          executableSearchMessage({ status: "error" });
        }
      });
      let executableSearchResultsQueue = Promise.resolve();
      function showExecutableSearchResults(result) {
        executableSearchResultsQueue = executableSearchResultsQueue.catch(() => {}).then(async () => {
          // A completed search must not dismiss a confirmation the user is
          // already answering elsewhere in the application.
          while (confirmResolve) await new Promise(resolve => setTimeout(resolve, 150));
          const summary = Number.isFinite(result.checked) ? tUiFmt("executableFinder.summary", {
            checked: result.checked || 0, updated: result.updated || 0, ambiguous: result.ambiguous || 0, missing: result.missing || 0, errors: result.errors || 0,
          }, "Checked: {checked}. Updated: {updated}. Ambiguous: {ambiguous}. Not found: {missing}. Errors: {errors}.") : "";
          const sections = [];
          if (result.ambiguousConfigs?.length) sections.push(`${tUi("executableFinder.ambiguousConfigs", "Configs with multiple candidates")}\n${result.ambiguousConfigs.map(name => `• ${name}`).join("\n")}`);
          if (result.errorConfigs?.length) sections.push(`${tUi("executableFinder.errorConfigs", "Configs with errors")}\n${result.errorConfigs.map(item => `• ${item.name}${item.code ? ` (${item.code})` : ""}`).join("\n")}`);
          if (result.errorCode) sections.push(`${tUi("executableFinder.error", "Executable search failed.")} (${result.errorCode})`);
          await showAppConfirm({
            title: tUi("executableFinder.all", "Find all games executables"),
            message: tUi(`executableFinder.${result.status || "error"}`, "Executable search failed."),
            detail: summary, notes: sections.join("\n\n"), hideCancel: true,
          });
        });
        return executableSearchResultsQueue;
      }
      window.api.onExecutableSearchProgress((p) => {
        if (!executableSearchRunning || p.mode !== "all" || p.done) return;
        executableSearchLastProgress = p;
        updateExecutableSearchRail(p);
      });
      document.getElementById("findAllExecutablesBtn").addEventListener("click", async (event) => {
        if (executableSearchRunning) return;
        const button = event.currentTarget;
        executableSearchRunning = true; button.disabled = true;
        button.setAttribute("aria-busy", "true");
        executableSearchCancelling = false;
        executableSearchRailId = `executable-search:${Date.now()}:${++generationProgressSequence}`;
        executableSearchLastProgress = {};
        updateExecutableSearchRail({});
        let result;
        try {
          result = await window.api.findAllGameExecutables();
        } catch { result = { ...executableSearchLastProgress, status: "error", errors: (Number(executableSearchLastProgress.errors) || 0) + 1 }; }
        finally { executableSearchRunning = false; executableSearchCancelling = false; button.disabled = false; button.removeAttribute("aria-busy"); }
        result ||= { status: "error" };
        updateExecutableSearchRail(result, true);
        await showExecutableSearchResults(result);
      });
      let pendingSchemaRefresh = null;

      function resetConfigForm() {
        const form = document.getElementById("new-config-form");
        const button = document.getElementById("createNewConfigBtn");
        const regenBtn = document.getElementById("regenSchemaBtn");
        document.getElementById("configName").value = "";
        document.getElementById("appid").value = "";
        document.getElementById("configPath").value = "";
        document.getElementById("savePath").value = "";
        const executablePathInput = document.getElementById("executablePath");
        executablePathInput.value = "";
        document.getElementById("findExecutableBtn").disabled = false;
        executablePathInput.dataset.shortcutPath = "";
        executablePathInput.dataset.workingDirectory = "";
        document.getElementById("exeArgs").value = "";
        document.getElementById("processName").value = "";
        if (platformSelect) {
          platformSelect.value = "auto";
          platformSelect.disabled = false;
          platformSelect.title = "";
        }
        toggleSteamAppIdRow(false);
        if (steamAppIdInput) {
          steamAppIdInput.value = "";
        }

        editingConfigName = null;
        if (regenBtn) regenBtn.style.display = "none";

        if (!form.classList.contains("hidden")) {
          form.classList.add("hidden");
        }

        button.innerHTML = `${tUi(
          "ui.config.createNewBtn",
          "Create New Config",
        )} <span class="arrow-icon">▼</span>`;
        document.getElementById("configFormTitle").textContent = tUi(
          "ui.config.formCreateTitle",
          "Create New Config",
        );
      }

      function openCreateConfigModal() {
        resetConfigForm();
        const modal = document.getElementById("configModal");
        const dashboard = document.getElementById("dashboardOverlay");
        if (window.__dashboardOpen && dashboard) {
          setElementModalInert(dashboard, true);
        }
        modal.inert = false;
        modal.classList.remove("hidden");
        modal.setAttribute("aria-hidden", "false");
        document.body.classList.add("modal-open");
        document.getElementById("new-config-form").classList.remove("hidden");
        document.getElementById("configFormTitle").textContent = tUi(
          "ui.config.formCreateTitle",
          "Create New Config",
        );
        requestAnimationFrame(() => {
          document.getElementById("configName")?.focus({ preventScroll: true });
        });
      }

      document
        .getElementById("createNewConfigBtn")
        .addEventListener("click", openCreateConfigModal);
      document
        .getElementById("dashboardCreateNewConfigBtn")
        ?.addEventListener("click", openCreateConfigModal);

      async function openEditConfigModalByName(configName) {
        if (!configName) return;
        const dashboard = document.getElementById("dashboardOverlay");
        try {
          // if (window.__dashboardOpen) {
          //   window.closeDashboard?.();
          // }
          const currentConfig = await window.api.getConfigByName(configName);

          if (!currentConfig) {
            alert(tUi("alert.configNotFound", "Config not found!"));
            return;
          }

          if (window.__dashboardOpen && dashboard) {
            setElementModalInert(dashboard, true);
          }

          document.getElementById("configName").value = currentConfig.name;
          document.getElementById("appid").value = currentConfig.appid;
          document.getElementById("configPath").value =
            currentConfig.config_path;
          document.getElementById("savePath").value = currentConfig.save_path;
          const executablePathInput = document.getElementById("executablePath");
          executablePathInput.value = currentConfig.executable || "";
          document.getElementById("findExecutableBtn").disabled = !!executablePathInput.value.trim();
          executablePathInput.dataset.shortcutPath =
            currentConfig.shortcut_path || "";
          executablePathInput.dataset.workingDirectory =
            currentConfig.working_directory || "";
          document.getElementById("exeArgs").value =
            currentConfig.arguments || "";
          document.getElementById("processName").value =
            serializeProcessNameFieldValue(currentConfig.process_name);
          const currentPlatform = (
            currentConfig.platform || "auto"
          ).toLowerCase();
          if (platformSelect) {
            platformSelect.value = [
              "steam",
              "steam-official",
              "uplay",
              "ubisoft-official",
              "ea-official",
              "epic",
              "epic-official",
              "gog",
              "gog-official",
              "xbox-pc",
              "retroachievements",
              "ps3recomp", "ps4recomp",
              "pcports",
              "x360recomp",
              "xenia",
              "rpcs3",
              "shadps4",
              "kytyps5",
              "markerpatch",
              "madnesspatch",
              "xlivelessness",
            ].includes(currentPlatform)
              ? currentPlatform
              : "auto";
            platformSelect.disabled = true;
            platformSelect.title = tUi(
              "tooltip.platformLocked",
              "Platform is locked for existing configs. Create a new config to change it.",
            );
            toggleSteamAppIdRow(platformSelect.value === "uplay");
          }
          if (steamAppIdInput) {
            steamAppIdInput.value = currentConfig.steamAppId || "";
          }

          editingConfigName = currentConfig.name;
          const regenBtn = document.getElementById("regenSchemaBtn");
          if (regenBtn) regenBtn.style.display = "inline-block";
          const form = document.getElementById("new-config-form");
          if (form.style.display !== "block") {
            const modal = document.getElementById("configModal");
            modal.classList.remove("hidden");
            modal.inert = false;
            modal.setAttribute("aria-hidden", "false");
            document.body.classList.add("modal-open");
          }
          const button = document.getElementById("createNewConfigBtn");

          form.classList.remove("hidden");
          button.innerHTML = `${tUi(
            "ui.config.editing",
            "Editing...",
          )} <span class="arrow-icon rotate-up">▼</span>`;
          document.getElementById("configFormTitle").textContent = tUi(
            "ui.config.formEditTitle",
            "Edit Config",
          );
          requestAnimationFrame(() => {
            document
              .getElementById("configName")
              ?.focus({ preventScroll: true });
          });
        } catch (err) {
          console.error(tUi("log.editError", "Edit error:"), err);
          alert(
            tUi(
              "alert.configLoadFailed",
              "Something went wrong loading the config.",
            ),
          );
        }
      }
      window.openEditConfigModalByName = openEditConfigModalByName;

      document
        .getElementById("editConfigBtn")
        .addEventListener("click", async () => {
          const configName = document.getElementById("configList").value;
          if (!configName) return;
          await openEditConfigModalByName(configName);
        });

      document
        .getElementById("selectConfigFolder")
        .addEventListener("click", async () => {
          const selectedPath = await window.api.selectFolder();
          if (selectedPath) {
            document.getElementById("configPath").value = selectedPath;
          }
        });

      document
        .getElementById("selectSaveFolder")
        .addEventListener("click", async () => {
          const selectedPath = await window.api.selectFolder();
          if (selectedPath) {
            document.getElementById("savePath").value = selectedPath;
          }
        });

      document.getElementById("saveBtn").addEventListener("click", async () => {
        const rawConfigName = String(
          document.getElementById("configName").value || "",
        ).trim();
        const appid = document.getElementById("appid").value;
        const configPath = document.getElementById("configPath").value;
        const savePath = document.getElementById("savePath").value;
        const executablePathInput = document.getElementById("executablePath");
        const executable = executablePathInput.value;
        const shortcutPath = executablePathInput.dataset.shortcutPath || "";
        const workingDirectory =
          executablePathInput.dataset.workingDirectory || "";
        const launchArguments = document.getElementById("exeArgs").value;
        const processName = document.getElementById("processName").value;
        const selectedPlatform = platformSelect?.value?.toLowerCase() || "auto";
        const steamAppId = steamAppIdInput?.value.trim() || "";

        if (!rawConfigName || !appid) {
          const notif = document.createElement("div");
          notif.textContent = tUi(
            "alert.nameAppIdRequired",
            "Name and AppID are required!",
          );
          notif.style.position = "fixed";
          notif.style.top = "100px";
          notif.style.left = "50%";
          notif.style.transform = "translateX(-50%)";
          notif.style.backgroundColor = "#f44336";
          notif.style.color = "white";
          notif.style.padding = "10px 20px";
          notif.style.borderRadius = "5px";
          notif.style.boxShadow = "0px 2px 8px rgba(0,0,0,0.3)";
          notif.style.zIndex = 9999;
          notif.style.fontWeight = "bold";
          notif.style.fontFamily = "sans-serif";

          document.body.appendChild(notif);
          setTimeout(() => notif.remove(), 3000);
          return;
        }

        const configName = sanitizeConfigName(rawConfigName);

        try {
          const check = await window.api.isAppIdBlacklisted({
            appid,
            platform: selectedPlatform,
          });
          if (check?.blacklisted) {
            showNotification(
              tUiFmt(
                "alert.appidBlacklisted",
                { appid: check.appid },
                `${check.appid} is on Blacklist. Please remove it to continue.`,
              ),
              "#f44336",
            );
            return;
          }
        } catch (err) {
          console.error(
            tUi("log.blacklistCheckFailed", "Blacklist check failed:"),
            err,
          );
        }

        const config = {
          name: configName,
          appid: appid,
          config_path: configPath || null,
          save_path: savePath || null,
          executable: executable || null,
          arguments: launchArguments || "",
          process_name: processName || "",
          shortcut_path: shortcutPath || null,
          working_directory: workingDirectory || null,
        };
        if (selectedPlatform && selectedPlatform !== "auto") {
          config.platform = selectedPlatform;
        }
        if (steamAppId) {
          config.steamAppId = steamAppId;
        }

        const result =
          editingConfigName && editingConfigName !== configName
            ? await window.api.renameAndSaveConfig(editingConfigName, config)
            : await window.api.saveConfig(config);

        showNotification(
          result.message,
          result.success ? "#4CAF50" : "#f44336",
        );

        if (result.success) {
          const cacheOldName =
            editingConfigName && editingConfigName !== configName
              ? editingConfigName
              : null;
          window.__clearDashboardCachesFor?.(configName);
          if (cacheOldName) {
            window.__clearDashboardCachesFor?.(cacheOldName);
          }
          editingConfigName = null;
          document.getElementById("createNewConfigBtn").innerText = tUi(
            "ui.config.createNewBtn",
            "Create New Config",
          );
          if (typeof window.api?.loadConfigs === "function") {
            const modal = document.getElementById("configModal");
            if (modal) {
              modal.classList.add("hidden");
              modal.setAttribute("aria-hidden", "true");
              modal.inert = true;
            }
            document.body.classList.remove("modal-open");
            resetConfigForm();
            try {
              const cfgs = await window.api.loadConfigs();
              const normalized = typeof normalizeConfigList === "function" ? normalizeConfigList(cfgs) : cfgs;
              if (typeof renderConfigs === "function") renderConfigs(normalized);
              if (typeof reloadConfigsDropdown === "function") await reloadConfigsDropdown(true);
              if (window.__dashboardOpen && typeof buildDashboard === "function") {
                await buildDashboard();
              } else {
                window.__dashboardNeedsRebuild = true;
              }
            } catch {
              window.__dashboardNeedsRebuild = true;
            }
            window.dispatchEvent(new CustomEvent("novium:quickstart-progress", { detail: { step: "games" } }));
          } else {
            localStorage.setItem("configSavedMessage", result.message);
            localStorage.setItem(
              "configSavedSuccess",
              result.success ? "true" : "false",
            );
            window.location.reload();
          }
        }
      });

      // ---- Quick Fill (Steam Store / SteamDB URL or .exe path / drag-and-drop) ----
      (function initConfigQuickFill() {
        const input = document.getElementById("configQuickFillInput");
        const bar = document.getElementById("configQuickFillBar");
        const hint = document.getElementById("configQuickFillHint");
        const modal = document.getElementById("configModal");
        if (!input || !bar) return;
        const qfAc = new AbortController();
        window.addEventListener("pagehide", () => qfAc.abort(), { once: true });

        const applyQuickFillText = (raw) => {
          const text = String(raw || "").trim().replace(/^["']|["']$/g, "");
          if (!text) return;
          const steamMatch = text.match(/(?:store\.steampowered\.com|steamdb\.info)\/app\/(\d+)(?:\/([^/?#]+))?/i);
          if (steamMatch) {
            const appidEl = document.getElementById("appid");
            const nameEl = document.getElementById("configName");
            if (appidEl) appidEl.value = steamMatch[1];
            const slug = steamMatch[2] ? decodeURIComponent(steamMatch[2]).replace(/[_-]+/g, " ").trim() : "";
            if (slug && nameEl && !nameEl.value.trim()) {
              nameEl.value = slug;
            }
            if (hint) hint.textContent = `Filled AppID ${steamMatch[1]}${slug ? ` and name "${slug}"` : ""} from Steam URL.`;
            return;
          }
          if (/\.exe$/i.test(text) && (text.includes("\\") || text.includes("/"))) {
            const exeEl = document.getElementById("executablePath");
            const procEl = document.getElementById("processName");
            const nameEl = document.getElementById("configName");
            const findBtn = document.getElementById("findExecutableBtn");
            const norm = text.replace(/\//g, "\\");
            const parts = norm.split("\\").filter(Boolean);
            const exeName = parts[parts.length - 1] || "";
            const parentFolder = parts.length >= 2 ? parts[parts.length - 2] : "";
            if (exeEl) {
              exeEl.value = norm;
              exeEl.dispatchEvent(new Event("input", { bubbles: true }));
            }
            if (findBtn) findBtn.disabled = true;
            if (procEl && !procEl.value.trim() && exeName) procEl.value = exeName;
            if (nameEl && !nameEl.value.trim() && parentFolder) nameEl.value = parentFolder;
            if (hint) hint.textContent = `Filled executable "${exeName}"${parentFolder ? ` (${parentFolder})` : ""}.`;
          }
        };

        input.addEventListener("input", () => applyQuickFillText(input.value), { signal: qfAc.signal });
        input.addEventListener("paste", (evt) => {
          const pasted = evt.clipboardData?.getData("text/plain");
          if (pasted) setTimeout(() => applyQuickFillText(pasted), 0);
        }, { signal: qfAc.signal });

        const dropTargets = [bar, modal].filter(Boolean);
        for (const target of dropTargets) {
          target.addEventListener("dragover", (evt) => {
            evt.preventDefault();
            bar.classList.add("is-drag-over");
          }, { signal: qfAc.signal });
          target.addEventListener("dragleave", () => {
            bar.classList.remove("is-drag-over");
          }, { signal: qfAc.signal });
          target.addEventListener("drop", (evt) => {
            evt.preventDefault();
            bar.classList.remove("is-drag-over");
            const file = evt.dataTransfer?.files?.[0];
            const droppedPath = file?.path || evt.dataTransfer?.getData("text/plain") || "";
            if (droppedPath) {
              input.value = droppedPath;
              applyQuickFillText(droppedPath);
            }
          }, { signal: qfAc.signal });
        }
      })();

      const regenSchemaBtn = document.getElementById("regenSchemaBtn");
      if (regenSchemaBtn) {
        regenSchemaBtn.addEventListener("click", async () => {
          const rawConfigName = String(
            document.getElementById("configName").value || "",
          ).trim();
          const appid = document.getElementById("appid").value;
          const selectedPlatform =
            platformSelect?.value?.toLowerCase() || "auto";

          if (!rawConfigName || !appid) {
            showNotification(
              tUi("alert.nameAppIdRequired", "Name and AppID are required!"),
              "#f44336",
            );
            return;
          }
          const configName = sanitizeConfigName(rawConfigName);
          if (editingConfigName && editingConfigName !== configName) {
            showNotification(
              tUi(
                "alert.saveRenamedConfigFirst",
                "Save the renamed config before regenerating the schema.",
              ),
              "#FFC107",
            );
            return;
          }

          try {
            const check = await window.api.isAppIdBlacklisted({
              appid,
              platform: selectedPlatform,
            });
            if (check?.blacklisted) {
              showNotification(
                tUiFmt(
                  "alert.appidBlacklisted",
                  { appid: check.appid },
                  `${check.appid} is on Blacklist. Please remove it to continue.`,
                ),
                "#f44336",
              );
              return;
            }
          } catch (err) {
            console.error(
              tUi("log.blacklistCheckFailed", "Blacklist check failed:"),
              err,
            );
          }

          try {
            pendingSchemaRefresh = {
              appid: String(appid).trim(),
              name: editingConfigName || configName,
            };
            document.getElementById("closeConfigModal")?.click();

            const result = await window.api.regenerateSchema({
              name: editingConfigName || configName,
              appid,
              platform: selectedPlatform,
            });
            showNotification(
              result?.message ||
                tUi(
                  "notify.schemaRegenerateFinished",
                  "Schema regeneration finished.",
                ),
              result?.success ? "#4CAF50" : "#f44336",
            );
            if (result?.config_path) {
              document.getElementById("configPath").value = result.config_path;
            }
            if (result?.success) {
              const targetName = editingConfigName || configName;
              const lang = getCurrentAchievementLanguage();
              const list = document.getElementById("configList");
              if (list) {
                list.value = targetName;
                list.dispatchEvent(new Event("change", { bubbles: true }));
              } else {
                const preset =
                  document.getElementById("presetDropdown")?.value || "default";
                const position =
                  document.getElementById("positionDropdown")?.value ||
                  "center-bottom";
                window.api.updateConfig({
                  configName: targetName,
                  preset,
                  position,
                });
              }
              try {
                await buildMainAchievementsTable(targetName, lang);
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
          } catch (err) {
            console.error(
              tUi("log.schemaRegenerateFailed", "Regenerate schema failed:"),
              err,
            );
            showNotification(
              tUi(
                "alert.schemaRegenerateFailed",
                "Failed to regenerate schema.",
              ),
              "#f44336",
            );
          }
        });
      }

      if (typeof window.__schemaReadyUnsub === "function") {
        try {
          window.__schemaReadyUnsub();
        } catch {}
      }
      window.__schemaReadyUnsub = window.api.onSchemaReady(async (data) => {
        if (!pendingSchemaRefresh) return;
        const appidMatch =
          data?.appid &&
          pendingSchemaRefresh.appid &&
          String(data.appid) === pendingSchemaRefresh.appid;
        const nameMatch =
          data?.name &&
          pendingSchemaRefresh.name &&
          String(data.name) === pendingSchemaRefresh.name;
        if (!(appidMatch || nameMatch)) return;
        const targetName = pendingSchemaRefresh.name;
        pendingSchemaRefresh = null;

        try {
          if (typeof reloadConfigsDropdown === "function") {
            await reloadConfigsDropdown(true);
          }
        } catch (err) {
          console.error(
            tUi(
              "log.reloadConfigsAfterSchemaFailed",
              "Reload configs after schema failed:",
            ),
            err,
          );
        }

        const lang = getCurrentAchievementLanguage();
        const selected =
          typeof window.selectConfigInDropdown === "function"
            ? window.selectConfigInDropdown(targetName)
            : false;
        if (selected) {
          try {
            await buildMainAchievementsTable(targetName, lang);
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
      });

      function setOptionsPanelExpanded(expanded) {
        const container = document.getElementById("buttonContainer");
        const columns = document.getElementById("configColumns");
        const toggle = document.getElementById("toggleBtn");
        if (!container || !columns || !toggle) return;
        if (!expanded && columns.contains(document.activeElement)) {
          toggle.focus({ preventScroll: true });
        }
        columns.hidden = !expanded;
        container.classList.toggle("ms-collapsed", !expanded);
        toggle.setAttribute("aria-expanded", String(!!expanded));
        const titleKey = expanded
          ? "ui.toggle.hideOptions"
          : "ui.toggle.showOptions";
        const fallbackTitle = expanded ? "Hide Options" : "Show Options";
        toggle.title =
          window.i18nUi?.getString?.(titleKey, fallbackTitle) || fallbackTitle;
      }

      document.getElementById("toggleBtn").addEventListener("click", () => {
        setOptionsPanelExpanded(
          document.getElementById("configColumns")?.hidden,
        );
      });
      setOptionsPanelExpanded(false);

      document
        .getElementById("executablePath")
        .addEventListener("input", function () {
          this.dataset.shortcutPath = "";
          this.dataset.workingDirectory = "";
        });

      document
        .getElementById("selectExecutable")
        .addEventListener("click", async () => {
          const executablePathInput = document.getElementById("executablePath");
          const selectedExe = await window.api.selectExecutable(
            executablePathInput.value,
          );
          if (selectedExe) {
            const details =
              typeof selectedExe === "string"
                ? { executable: selectedExe, isShortcut: false }
                : selectedExe;
            if (details.shortcutReadFailed) {
              showNotification(
                tUi(
                  "alert.shortcutReadFailed",
                  "Unable to read the selected Windows shortcut.",
                ),
                "#f44336",
              );
              return;
            }
            executablePathInput.value = details.executable || "";
            document.getElementById("findExecutableBtn").disabled = !!executablePathInput.value.trim();
            executablePathInput.dataset.shortcutPath =
              details.shortcutPath || "";
            executablePathInput.dataset.workingDirectory =
              details.workingDirectory || "";
            if (details.isShortcut) {
              document.getElementById("exeArgs").value =
                details.arguments || "";
            }
            // Launch scripts are not game processes. Add a selected EXE while
            // retaining every process already used for playtime/auto-selection.
            appendProcessNameFieldValue(details.processName ?? details.executable);
          }
        });

      document.getElementById("playBtn").addEventListener("click", async () => {
        const name = document.getElementById("configList")?.value;
        if (!name) return;
        const config = await window.api.getConfigByName(name);
        if (!config?.executable) return;
        const appid = config?.appid ? String(config.appid) : "";
        if (appid && isAppIdInBlacklist(appid, config?.platform || null)) {
          updateMainPlayButtonState(config);
          return;
        }
        const args = config.arguments || "";
        await window.api.launchExecutable({
          configName: name,
          executable: config.executable,
          arguments: args,
          workingDirectory: config.working_directory || "",
        });
      });
