"use strict";

/**
 * Novium Onboarding, 3-Step Quick Setup Wizard, Quick Start Checklist,
 * Help Center Popover, and 5-Step Opt-In Interactive Tour.
 */
window.NoviumOnboarding = (() => {
  const globalAc = new AbortController();
  const { signal: globalSignal } = globalAc;
  window.addEventListener("pagehide", () => globalAc.abort(), { once: true });

  let listenersBound = false;
  let initializedAfterReady = false;
  let currentPrefs = {};
  let currentState = {
    ok: false,
    required: false,
    completed: false,
    existingConfigCount: 0,
    ludusaviInstalled: false,
    steamAccountDetected: false,
    epicConnected: false,
    quickStartDismissed: false,
    quickStartCompletedSteps: {},
    tutorialCompleted: false,
  };
  let wizardAc = null;
  let tourAc = null;
  let tourIndex = 0;

  const byId = (id) => document.getElementById(id);
  const notify = (msg, color = "#4CAF50") => {
    try {
      window.showNotification?.(msg, color);
    } catch {}
  };

  function openTopLayer(el) {
    if (!el) return;
    el.classList.remove("hidden");
    try {
      if (typeof el.showPopover === "function" && el.hasAttribute("popover") && !el.matches(":popover-open")) {
        el.showPopover();
      }
    } catch {}
  }

  function closeTopLayer(el) {
    if (!el) return;
    try {
      if (typeof el.hidePopover === "function" && el.hasAttribute("popover") && el.matches(":popover-open")) {
        el.hidePopover();
      }
    } catch {}
    el.classList.add("hidden");
  }

  async function readPrefs() {
    try {
      if (typeof window.api?.loadPreferences === "function") {
        const res = await window.api.loadPreferences();
        if (res && typeof res === "object") {
          currentPrefs = res;
          return res;
        }
      }
    } catch {}
    return currentPrefs;
  }

  async function savePrefsPatch(patch) {
    currentPrefs = { ...currentPrefs, ...patch };
    try {
      await window.api?.savePreferences?.(patch);
    } catch {}
  }

  async function fetchOnboardingState() {
    try {
      if (typeof window.api?.getBootOnboardingState === "function") {
        const res = await window.api.getBootOnboardingState();
        if (res && typeof res === "object") {
          currentState = { ...currentState, ...res };
          return currentState;
        }
      }
    } catch {}
    return currentState;
  }

  function makeEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  // ---- Help Center Popover ----
  function closeHelpPopover() {
    const pop = byId("noviumHelpPopover");
    const btn = byId("helpCenterBtn");
    closeTopLayer(pop);
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function toggleHelpPopover() {
    const pop = byId("noviumHelpPopover");
    const btn = byId("helpCenterBtn");
    if (!pop || !btn) return;
    const willOpen = pop.classList.contains("hidden");
    if (willOpen) {
      openTopLayer(pop);
      btn.setAttribute("aria-expanded", "true");
      const rect = btn.getBoundingClientRect();
      pop.style.top = `${Math.round(rect.bottom + 6)}px`;
      pop.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;
      const first = pop.querySelector("button");
      first?.focus({ preventScroll: true });
    } else {
      closeHelpPopover();
    }
  }

  function openSettingsSection(tabName) {
    const settingsBtn = byId("settingsBtn");
    settingsBtn?.click();
    setTimeout(() => {
      const selectorMap = {
        accounts: '[data-tab="accounts"], #settings-tab-accounts, button[data-settings-tab="accounts"]',
        overlay: '[data-tab="overlay"], #settings-tab-overlay, button[data-settings-tab="overlay"]',
      };
      const sel = selectorMap[tabName];
      if (!sel) return;
      const tabBtn = document.querySelector(sel);
      tabBtn?.click?.();
    }, 80);
  }

  function openTransferSaveFromHelp() {
    const mainSavesBtn = byId("mainSavesBtn");
    if (mainSavesBtn && !mainSavesBtn.hidden && !mainSavesBtn.disabled) {
      mainSavesBtn.click();
      return;
    }
    const dashBackupItem = byId("dashboardMenuBackupSaves");
    const activeCard = document.querySelector("#dashboardGrid .dash-card.active, #dashboardGrid .dash-card.selected");
    const activeName = activeCard?.dataset?.configName || activeCard?.dataset?.name || "";
    const savesDialog = byId("mainSaveCheckpointsDialog");
    const host = byId("mainSaveCheckpointsHost");
    const titleEl = byId("mainSaveCheckpointsTitle");
    if (activeName && savesDialog && host && window.SaveCheckpointsWidget) {
      if (titleEl) titleEl.textContent = `${activeName} — Saves & Checkpoints`;
      if (!savesDialog.open) savesDialog.showModal();
      window.SaveCheckpointsWidget.render({
        targetEl: host,
        configName: activeName,
        text: window.tUi || ((_k, fb) => fb),
        onReload: (force) => {
          void window.SaveCheckpointsWidget.loadSlots({
            configName: activeName,
            force,
            onLoaded: () => {
              if (savesDialog.open) {
                window.SaveCheckpointsWidget.render({
                  targetEl: host,
                  configName: activeName,
                  text: window.tUi || ((_k, fb) => fb),
                });
              }
            },
          });
        },
      });
      void window.SaveCheckpointsWidget.loadSlots({ configName: activeName, force: true });
      return;
    }
    if (dashBackupItem && activeCard) {
      notify("Right-click a game or open its details, then choose Saves & Checkpoints to export or import saves.", "#2196F3");
      return;
    }
    notify("Select a game from your library, then open Saves & Checkpoints to export or import saves.", "#2196F3");
  }

  // ---- Quick Start Checklist ----
  function getCompletedStepsMap() {
    const raw = currentState.quickStartCompletedSteps || currentPrefs.quickStartCompletedSteps;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
  }

  function buildChecklistItems() {
    const map = getCompletedStepsMap();
    const gamesDone = Boolean(map.games || Number(currentState.existingConfigCount || 0) > 0);
    const popupDone = Boolean(map.popup);
    const savesDone = Boolean(
      map.saveBackups || (currentState.ludusaviInstalled && currentPrefs.autoSaveBackupOnExit !== false),
    );
    const overlayDone = Boolean(
      map.overlayHotkey || String(currentPrefs.overlayShortcut || "").trim().length > 0,
    );
    return [
      {
        id: "games",
        label: "Scan & add games",
        done: gamesDone,
        action: () => openQuickSetup(2),
      },
      {
        id: "popup",
        label: "Preview an achievement popup",
        done: popupDone,
        action: async () => {
          try {
            window.api?.showTestNotification?.({
              preset: currentPrefs.preset || "Clean",
              position: currentPrefs.position || "center-bottom",
              testPreset: true,
              previewState: "normal",
            });
          } catch {}
          await markChecklistStepDone("popup");
          notify("Sample achievement popup triggered!", "#4CAF50");
        },
      },
      {
        id: "saveBackups",
        label: "Enable save backups",
        done: savesDone,
        action: () => openQuickSetup(3),
      },
      {
        id: "overlayHotkey",
        label: "Set in-game overlay hotkey",
        done: overlayDone,
        action: () => openSettingsSection("overlay"),
      },
    ];
  }

  async function markChecklistStepDone(stepId) {
    if (!stepId) return;
    const nextMap = { ...getCompletedStepsMap(), [stepId]: true };
    currentState.quickStartCompletedSteps = nextMap;
    await savePrefsPatch({ quickStartCompletedSteps: nextMap });
    renderChecklist();
  }

  function renderChecklist() {
    const card = byId("noviumQuickStartCard");
    const list = byId("quickStartList");
    const progressText = byId("quickStartProgressText");
    if (!card || !list || !progressText) return;

    const items = buildChecklistItems();
    const doneCount = items.filter((item) => item.done).length;
    progressText.textContent = `Quick Start · ${doneCount}/${items.length}`;

    list.replaceChildren();
    for (const item of items) {
      const li = makeEl("li", "");
      const btn = makeEl("button", `ds-qs-check-btn${item.done ? " is-done" : ""}`);
      btn.type = "button";
      btn.setAttribute("aria-pressed", item.done ? "true" : "false");
      const mark = makeEl("span", "ds-qs-check-mark", item.done ? "✓" : "");
      mark.setAttribute("aria-hidden", "true");
      const label = makeEl("span", "", item.label);
      btn.append(mark, label);
      btn.addEventListener("click", () => {
        void item.action();
      }, { signal: globalSignal });
      li.append(btn);
      list.append(li);
    }

    const dismissed = Boolean(currentState.quickStartDismissed || currentPrefs.quickStartDismissed);
    if (dismissed || doneCount === items.length) {
      if (card.dataset.forceOpen !== "true") {
        closeTopLayer(card);
      }
    } else {
      openTopLayer(card);
    }
  }

  function openChecklist(expanded = true) {
    const card = byId("noviumQuickStartCard");
    const body = byId("quickStartBody");
    const pill = byId("quickStartTogglePill");
    if (!card || !body || !pill) return;
    card.dataset.forceOpen = "true";
    openTopLayer(card);
    body.hidden = !expanded;
    pill.setAttribute("aria-expanded", expanded ? "true" : "false");
    renderChecklist();
  }

  async function dismissChecklist() {
    const card = byId("noviumQuickStartCard");
    const body = byId("quickStartBody");
    const pill = byId("quickStartTogglePill");
    if (card) {
      delete card.dataset.forceOpen;
      closeTopLayer(card);
    }
    if (body) body.hidden = true;
    if (pill) pill.setAttribute("aria-expanded", "false");
    currentState.quickStartDismissed = true;
    await savePrefsPatch({ quickStartDismissed: true });
  }

  async function refreshChecklist() {
    await Promise.all([fetchOnboardingState(), readPrefs()]);
    renderChecklist();
  }

  // ---- 3-Step Quick Setup Wizard ----
  function openQuickSetup(startStep = 1) {
    const dialog = byId("noviumQuickSetupDialog");
    if (!dialog) return Promise.resolve(false);
    if (wizardAc) {
      wizardAc.abort();
      wizardAc = null;
    }
    wizardAc = new AbortController();
    const { signal } = wizardAc;

    let step = Math.min(3, Math.max(1, Number(startStep) || 1));
    let selectedPreset = String(currentPrefs.preset || "Clean");
    let discoveryLoaded = false;
    let folderItems = [];

    const stepperItems = Array.from(dialog.querySelectorAll(".ds-qs-step"));
    const panels = Array.from(dialog.querySelectorAll(".ds-qs-panel"));
    const backBtn = byId("quickSetupBackBtn");
    const nextBtn = byId("quickSetupNextBtn");
    const finishBtn = byId("quickSetupFinishBtn");
    const skipBtn = byId("quickSetupSkipBtn");
    const closeBtn = byId("quickSetupCloseBtn");
    const folderList = byId("quickSetupFolderList");
    const folderStatus = byId("quickSetupFolderStatus");
    const steamPill = byId("quickSetupSteamStatus");
    const epicPill = byId("quickSetupEpicStatus");
    const ludusaviPill = byId("quickSetupLudusaviStatus");
    const installBtn = byId("quickSetupInstallLudusaviBtn");
    const autoBackupCb = byId("quickSetupAutoBackupCheckbox");
    const presetChipsWrap = byId("quickSetupPresetChips");

    const updateAccountAndLudusaviBadges = () => {
      if (steamPill) {
        const ok = Boolean(currentState.steamAccountDetected);
        steamPill.textContent = ok ? "Steam: Detected" : "Steam: Not detected";
        steamPill.classList.toggle("is-ok", ok);
      }
      if (epicPill) {
        const ok = Boolean(currentState.epicConnected);
        epicPill.textContent = ok ? "Epic: Connected" : "Epic: Not connected";
        epicPill.classList.toggle("is-ok", ok);
      }
      if (ludusaviPill) {
        const ok = Boolean(currentState.ludusaviInstalled);
        ludusaviPill.textContent = ok ? "Ludusavi: Ready" : "Ludusavi: Not installed";
        ludusaviPill.classList.toggle("is-ok", ok);
      }
      if (installBtn) {
        installBtn.textContent = currentState.ludusaviInstalled
          ? "Ludusavi Ready"
          : "Auto-Install Ludusavi";
        installBtn.disabled = Boolean(currentState.ludusaviInstalled);
      }
    };

    const renderFolderRows = () => {
      if (!folderList) return;
      folderList.replaceChildren();
      if (!folderItems.length) {
        folderList.append(makeEl("p", "hint", "No game folders found yet. Click Add Folder… or Deep Scan Drives."));
        return;
      }
      for (const item of folderItems) {
        const label = makeEl("label", "ds-qs-folder-row");
        label.setAttribute("role", "listitem");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = item.path;
        cb.checked = item.checked !== false;
        cb.addEventListener("change", () => {
          item.checked = cb.checked;
        }, { signal });
        const meta = makeEl("div", "ds-qs-folder-meta");
        meta.append(makeEl("span", "ds-qs-folder-path", item.path));
        const parts = [];
        if (Number(item.gameCount) > 0) {
          parts.push(`${item.gameCount} game${item.gameCount === 1 ? "" : "s"}`);
        }
        if (Array.isArray(item.signals) && item.signals.length) {
          parts.push(item.signals.join(", "));
        }
        if (item.recommended && !parts.length) parts.push("Recommended");
        meta.append(makeEl("span", "ds-qs-folder-sub", parts.join(" · ") || "Watched folder"));
        label.append(cb, meta);
        folderList.append(label);
      }
    };

    const runDiscovery = async (deepScan) => {
      if (folderStatus) {
        folderStatus.textContent = deepScan ? "Deep-scanning drives…" : "Scanning known game folders…";
      }
      const deepBtn = byId("quickSetupDeepScanBtn");
      if (deepBtn) deepBtn.disabled = true;
      try {
        const res = await window.api?.discoverBootOnboardingFolders?.({ deepScan });
        const list = Array.isArray(res?.candidates) ? res.candidates : [];
        const existingPaths = new Map(folderItems.map((i) => [i.path.toLowerCase(), i]));
        const merged = [];
        for (const c of list) {
          if (!c?.path) continue;
          const prev = existingPaths.get(String(c.path).toLowerCase());
          merged.push({
            path: String(c.path),
            gameCount: Number(c.gameCount || 0),
            signals: Array.isArray(c.signals) ? c.signals : [],
            recommended: Boolean(c.recommended),
            checked: prev ? prev.checked : c.blocked !== true,
          });
        }
        for (const prev of folderItems) {
          if (!merged.some((m) => m.path.toLowerCase() === prev.path.toLowerCase())) {
            merged.push(prev);
          }
        }
        folderItems = merged;
        discoveryLoaded = true;
        renderFolderRows();
        if (folderStatus) {
          folderStatus.textContent = folderItems.length
            ? `Found ${folderItems.length} folder${folderItems.length === 1 ? "" : "s"}.`
            : "No folders detected automatically.";
        }
      } catch (err) {
        if (folderStatus) folderStatus.textContent = err?.message || "Folder scan failed.";
      } finally {
        if (deepBtn) deepBtn.disabled = false;
      }
    };

    const syncPresetChips = () => {
      if (!presetChipsWrap) return;
      for (const chip of presetChipsWrap.querySelectorAll(".ds-qs-preset-chip")) {
        const active = chip.dataset.preset === selectedPreset;
        chip.classList.toggle("is-selected", active);
        chip.setAttribute("aria-checked", active ? "true" : "false");
      }
    };

    const goToStep = (nextStep) => {
      step = Math.min(3, Math.max(1, nextStep));
      for (const item of stepperItems) {
        const s = Number(item.dataset.step);
        item.classList.toggle("is-active", s === step);
        item.classList.toggle("is-done", s < step);
      }
      for (const panel of panels) {
        panel.hidden = Number(panel.dataset.stepPanel) !== step;
      }
      if (backBtn) backBtn.hidden = step === 1;
      if (nextBtn) nextBtn.hidden = step === 3;
      if (finishBtn) finishBtn.hidden = step !== 3;
      if (step === 2 && !discoveryLoaded) {
        void runDiscovery(false);
      }
      if (step === 2 || step === 3) {
        void fetchOnboardingState().then(updateAccountAndLudusaviBadges);
      }
    };

    if (autoBackupCb) autoBackupCb.checked = currentPrefs.autoSaveBackupOnExit !== false;
    syncPresetChips();
    updateAccountAndLudusaviBadges();

    byId("quickSetupNewDeviceBtn")?.addEventListener("click", () => goToStep(2), { signal });
    byId("quickSetupRestoreBtn")?.addEventListener("click", async () => {
      const status = byId("quickSetupStep1Status");
      try {
        const picked = await window.api?.chooseProfileBackupRestore?.();
        if (!picked?.ok || picked?.canceled || !picked?.token) return;
        const confirmed = window.showAppConfirm
          ? Boolean(await window.showAppConfirm({
              title: "Restore profile backup?",
              message: "Replace your current Novium profile with this backup?",
              okText: "Restore",
              cancelText: "Cancel",
            }))
          : true;
        if (!confirmed) return;
        if (status) status.textContent = "Restoring profile…";
        const res = await window.api?.restoreProfileBackup?.(picked.token);
        if (res?.ok) {
          notify("Profile restored! Restarting…", "#4CAF50");
          dialog.close("restored");
        } else if (status) {
          status.textContent = res?.error || "Profile restore failed.";
        }
      } catch (err) {
        if (status) status.textContent = err?.message || "Profile restore failed.";
      }
    }, { signal });

    byId("quickSetupAddFolderBtn")?.addEventListener("click", async () => {
      const chosen = await window.api?.selectFolder?.();
      if (!chosen) return;
      if (!folderItems.some((f) => f.path.toLowerCase() === chosen.toLowerCase())) {
        folderItems.unshift({ path: chosen, gameCount: 0, signals: [], recommended: true, checked: true });
      }
      renderFolderRows();
    }, { signal });
    byId("quickSetupDeepScanBtn")?.addEventListener("click", () => void runDiscovery(true), { signal });
    byId("quickSetupOpenAccountsBtn")?.addEventListener("click", () => {
      dialog.close("accounts");
      openSettingsSection("accounts");
    }, { signal });

    installBtn?.addEventListener("click", async () => {
      if (installBtn.disabled || !window.api?.installLudusavi) return;
      installBtn.disabled = true;
      installBtn.textContent = "Installing…";
      try {
        const res = await window.api.installLudusavi();
        if (res?.ok) {
          currentState.ludusaviInstalled = true;
          updateAccountAndLudusaviBadges();
          notify("Ludusavi installed and ready for automatic save backups!", "#4CAF50");
          await markChecklistStepDone("saveBackups");
        } else {
          installBtn.disabled = false;
          installBtn.textContent = "Auto-Install Ludusavi";
          notify(res?.error || "Ludusavi install failed.", "#ff9800");
        }
      } catch (err) {
        installBtn.disabled = false;
        installBtn.textContent = "Auto-Install Ludusavi";
        notify(err?.message || "Ludusavi install failed.", "#ff9800");
      }
    }, { signal });

    byId("quickSetupBrowseLudusaviBtn")?.addEventListener("click", async () => {
      const chosen = await window.api?.selectExecutable?.();
      if (!chosen) return;
      await savePrefsPatch({ ludusaviPath: chosen, autoSaveBackupOnExit: true });
      currentState.ludusaviInstalled = true;
      updateAccountAndLudusaviBadges();
      notify("Ludusavi path saved.", "#4CAF50");
    }, { signal });

    presetChipsWrap?.addEventListener("click", (evt) => {
      const chip = evt.target.closest?.(".ds-qs-preset-chip");
      if (!chip?.dataset?.preset) return;
      selectedPreset = chip.dataset.preset;
      syncPresetChips();
    }, { signal });

    byId("quickSetupTestPopupBtn")?.addEventListener("click", () => {
      window.api?.showTestNotification?.({
        preset: selectedPreset,
        position: currentPrefs.position || "center-bottom",
        testPreset: true,
        previewState: "normal",
      });
      void markChecklistStepDone("popup");
    }, { signal });

    backBtn?.addEventListener("click", () => goToStep(step - 1), { signal });
    nextBtn?.addEventListener("click", () => goToStep(step + 1), { signal });
    closeBtn?.addEventListener("click", () => dialog.close("closed"), { signal });

    skipBtn?.addEventListener("click", async () => {
      try {
        await window.api?.skipBootOnboarding?.();
      } catch {}
      currentState.completed = true;
      dialog.close("skipped");
    }, { signal });

    finishBtn?.addEventListener("click", async () => {
      if (finishBtn.disabled) return;
      finishBtn.disabled = true;
      finishBtn.textContent = "Finishing…";
      const selectedPaths = folderItems.filter((f) => f.checked).map((f) => f.path);
      const autoSaveBackupOnExit = autoBackupCb ? autoBackupCb.checked : true;
      try {
        const res = await window.api?.applyBootOnboardingSelection?.({
          selectedPaths,
          preset: selectedPreset,
          autoSaveBackupOnExit,
        });
        currentState.completed = true;
        currentPrefs.preset = selectedPreset;
        currentPrefs.autoSaveBackupOnExit = autoSaveBackupOnExit;
        if (res?.ok) {
          const added = Number(res.created || 0);
          notify(
            added > 0
              ? `Setup complete! Added ${added} game${added === 1 ? "" : "s"} (fetching artwork in background).`
              : "Setup complete! You're ready to go.",
            "#4CAF50",
          );
          if (added > 0) await markChecklistStepDone("games");
        }
      } catch (err) {
        notify(err?.message || "Quick setup failed.", "#ff9800");
      } finally {
        finishBtn.disabled = false;
        finishBtn.textContent = "Finish & Open Library";
        dialog.close("finished");
        openChecklist(true);
      }
    }, { signal });

    goToStep(step);
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        if (wizardAc) {
          wizardAc.abort();
          wizardAc = null;
        }
        resolve(dialog.returnValue !== "closed");
      }, { once: true, signal });
      if (!dialog.open) dialog.showModal();
    });
  }

  async function maybeRunFirstSetup(prefetchedState) {
    const state = prefetchedState || (await fetchOnboardingState());
    if (!state?.required) return false;
    await readPrefs();
    return openQuickSetup(1);
  }

  // ---- 5-Step Interactive Spotlight Tour ----
  const TOUR_STEPS = [
    {
      targets: ["#dashboardBody .dash-card", "#dashboardBody", "#dashboardHeader"],
      title: "Your Game Library",
      body: "Launch games, track achievements, and view completion stats from your main library grid.",
    },
    {
      targets: ["#dashboardSearchInput", "#dashboardHeader"],
      title: "Search & Filter Fast",
      body: "Quickly search across games or filter by platform, completion status, and collections.",
    },
    {
      targets: ["#dashboardGameDetails", "#mainSavesBtn", "#dashboardMenuBackupSaves"],
      title: "Saves & Cross-PC Transfer",
      body: "Save manual checkpoints, auto-backup on exit, or export/import portable save bundles between PCs.",
    },
    {
      targets: ["#settingsBtn"],
      title: "Settings & Notification Studio",
      body: "Customize themes, Steam/Epic accounts, popup presets (Steam, PS5, Xbox), and overlays.",
    },
    {
      targets: ["#helpCenterBtn"],
      title: "Help & Quick Setup Anytime",
      body: "Reopen this tour, your Quick Start checklist, or the fast setup wizard anytime from here.",
    },
  ];

  function findVisibleTarget(selectors) {
    let candidate = null;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el || el.hidden || el.classList?.contains("hidden")) continue;
      if (el.offsetParent === null && sel !== "#helpCenterBtn") continue;
      candidate = el;
      break;
    }
    if (!candidate) return null;
    const style = getComputedStyle(candidate);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return null;
    }
    const rect = candidate.getBoundingClientRect();
    return rect.width > 8 && rect.height > 8 ? { el: candidate, rect } : null;
  }

  function renderTourStep() {
    const overlay = byId("noviumTourOverlay");
    const spotlight = byId("noviumTourSpotlight");
    const card = byId("noviumTourCard");
    const counter = byId("noviumTourStepCounter");
    const title = byId("noviumTourTitle");
    const body = byId("noviumTourBody");
    const backBtn = byId("noviumTourBackBtn");
    const nextBtn = byId("noviumTourNextBtn");
    if (!overlay || !spotlight || !card || !counter || !title || !body) return;

    const def = TOUR_STEPS[tourIndex];
    if (!def) return;
    counter.textContent = `${tourIndex + 1} / ${TOUR_STEPS.length}`;
    title.textContent = def.title;
    body.textContent = def.body;
    if (backBtn) backBtn.disabled = tourIndex === 0;
    if (nextBtn) nextBtn.textContent = tourIndex === TOUR_STEPS.length - 1 ? "Finish" : "Next";

    const match = findVisibleTarget(def.targets);
    const pad = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = card.offsetWidth || Math.min(360, vw - 32);
    const cardH = card.offsetHeight || 175;

    if (match) {
      const r = match.rect;
      const sTop = Math.max(4, r.top - pad);
      const sLeft = Math.max(4, r.left - pad);
      const sWidth = Math.min(vw - sLeft - 4, r.width + pad * 2);
      const sHeight = Math.min(vh - sTop - 4, r.height + pad * 2);
      spotlight.classList.remove("is-centered");
      spotlight.style.top = `${Math.round(sTop)}px`;
      spotlight.style.left = `${Math.round(sLeft)}px`;
      spotlight.style.width = `${Math.round(Math.max(16, sWidth))}px`;
      spotlight.style.height = `${Math.round(Math.max(16, sHeight))}px`;

      let cTop = sTop + sHeight + 14;
      if (cTop + cardH > vh - 12) {
        cTop = sTop - cardH - 14;
      }
      cTop = Math.min(vh - cardH - 12, Math.max(12, cTop));
      const cLeft = Math.min(vw - cardW - 12, Math.max(12, sLeft));
      card.style.top = `${Math.round(cTop)}px`;
      card.style.left = `${Math.round(cLeft)}px`;
    } else {
      spotlight.classList.add("is-centered");
      spotlight.style.width = "0px";
      spotlight.style.height = "0px";
      card.style.top = `${Math.max(12, Math.round((vh - cardH) / 2))}px`;
      card.style.left = `${Math.max(12, Math.round((vw - cardW) / 2))}px`;
    }
  }

  function stopTour(completed = false) {
    const overlay = byId("noviumTourOverlay");
    closeTopLayer(overlay);
    if (tourAc) {
      tourAc.abort();
      tourAc = null;
    }
    if (completed) {
      currentState.tutorialCompleted = true;
      void savePrefsPatch({ tutorialCompleted: true });
    }
  }

  function startTour() {
    const overlay = byId("noviumTourOverlay");
    if (!overlay) return;
    closeHelpPopover();
    if (tourAc) tourAc.abort();
    tourAc = new AbortController();
    const { signal } = tourAc;

    tourIndex = 0;
    openTopLayer(overlay);
    renderTourStep();

    byId("noviumTourBackBtn")?.addEventListener("click", () => {
      if (tourIndex > 0) {
        tourIndex -= 1;
        renderTourStep();
      }
    }, { signal });
    byId("noviumTourNextBtn")?.addEventListener("click", () => {
      if (tourIndex < TOUR_STEPS.length - 1) {
        tourIndex += 1;
        renderTourStep();
      } else {
        stopTour(true);
        notify("Tour complete! Click ? anytime to replay.", "#4CAF50");
      }
    }, { signal });
    byId("noviumTourSkipBtn")?.addEventListener("click", () => stopTour(true), { signal });
    let tourResizeRaf = 0;
    signal.addEventListener("abort", () => {
      if (tourResizeRaf) {
        cancelAnimationFrame(tourResizeRaf);
        tourResizeRaf = 0;
      }
    }, { once: true });
    window.addEventListener("resize", () => {
      if (tourResizeRaf) return;
      tourResizeRaf = requestAnimationFrame(() => {
        tourResizeRaf = 0;
        renderTourStep();
      });
    }, { signal });
    window.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        stopTour(true);
      } else if (evt.key === "ArrowRight") {
        if (tourIndex < TOUR_STEPS.length - 1) {
          tourIndex += 1;
          renderTourStep();
        }
      } else if (evt.key === "ArrowLeft") {
        if (tourIndex > 0) {
          tourIndex -= 1;
          renderTourStep();
        }
      }
    }, { signal });
    byId("noviumTourNextBtn")?.focus({ preventScroll: true });
  }

  // ---- Global Listeners & Init ----
  function bindGlobalListeners() {
    if (listenersBound) return;
    listenersBound = true;

    byId("helpCenterBtn")?.addEventListener("click", (evt) => {
      evt.stopPropagation();
      toggleHelpPopover();
    }, { signal: globalSignal });

    byId("helpActionTour")?.addEventListener("click", () => {
      closeHelpPopover();
      startTour();
    }, { signal: globalSignal });
    byId("helpActionChecklist")?.addEventListener("click", () => {
      closeHelpPopover();
      openChecklist(true);
    }, { signal: globalSignal });
    byId("helpActionQuickSetup")?.addEventListener("click", () => {
      closeHelpPopover();
      void openQuickSetup(1);
    }, { signal: globalSignal });
    byId("helpActionTransferSave")?.addEventListener("click", () => {
      closeHelpPopover();
      openTransferSaveFromHelp();
    }, { signal: globalSignal });

    document.addEventListener("click", (evt) => {
      const pop = byId("noviumHelpPopover");
      const btn = byId("helpCenterBtn");
      if (!pop || pop.classList.contains("hidden")) return;
      if (!pop.contains(evt.target) && evt.target !== btn && !btn?.contains?.(evt.target)) {
        closeHelpPopover();
      }
    }, { signal: globalSignal });

    document.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        closeHelpPopover();
      }
    }, { signal: globalSignal });

    byId("quickStartTogglePill")?.addEventListener("click", () => {
      const body = byId("quickStartBody");
      const pill = byId("quickStartTogglePill");
      if (!body || !pill) return;
      const expand = body.hidden;
      body.hidden = !expand;
      pill.setAttribute("aria-expanded", expand ? "true" : "false");
    }, { signal: globalSignal });

    byId("quickStartDismissBtn")?.addEventListener("click", () => {
      void dismissChecklist();
    }, { signal: globalSignal });

    byId("quickStartTourBtn")?.addEventListener("click", () => startTour(), { signal: globalSignal });

    window.addEventListener("novium:quickstart-progress", (evt) => {
      const stepId = evt?.detail?.step;
      if (stepId) void markChecklistStepDone(String(stepId));
    }, { signal: globalSignal });
  }

  async function initAfterDashboardReady() {
    bindGlobalListeners();
    if (initializedAfterReady) return;
    initializedAfterReady = true;
    await refreshChecklist();
  }

  bindGlobalListeners();

  return {
    initAfterDashboardReady,
    maybeRunFirstSetup,
    openQuickSetup,
    openChecklist,
    dismissChecklist,
    startTour,
    stopTour,
    refreshChecklist,
  };
})();
