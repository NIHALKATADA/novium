
      const notificationQueue = [];
      const activeToasts = new Map();
      const toastCoalesceUntil = new Map();
      let toastRegion = null;
      let generationProgressState = null;
      // Manual searches have independent state and hide timers so they can
      // share the rail without replacing a schema/import job in progress.
      let executableSearchRailState = null;
      const bootBackgroundProgressStates = new Map();
      const generationProgressHideTimers = new Map();
      let generationProgressSequence = 0;
      window.__generationProgressActive = false;

      function clampGenerationProgressPercent(value, fallback = 0) {
        const n = Number(value);
        if (!Number.isFinite(n)) return fallback;
        if (n <= 0) return 0;
        if (n >= 100) return 100;
        return Math.round(n);
      }

      function getGenerationProgressTitle(state) {
        if (state?.kind === "executable-search") {
          return tUi("executableFinder.all", "Find all games executables");
        }
        if (state?.kind === "epic-official-import") {
          return tUi(
            "settings.epicOfficialAccount.importLibrary",
            "Import Library",
          );
        }
        if (state?.kind === "profile-backup-export") {
          return tUi("settings.backup.exportTitle", "Export Profile Backup");
        }
        if (state?.kind === "profile-backup-import") {
          return tUi("settings.backup.restoreTitle", "Restore Profile Backup");
        }
        if (state?.kind === "boot-background") {
          return (
            state?.title ||
            tUi("main.boot.progress.title", "Starting Background Services")
          );
        }
        if (state?.kind === "app-update") {
          return tUi("main.update.progress.title", "Downloading Update");
        }
        if (state?.kind === "schema-regenerate") {
          return tUi(
            "main.generation.progress.regenerateSchema",
            "Regenerating Schema",
          );
        }
        if (state?.scope === "single") {
          return tUi(
            "main.generation.progress.generateSingle",
            "Generating Config",
          );
        }
        return tUi(
          "main.generation.progress.generateBatch",
          "Generating Configs",
        );
      }

      function getGenerationProgressPhaseLabel(
        phase,
        detail = "",
        state = null,
      ) {
        if (state?.kind === "executable-search") {
          return tUi(`executableFinder.${state.resultStatus || "searching"}`, "Searching…");
        }
        if (state?.kind === "epic-official-import") {
          if (state?.status === "partial") {
            return tUiFmt(
              "settings.epicOfficialAccount.importPartial",
              { count: Number(state?.failed) || 0 },
              "Epic library import completed with errors ({count}).",
            );
          }
          if (state?.status === "failed") {
            return tUi(
              "settings.epicOfficialAccount.importFailed",
              "Epic library import failed.",
            );
          }
          if (state?.status === "success") {
            return tUi(
              "settings.epicOfficialAccount.importSuccess",
              "Epic library imported.",
            );
          }
          switch (String(phase || "")) {
            case "fetchingLibrary":
              return tUi(
                "main.generation.progress.epicFetchingLibrary",
                "Fetching Epic library",
              );
            case "checkingGame":
              return tUi(
                "main.generation.progress.fetchEpic",
                "Fetching Epic achievements",
              );
            case "seedingCache":
              return tUi(
                "main.generation.progress.epicSeedingCache",
                "Updating Epic achievement cache",
              );
            default:
              return tUi(
                "settings.epicOfficialAccount.importLibrary",
                "Import Library",
              );
          }
        }
        if (String(phase || "").toLowerCase() === "waitingschemaparse") {
          return tUi("main.generation.progress.waitingSchemaParse", "Waiting for schema generator");
        }
        if (detail) return detail;
        if (
          state?.kind === "profile-backup-export" ||
          state?.kind === "profile-backup-import"
        ) {
          switch (String(phase || "")) {
            case "checking":
              return tUi("settings.backup.inspecting", "Checking backup…");
            case "extracting":
              return tUi(
                "settings.backup.restoring",
                "Preparing restore and restarting…",
              );
            case "completed":
              return tUi("main.generation.progress.completed", "Completed");
            case "failed":
              return tUi("main.generation.progress.failed", "Failed");
            case "preparing":
            case "scanning":
            case "hashing":
            case "compressing":
            case "finalizing":
            default:
              return state?.kind === "profile-backup-import"
                ? tUi(
                    "settings.backup.restoring",
                    "Preparing restore and restarting…",
                  )
                : tUi("settings.backup.exporting", "Creating backup…");
          }
        }
        if (state?.kind === "boot-background") {
          switch (String(phase || "")) {
            case "waitingForUi":
              return tUi("main.boot.progress.waitingForUi", "Waiting for UI");
            case "indexingConfigs":
              return tUi(
                "main.boot.progress.indexingConfigs",
                "Indexing configs",
              );
            case "attachingWatchers":
              return tUi(
                "main.boot.progress.attachingWatchers",
                "Attaching folder watchers",
              );
            case "preparingGenerators":
              return tUi(
                "main.boot.progress.preparingGenerators",
                "Preparing game data",
              );
            case "scanningFolders":
              return tUi(
                "main.boot.progress.scanningFolders",
                "Scanning watched folders",
              );
            case "loadingCache":
              return tUi(
                "main.boot.progress.loadingCache",
                "Loading achievement cache",
              );
            case "scanningLumaplay":
              return tUi(
                "main.boot.progress.scanningLumaplay",
                "Scanning LumaPlay registry",
              );
            case "rebuildingWatchers":
              return tUi(
                "main.boot.progress.rebuildingWatchers",
                "Rebuilding save watchers",
              );
            case "startingPollers":
              return tUi(
                "main.boot.progress.startingPollers",
                "Starting background pollers",
              );
            case "finalizing":
              return tUi("main.boot.progress.finalizing", "Finalizing startup");
            case "completed":
              return tUi(
                "main.boot.progress.completed",
                "Background services ready",
              );
            case "failed":
              return tUi(
                "main.boot.progress.failed",
                "Background startup failed",
              );
            default:
              return "";
          }
        }
        switch (String(phase || "")) {
          case "preparing":
            return tUi("main.generation.progress.preparing", "Preparing");
          case "resolvingName":
            return tUi(
              "main.generation.progress.resolvingName",
              "Resolving game name",
            );
          case "writingConfig":
            return tUi(
              "main.generation.progress.writingConfig",
              "Writing config",
            );
          case "generatingSchema":
            return tUi(
              "main.generation.progress.generatingSchema",
              "Generating schema",
            );
          case "fetchSteamApi":
            return tUi(
              "main.generation.progress.fetchSteamApi",
              "Fetching Steam API",
            );
          case "fetchSteamCommunity":
            return tUi(
              "main.generation.progress.fetchSteamCommunity",
              "Fetching SteamCommunity",
            );
          case "fetchSteamDb":
            return tUi(
              "main.generation.progress.fetchSteamDb",
              "Fetching SteamDB",
            );
          case "fetchSteamSchema":
            return tUi(
              "main.generation.progress.fetchSteamSchema",
              "Fetching Steam schema",
            );
          case "fetchExtraLanguages":
            return tUi(
              "main.generation.progress.fetchExophase",
              "Fetching Extra Languages",
            );
          case "fetchEpic":
            return tUi(
              "main.generation.progress.fetchEpic",
              "Fetching Epic achievements",
            );
          case "fetchingLibrary":
            return tUi(
              "main.generation.progress.fetchingRetroAchievementsLibrary",
              "Fetching RetroAchievements library",
            );
          case "importingLibrary":
            return tUi(
              "main.generation.progress.importingRetroAchievementsLibrary",
              "Importing RetroAchievements library",
            );
          case "finalizing":
            return tUi("main.generation.progress.finalizing", "Finalizing");
          case "completed":
            return tUi("main.generation.progress.completed", "Completed");
          case "waitingUnlockSource":
            return tUi("main.generation.progress.waitingUnlockSource", "Config ready; waiting for an unlock source.");
          case "unlockSourceUnavailable":
            return tUi("main.generation.progress.unlockSourceUnavailable", "Config ready; this port does not save achievement unlocks.");
          case "failed":
            return tUi("main.generation.progress.failed", "Failed");
          case "skipped":
            return tUi("main.generation.progress.skipped", "Skipped");
          default:
            return detail || "";
        }
      }

      function formatGenerationProgressCount(state) {
        const current = Number(state?.current || 0);
        const total = Number(state?.total || 0);
        if (
          !Number.isFinite(current) ||
          !Number.isFinite(total) ||
          total <= 0
        ) {
          return "";
        }
        return `${Math.max(0, current)} / ${Math.max(0, total)}`;
      }

      function isBootBackgroundProgressState(state) {
        return String(state?.kind || "") === "boot-background";
      }

      function getProgressHideKey(kind, id) {
        if (kind === "executable-search") return `executable-search:${String(id || "")}`;
        if (kind === "boot-background") {
          return `boot:${String(id || "boot-background")}`;
        }
        return "primary";
      }

      function clearProgressHideTimer(key) {
        const timer = generationProgressHideTimers.get(key);
        if (!timer) return;
        clearTimeout(timer);
        generationProgressHideTimers.delete(key);
      }

      function clearAllProgressHideTimers() {
        for (const timer of generationProgressHideTimers.values()) {
          clearTimeout(timer);
        }
        generationProgressHideTimers.clear();
      }

      function updateGenerationProgressActiveFlag() {
        window.__generationProgressActive =
          generationProgressState?.status === "running";
      }

      function getBootBackgroundProgressState() {
        let latestRunning = null;
        let latestAny = null;
        for (const state of bootBackgroundProgressStates.values()) {
          if (
            !latestAny ||
            Number(state?._progressSeq || 0) >
              Number(latestAny?._progressSeq || 0)
          ) {
            latestAny = state;
          }
          if (
            state?.status === "running" &&
            (!latestRunning ||
              Number(state?._progressSeq || 0) >
                Number(latestRunning?._progressSeq || 0))
          ) {
            latestRunning = state;
          }
        }
        return latestRunning || latestAny;
      }

      function getVisibleGenerationProgressState() {
        if (executableSearchRailState?.status === "running") return executableSearchRailState;
        if (generationProgressState) return generationProgressState;
        if (executableSearchRailState) return executableSearchRailState;
        return getBootBackgroundProgressState();
      }

      function hideGenerationProgressRailElement() {
        const rail = document.getElementById("generationProgressRail");
        if (!rail) return;
        rail.classList.remove("is-visible", "is-success", "is-failed");
        rail.classList.add("hidden");
        rail.setAttribute("aria-hidden", "true");
      }

      function hideGenerationProgressRail() {
        clearAllProgressHideTimers();
        generationProgressState = null;
        executableSearchRailState = null;
        bootBackgroundProgressStates.clear();
        updateGenerationProgressActiveFlag();
        hideGenerationProgressRailElement();
      }

      function clearGenerationProgressState(kind, id) {
        if (kind === "executable-search") {
          if (!id || executableSearchRailState?.id === id) executableSearchRailState = null;
        } else if (kind === "boot-background") {
          bootBackgroundProgressStates.delete(String(id || "boot-background"));
        } else if (
          !id ||
          String(generationProgressState?.id || "") === String(id)
        ) {
          generationProgressState = null;
        }
        updateGenerationProgressActiveFlag();
        const visibleState = getVisibleGenerationProgressState();
        if (visibleState) {
          renderGenerationProgressRail(visibleState);
        } else {
          hideGenerationProgressRailElement();
        }
      }

      function renderGenerationProgressRail(state) {
        const rail = document.getElementById("generationProgressRail");
        const titleEl = document.getElementById("generationProgressTitle");
        const itemEl = document.getElementById("generationProgressItem");
        const fillEl = document.getElementById("generationProgressFill");
        const percentEl = document.getElementById("generationProgressPercent");
        const detailEl = document.getElementById("generationProgressDetail");
        const countEl = document.getElementById("generationProgressCount");
        if (
          !rail ||
          !titleEl ||
          !itemEl ||
          !fillEl ||
          !percentEl ||
          !detailEl ||
          !countEl
        ) {
          return;
        }
        const percent = clampGenerationProgressPercent(state?.percent, 0);
        const phaseText = getGenerationProgressPhaseLabel(
          state?.phase,
          state?.detail,
          state,
        );
        const itemName = String(state?.itemName || state?.appid || "").trim();
        const countText = formatGenerationProgressCount(state);

        titleEl.textContent = getGenerationProgressTitle(state);
        percentEl.textContent = `${percent}%`;
        detailEl.textContent = phaseText || "";
        fillEl.style.width = `${percent}%`;
        rail.classList.toggle("is-success", state?.status === "success");
        rail.classList.toggle("is-partial", state?.status === "partial");
        rail.classList.toggle("is-failed", state?.status === "failed");

        itemEl.textContent = itemName;
        itemEl.classList.toggle("hidden", !itemName);
        countEl.textContent = countText;
        countEl.classList.toggle("hidden", !countText);
        const cancelExecutable = document.getElementById("generationProgressCancelExecutableBtn");
        if (cancelExecutable) {
          cancelExecutable.hidden = state?.kind !== "executable-search" || state?.status !== "running";
          cancelExecutable.disabled = state?.cancelling === true;
        }

        rail.classList.remove("hidden");
        rail.setAttribute("aria-hidden", "false");
        requestAnimationFrame(() => rail.classList.add("is-visible"));
      }

      function applyGenerationProgressState(nextState, options = {}) {
        const incoming = nextState || {};
        const isBoot = isBootBackgroundProgressState(incoming);
        const isExecutableSearch = incoming.kind === "executable-search";
        const id = String(
          incoming.id ||
            (isBoot ? "boot-background" : isExecutableSearch ? executableSearchRailState?.id || "" : generationProgressState?.id || ""),
        );
        const kind = isBoot ? "boot-background" : isExecutableSearch ? "executable-search" : "primary";
        const hideKey = getProgressHideKey(kind, id);
        clearProgressHideTimer(hideKey);

        if (isExecutableSearch) {
          executableSearchRailState = {
            ...(options.replace ? {} : executableSearchRailState || {}),
            ...incoming, id, kind, _progressSeq: ++generationProgressSequence,
          };
        } else if (isBoot) {
          const current = bootBackgroundProgressStates.get(id);
          bootBackgroundProgressStates.set(id, {
            ...(options.replace ? {} : current || {}),
            ...incoming,
            id,
            kind: "boot-background",
            _progressSeq: ++generationProgressSequence,
          });
        } else {
          generationProgressState = options.replace
            ? { ...incoming, _progressSeq: ++generationProgressSequence }
            : {
                ...(generationProgressState || {}),
                ...incoming,
                _progressSeq: ++generationProgressSequence,
              };
        }

        updateGenerationProgressActiveFlag();
        renderGenerationProgressRail(getVisibleGenerationProgressState());
        if (options.autoHide === true) {
          const finalState = isBoot
            ? bootBackgroundProgressStates.get(id)
            : isExecutableSearch ? executableSearchRailState
            : generationProgressState;
          const delay =
            finalState?.status === "failed" || finalState?.status === "partial"
              ? 2400
              : 1400;
          const timer = setTimeout(() => {
            generationProgressHideTimers.delete(hideKey);
            clearGenerationProgressState(kind, id);
          }, delay);
          generationProgressHideTimers.set(hideKey, timer);
        }
      }

      const GENERATION_NOTIFY_SUPPRESS_PATTERNS = [
        /^steam-achievements:/i,
        /^steam-schema:/i,
        /^steam-scrape:exophase:/i,
        /^rpcs3:exophase:/i,
        /Requesting Steam achievements/i,
        /Steam achievements downloaded/i,
        /Requesting Steam schema/i,
        /Steam schema downloaded/i,
        /Downloading Extra Languages/i,
        /Steam API key loaded/i,
        /Steam API key not found/i,
        /Achievements schema done/i,
        /Achievements schema skipped/i,
      ];

      function shouldSuppressGenerationNotification(payload) {
        if (window.__generationProgressActive !== true) return false;
        const raw = String(payload?.rawMessage || "").trim();
        const message = String(payload?.message || "").trim();
        const haystacks = [raw, message].filter(Boolean);
        return haystacks.some((text) =>
          GENERATION_NOTIFY_SUPPRESS_PATTERNS.some((rx) => rx.test(text)),
        );
      }

      const TOAST_MAX_VISIBLE = 3;
      const TOAST_MAX_QUEUE = 8;
      const TOAST_COALESCE_MS = 1500;
      const TOAST_EXIT_MS = 340;
      const TOAST_TONE_BY_COLOR = new Map([
        ["#4caf50", "success"],
        ["#2196f3", "info"],
        ["#ff9800", "warn"],
        ["#f44336", "error"],
      ]);
      const TOAST_TONE_ICON = { success: "\u2713", info: "i", warn: "!", error: "\u00d7", custom: "\u2022" };

      function normalizeToastColor(value) {
        const color = String(value || "").trim().toLowerCase();
        return /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/.test(color) ? color : "";
      }

      function toastToneForColor(backgroundColor) {
        return TOAST_TONE_BY_COLOR.get(normalizeToastColor(backgroundColor)) || "custom";
      }

      function toastDuration(message, tone) {
        const duration = Math.min(8000, 2800 + String(message || "").length * 40);
        return tone === "error" ? Math.max(duration, 8000) : duration;
      }

      function toastKey(message, backgroundColor) {
        return `${message}\u0000${normalizeToastColor(backgroundColor) || String(backgroundColor || "").trim()}`;
      }

      function ensureToastRegion() {
        if (toastRegion?.isConnected) return toastRegion;
        if (!document.body) return null;
        toastRegion = document.createElement("div");
        toastRegion.id = "dsToastRegion";
        toastRegion.className = "ds-toast-region";
        toastRegion.setAttribute("role", "region");
        toastRegion.setAttribute("aria-label", typeof tUi === "function" ? tUi("notifications.regionLabel", "Notifications") : "Notifications");
        toastRegion.setAttribute("aria-live", "polite");
        toastRegion.setAttribute("aria-atomic", "false");
        document.body.appendChild(toastRegion);
        return toastRegion;
      }

      function startToastTimer(notif) {
        const state = notif._toastState;
        if (!state || state.dismissing || state.paused) return;
        clearTimeout(state.timer);
        state.startedAt = performance.now();
        state.timer = window.setTimeout(() => {
          state.timer = 0;
          if (notif.contains(document.activeElement)) {
            state.remaining = 0;
            state.paused = true;
            notif.dataset.paused = "true";
            return;
          }
          dismissToast(notif);
        }, Math.max(0, state.remaining));
      }

      function pauseToast(notif) {
        const state = notif._toastState;
        if (!state || state.dismissing || state.paused) return;
        state.remaining = Math.max(0, state.remaining - (performance.now() - state.startedAt));
        clearTimeout(state.timer);
        state.timer = 0;
        state.paused = true;
        notif.dataset.paused = "true";
      }

      function resumeToast(notif) {
        const state = notif._toastState;
        if (!state || state.dismissing || !state.paused) return;
        // Keep the timer paused while keyboard focus remains inside the toast.
        if (notif.contains(document.activeElement)) return;
        state.paused = false;
        delete notif.dataset.paused;
        if (state.remaining <= 0) {
          dismissToast(notif);
          return;
        }
        startToastTimer(notif);
      }

      function restartToastTimer(notif) {
        const state = notif._toastState;
        if (!state || state.dismissing) return;
        state.remaining = state.duration;
        if (!state.paused) startToastTimer(notif);
      }

      function dismissToast(notif) {
        const state = notif._toastState;
        if (!state || state.dismissing) return;
        state.dismissing = true;
        clearTimeout(state.timer);
        state.timer = 0;
        if (state.enterRaf1) { cancelAnimationFrame(state.enterRaf1); state.enterRaf1 = 0; }
        if (state.enterRaf2) { cancelAnimationFrame(state.enterRaf2); state.enterRaf2 = 0; }
        notif.classList.remove("is-entering");
        notif.classList.add("is-leaving");
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          state.abort?.abort();
          if (notif.isConnected) notif.remove();
          activeToasts.delete(state.key);
          drainToastQueue();
        };
        const onTransitionEnd = event => {
          if (event.target === notif && event.propertyName === "opacity") finish();
        };
        notif.addEventListener("transitionend", onTransitionEnd, { signal: state.abort?.signal });
        window.setTimeout(finish, TOAST_EXIT_MS + 40);
      }

      function renderToast(item) {
        const region = ensureToastRegion();
        if (!region) return;
        const notif = document.createElement("div");
        notif.className = `ds-toast-pill is-${item.tone}`;
        notif.dataset.tone = item.tone;
        notif.setAttribute("role", item.tone === "error" ? "alert" : "status");
        if (item.tone === "custom") notif.style.setProperty("--ds-toast-accent", item.color || "var(--app-accent)");

        const icon = document.createElement("span");
        icon.className = "ds-toast-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = TOAST_TONE_ICON[item.tone] || TOAST_TONE_ICON.custom;

        const message = document.createElement("span");
        message.className = "ds-toast-message";
        message.textContent = item.message;

        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.className = "ds-toast-dismiss";
        dismiss.setAttribute("aria-label", typeof tUi === "function" ? tUi("notifications.dismiss", "Dismiss notification") : "Dismiss notification");
        dismiss.textContent = "\u00d7";

        notif.append(icon, message, dismiss);
        const duration = toastDuration(item.message, item.tone);
        const abort = new AbortController();
        notif.dataset.toastDuration = String(duration);
        notif._toastState = {
          key: item.key,
          duration,
          remaining: duration,
          startedAt: 0,
          timer: 0,
          enterRaf1: 0,
          enterRaf2: 0,
          paused: false,
          dismissing: false,
          abort,
        };

        dismiss.addEventListener("click", () => dismissToast(notif), { signal: abort.signal });
        notif.addEventListener("pointerenter", () => pauseToast(notif), { signal: abort.signal, passive: true });
        notif.addEventListener("pointerleave", () => resumeToast(notif), { signal: abort.signal, passive: true });
        notif.addEventListener("focusin", () => pauseToast(notif), { signal: abort.signal });
        notif.addEventListener("focusout", event => {
          if (!notif.contains(event.relatedTarget)) resumeToast(notif);
        }, { signal: abort.signal });
        notif.addEventListener("keydown", event => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          dismissToast(notif);
        }, { signal: abort.signal });

        activeToasts.set(item.key, notif);
        notif.classList.add("is-entering");
        region.appendChild(notif);
        notif._toastState.enterRaf1 = requestAnimationFrame(() => {
          notif._toastState.enterRaf1 = 0;
          if (!notif.isConnected || notif._toastState.dismissing) return;
          notif._toastState.enterRaf2 = requestAnimationFrame(() => {
            notif._toastState.enterRaf2 = 0;
            if (notif.isConnected && !notif._toastState.dismissing) {
              notif.classList.remove("is-entering");
            }
          });
        });
        startToastTimer(notif);
      }

      function drainToastQueue() {
        while (activeToasts.size < TOAST_MAX_VISIBLE && notificationQueue.length) {
          const item = notificationQueue.shift();
          if (activeToasts.has(item.key)) continue;
          renderToast(item);
        }
      }

      function showNotification(message, backgroundColor = "#4CAF50") {
        const text = String(message ?? "").trim();
        if (!text) return;
        const color = String(backgroundColor || "").trim() || "#4CAF50";
        const key = toastKey(text, color);
        const now = performance.now();
        const active = activeToasts.get(key);
        if (active) {
          restartToastTimer(active);
          return;
        }
        if (notificationQueue.some(item => item.key === key)) return;
        if ((toastCoalesceUntil.get(key) || 0) > now) return;
        toastCoalesceUntil.set(key, now + TOAST_COALESCE_MS);
        if (toastCoalesceUntil.size > 32) {
          for (const [entryKey, until] of toastCoalesceUntil) {
            if (until <= now) toastCoalesceUntil.delete(entryKey);
          }
        }

        notificationQueue.push({ message: text, color, key, tone: toastToneForColor(color) });
        while (notificationQueue.length > TOAST_MAX_QUEUE) {
          const dropIndex = notificationQueue.findIndex(item => item.tone !== "error");
          notificationQueue.splice(dropIndex >= 0 ? dropIndex : 0, 1);
        }
        drainToastQueue();
      }

      window.addEventListener("pagehide", () => {
        for (const notif of activeToasts.values()) {
          if (notif._toastState) {
            clearTimeout(notif._toastState.timer);
            if (notif._toastState.enterRaf1) cancelAnimationFrame(notif._toastState.enterRaf1);
            if (notif._toastState.enterRaf2) cancelAnimationFrame(notif._toastState.enterRaf2);
            notif._toastState.abort?.abort();
          }
        }
        activeToasts.clear();
        notificationQueue.length = 0;
        toastRegion?.remove();
        toastRegion = null;
      }, { once: true });

      const SUPPRESS_MSG_PATTERNS = [
        /Save path is missing/i,
        /Config path is missing/i,
        /Achievements missing/i,
      ];

      const TECHNICAL_WARN_PATTERNS = [
        /^\[[^\]]+\]\s+\[(?:DEBUG|INFO|WARN|ERROR)\]\s+/i,
        /\b(?:boot-cache|load-achievement-cache|initial-notify|refresh-config-state|seed|watcher|watch|save-path):/i,
        /\b(?:overlay|create-overlay|createOverlayWindow|overlay-window|setOverlayPresented|overlay-position):/i,
        /\b(?:controller|process-poller):/i,
        /\bsteam-local-users:resolveSteamRoot-not-found\b/i,
        /\blistSteamLoginUsers-(?:no-root|no-loginusers|read-failed|success)\b/i,
        /\bachgen:(?:spawn|stdout|stderr|process-(?:error|exit)|launch-metadata|child-log|schema-exists|attempt-failed|schema-failed)\b/i,
        /\b(?:uplay-mapping|seeded-json|platform-migrate):/i,
        /\bsteamdb:launch-metadata:/i,
        /\bsteam-appcache:/i,
        /\bsteam-official:(?:list-accounts|librarycache:|preferences-refresh-failed|pending-schema|skip-existing|skip-nonselected-account)\b/i,
        /\bepic-official:/i,
        /\bauto-select:index-(?:build-failed|built)\b/i,
        /\bDeprecationWarning\b/i,
        /\[DEP\d{4}\]/i,
        /--trace-deprecation/i,
        /node:internal\/process\/warning/i,
        /fs\.rmdir\(path,\s*\{\s*recursive:\s*true\s*\}\)/i,
        /No published versions on GitHub/i,
        /latest\.yml/i,
        /builder-util-runtime/i,
        /electron-updater/i,
        /\bnet::ERR_[A-Z0-9_]+\b/i,
        /\bERR_(?:NETWORK_ACCESS_DENIED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_RESET|CONNECTION_REFUSED|CONNECTION_TIMED_OUT)\b/i,
        /\bSimpleURLLoaderWrapper\b/i,
        /node:electron\/js2c\/browser_init/i,
        /GitHubProvider\.getLatestVersion/i,
        /\bNsisUpdater\b/i,
        /\bAppUpdater\b/i,
        /\bUpdate\b.*\bfound\b/i,
        /\bFound version\b/i,
        /Download block maps/i,
        /disableWebInstaller is set to false/i,
        /releases\/download\//i,
        /\bNew version\b.*\bdownloaded to\b/i,
        /\bUpdate has already been downloaded to\b/i,
        /\bChecking for update\b/i,
        /Checking for update \(already in progress\)/i,
        /\bUpdate for version\b.*\bis not available\b/i,
        /Downloading update \(already in progress\)/i,
        /\bDownloading update from\b/i,
        /Cannot download differentially,\s*fallback to full download/i,
        /^\s*cancelled\s*$/i,
        /Install on explicit quitAndInstall/i,
        /\bInstall:\s*isSilent:\b/i,
        /install call ignored: quitAndInstallCalled is set to true/i,
        /Update installer has already been triggered/i,
        /Update will not be installed on quit because autoInstallOnAppQuit is set to false/i,
        /Update will be not installed on quit because application is quitting with exit code/i,
        /Auto install update on quit/i,
        /\bExecuting:\b.*\bwith args:\b/i,
        /isAdminRightsRequired is set to true/i,
        /Cannot run installer: error code:/i,
        /Error on remove temp update file/i,
        /Cannot rename temp file to final file/i,
        /Generated new staging user ID/i,
        /Staging percentage:/i,
        /Staging percentage is NaN/i,
        /Failed to compare current OS version/i,
        /Current OS version .* is less than the minimum OS version required/i,
        /\bapp-update:(?:checking|available|not-available|download-start|download-progress|downloaded|error|prompt|prompt-failed|check-failed|install-now|skip|cache-pruned|cache-prune-failed)\b/i,
        /\bupdater\b.*\bcache\b/i,
        /\bcache\b.*\b(?:updater|update|installer|pending|blockmap)\b/i,
        /\bblockmap\b/i,
        /\bsha512\b/i,
        /\bfileInfo\b/i,
        /\bdownloaded\s+file\b/i,
        /\bfull:\s*\d+/i,
        /\bdifferential:\s*\d+/i,
        /\bupdat(?:e|er)\b.*\b(?:size|bytes?|download|downloaded|pending|package)\b/i,
      ];

      const APP_UPDATE_NOTIFY_SUPPRESS_PATTERNS = [
        /\bapp-update:/i,
        /\belectron-updater\b/i,
        /\bbuilder-util-runtime\b/i,
        /\bGitHubProvider\b/i,
        /\bNsisUpdater\b/i,
        /\bAppUpdater\b/i,
        /\bChecking for update\b/i,
        /\bDownloading update\b/i,
        /\bDownloading\b.*\b(?:update|installer|package|block)\b/i,
        /\bupdater\b.*\bcache\b/i,
        /\bcache\b.*\b(?:updater|update|installer|pending|blockmap)\b/i,
        /\bblockmap\b/i,
        /\bsha512\b/i,
        /\bfileInfo\b/i,
        /\bdownloaded\s+file\b/i,
        /\bStaging percentage\b/i,
        /\blatest\.yml\b/i,
        /releases\/download\//i,
      ];

      const _shownWarns = new Set();
      function shouldShowOnce(msg) {
        const key = msg.replace(/\s+/g, " ").trim();
        if (_shownWarns.has(key)) return false;
        _shownWarns.add(key);
        setTimeout(() => _shownWarns.delete(key), 2000);
        return true;
      }

      function isTechnicalWarn(msg) {
        const text = String(msg || "");
        return TECHNICAL_WARN_PATTERNS.some((rx) => rx.test(text));
      }

      function shouldSuppressAppUpdateNotification(payload = {}) {
        if (
          generationProgressState?.kind !== "app-update" ||
          generationProgressState?.status !== "running"
        ) {
          return false;
        }
        const raw = String(payload?.rawMessage || "").trim();
        const message = String(payload?.message || "").trim();
        const haystacks = [raw, message].filter(Boolean);
        if (!haystacks.length) return false;
        return haystacks.some((text) =>
          APP_UPDATE_NOTIFY_SUPPRESS_PATTERNS.some((rx) => rx.test(text)),
        );
      }

      if (typeof window.__notifyUnsub === "function") {
        try {
          window.__notifyUnsub();
        } catch {}
      }
      window.__notifyUnsub = window.api.onNotify((payload = {}) => {
        const { message, color } = payload;
        if (shouldSuppressGenerationNotification(payload)) return;
        if (shouldSuppressAppUpdateNotification(payload)) return;
        if (isTechnicalWarn(message)) return;

        const isConfigPathWarn = SUPPRESS_MSG_PATTERNS.some((rx) =>
          rx.test(message),
        );

        if (window.__dashboardOpen && isConfigPathWarn) return;

        if (isConfigPathWarn && !shouldShowOnce(message)) return;

        showNotification(message, color || "#4CAF50");
      });

      window.api?.on?.("generation:progress:start", (payload = {}) => {
        applyGenerationProgressState(
          {
            ...payload,
            status: "running",
          },
          { autoHide: false, replace: true },
        );
      });

      window.api?.on?.("generation:progress:update", (payload = {}) => {
        if (!isBootBackgroundProgressState(payload)) {
          if (
            generationProgressState?.id &&
            payload?.id &&
            generationProgressState.id !== payload.id
          ) {
            return;
          }
        }
        applyGenerationProgressState(
          {
            ...payload,
            status:
              payload?.status === "success" || payload?.status === "failed"
                ? payload.status
                : "running",
          },
          { autoHide: false },
        );
      });

      window.api?.on?.("generation:progress:end", (payload = {}) => {
        if (!isBootBackgroundProgressState(payload)) {
          if (
            generationProgressState?.id &&
            payload?.id &&
            generationProgressState.id !== payload.id
          ) {
            return;
          }
        }
        applyGenerationProgressState(payload, { autoHide: true });
      });

      if (!window.__globalListenerCleanupAttached) {
        window.addEventListener(
          "beforeunload",
          () => {
            const cleanupKeys = [
              "__notifyUnsub",
              "__schemaReadyUnsub",
              "__imageListenerUnsub",
              "__dashboardImageListenerUnsub",
            ];
            for (const key of cleanupKeys) {
              const fn = window[key];
              if (typeof fn !== "function") continue;
              try {
                fn();
              } catch {}
              window[key] = null;
            }
          },
          { once: true },
        );
        window.__globalListenerCleanupAttached = true;
      }

      window.addEventListener("DOMContentLoaded", () => {
        ensureToastRegion();
        window.api
          ?.getActiveGenerationProgress?.()
          ?.then((payload) => {
            if (!payload || payload.status !== "running") return;
            applyGenerationProgressState(
              {
                ...payload,
                status: "running",
              },
              { autoHide: false, replace: true },
            );
          })
          .catch(() => {});

        const originalLog = console.log.bind(console);
        const originalWarn = console.warn.bind(console);
        const originalError = console.error.bind(console);
        const originalAlert = window.alert.bind(window);

        const toMsg = (args) =>
          args
            .map((a) => {
              if (typeof a === "string") return a;
              try {
                return JSON.stringify(a);
              } catch {
                return String(a);
              }
            })
            .join(" ");

        console.log = (...args) => {
          originalLog(...args);
          const msg = toMsg(args);
          if (isTechnicalWarn(msg)) return;
          showNotification(msg, "#4CAF50");
        };

        console.warn = (...args) => {
          originalWarn(...args);
          const msg = toMsg(args);
          if (isTechnicalWarn(msg)) return;
          showNotification(msg, "#ff9800");
        };

        console.error = (...args) => {
          originalError(...args);
          const msg = toMsg(args);
          if (isTechnicalWarn(msg)) return;
          showNotification(msg, "#f44336");
        };

        window.alert = (message) => {
          showNotification(String(message), "#2196f3");
        };
      });
