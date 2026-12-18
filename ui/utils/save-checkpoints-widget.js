"use strict";

/**
 * Shared Saves & Checkpoints UI widget used by both the Dashboard detail
 * sidebar and the Game Detail dialog so slot loading, manual checkpoints,
 * auto-save timestamps, renaming, and rollbacks share one code path.
 */
window.SaveCheckpointsWidget = (() => {
  const saveCache = new Map();
  let loadingConfig = "";

  const element = (tag, cls, value) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value != null) el.textContent = value;
    return el;
  };

  const button = (value, handler, cls = "", signal) => {
    const el = element("button", cls, value);
    el.type = "button";
    el.addEventListener("click", handler, signal ? { signal } : undefined);
    return el;
  };

  const formatSlotTime = value => {
    if (!value) return "—";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  function getCached(configName) {
    return saveCache.get(configName);
  }

  async function loadSlots({ configName, force = false, onLoaded }) {
    if (!configName || !window.api?.getSaveBackupSlots) return null;
    if (!force && saveCache.has(configName)) {
      onLoaded?.(saveCache.get(configName));
    }
    loadingConfig = configName;
    try {
      const res = await window.api.getSaveBackupSlots({ configName });
      if (loadingConfig === configName) loadingConfig = "";
      saveCache.set(configName, res || { slots: [] });
      onLoaded?.(saveCache.get(configName));
      return saveCache.get(configName);
    } catch {
      if (loadingConfig === configName) loadingConfig = "";
      return null;
    }
  }

  function render({ targetEl, configName, text = (_k, fallback) => fallback, signal, onReload }) {
    if (!targetEl || !configName) return;
    targetEl.replaceChildren();

    const headRow = element("div", "dashboard-saves-head");
    headRow.append(element("h4", "", text("saveBackup.sidebarTitle", "Saves & Checkpoints")));
    const cached = saveCache.get(configName);
    const autoTs = Number(cached?.lastAutoSaveAt || 0);
    const metaBadge = element(
      "span",
      "dashboard-saves-timestamp",
      autoTs > 0
        ? `Last exit save: ${formatSlotTime(autoTs)}`
        : text("saveBackup.noAutoSaveYet", "Backup on exit")
    );
    headRow.append(metaBadge);
    targetEl.append(headRow);

    const form = element("form", "dashboard-checkpoint-form");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "dashboard-checkpoint-input";
    nameInput.maxLength = 64;
    nameInput.placeholder = text("saveBackup.checkpointPlaceholder", "Checkpoint name (optional)…");
    nameInput.setAttribute("aria-label", text("saveBackup.checkpointName", "Checkpoint name"));

    const captureBtn = button(text("saveBackup.saveCheckpoint", "Save Checkpoint"), async () => {
      if (captureBtn.disabled) return;
      captureBtn.disabled = true;
      captureBtn.setAttribute("aria-busy", "true");
      try {
        const res = await window.api?.runSaveBackup?.({ configName, label: nameInput.value.trim(), kind: "manual" });
        if (res?.ok && res?.entry?.unchanged) {
          window.showNotification?.(text("saveBackup.unchanged", "Save files unchanged since latest slot."), "#78909c");
        } else if (res?.ok) {
          nameInput.value = "";
          window.showNotification?.(text("saveBackup.checkpointSaved", "Checkpoint saved."), "#4CAF50");
        } else {
          window.showNotification?.(res?.error || res?.entry?.error || "Save checkpoint failed.", "#ff9800");
        }
      } finally {
        captureBtn.disabled = false;
        captureBtn.removeAttribute("aria-busy");
        onReload?.(true);
      }
    }, "dashboard-checkpoint-btn", signal);

    form.addEventListener("submit", event => {
      event.preventDefault();
      captureBtn.click();
    }, signal ? { signal } : undefined);
    form.append(nameInput, captureBtn);
    targetEl.append(form);

    const cloudProvider = cached?.cloudProvider === "epic" || cached?.cloudProvider === "steam" ? cached.cloudProvider : "";
    const actionsRow = element("div", "dashboard-saves-cloud-row");
    if (cloudProvider) {
      const providerLabel = cloudProvider === "epic" ? "Epic" : "Steam";
      const pullBtn = button(
        text(`saveBackup.pull${providerLabel}Cloud`, `Pull ${providerLabel} Cloud to Drive`),
        async () => {
          if (pullBtn.disabled) return;
          pullBtn.disabled = true;
          pullBtn.setAttribute("aria-busy", "true");
          try {
            const pullFn = cloudProvider === "epic" ? window.api?.pullEpicCloudSaves : window.api?.pullSteamCloudSaves;
            let res = await pullFn?.({ configName });
            let freshlyConnectedSteam = false;
            if (res?.needsAuth && cloudProvider === "steam" && window.api?.connectSteamCloud) {
              const authRes = await window.api.connectSteamCloud();
              if (authRes?.connected) {
                freshlyConnectedSteam = true;
                res = await pullFn?.({ configName });
              }
            }
            if (res?.ok) {
              const count = Number(res.filesDownloaded || 0);
              const synced = res.entry?.cloudSynced;
              window.showNotification?.(
                synced
                  ? `Pulled ${count} ${providerLabel} Cloud save file${count === 1 ? "" : "s"} and synced to Google Drive.`
                  : `Pulled ${count} ${providerLabel} Cloud save file${count === 1 ? "" : "s"} to Ludusavi.`,
                "#4CAF50",
              );
              onReload?.(true);
            } else if (!res?.canceled) {
              window.showNotification?.(res?.error || `${providerLabel} Cloud pull failed.`, "#ff9800");
            }
            if (freshlyConnectedSteam && typeof window.openSteamCloudSyncDialog === "function") {
              void window.openSteamCloudSyncDialog({ askPermission: true, excludeConfigName: configName });
            }
          } finally {
            pullBtn.disabled = false;
            pullBtn.removeAttribute("aria-busy");
          }
        },
        "dashboard-save-mini-btn dashboard-cloud-pull-btn",
        signal,
      );
      actionsRow.append(pullBtn);
    }

    const parserNoteId = "dsSaveParserNote-" + Math.random().toString(36).slice(2, 7);
    let parserSummaryEl = null;
    if (typeof window.api?.inspectGameSaveParser === "function") {
      const parserBtn = button(
        text("saveBackup.inspectParser", "Inspect Save Parser"),
        async () => {
          if (parserBtn.disabled) return;
          parserBtn.disabled = true;
          parserBtn.setAttribute("aria-busy", "true");
          try {
            const info = await window.api.inspectGameSaveParser(configName);
            if (signal?.aborted || !parserSummaryEl?.isConnected) return;
            if (!info) {
              parserSummaryEl.hidden = false;
              parserSummaryEl.textContent = "Save parser inspection unavailable.";
              return;
            }
            const engines = Array.isArray(info.detectedEngines) && info.detectedEngines.length
              ? info.detectedEngines.join(", ")
              : "none detected";
            const specLabel = info.matchedSpecName || info.matchedSpecId || "Auto container scan";
            const filesCount = Number(info.filesScanned || 0);
            const inferredCount = Number(info.inferredCount || 0);
            const note = Array.isArray(info.formatNotes) && info.formatNotes[0] ? ` ${info.formatNotes[0]}` : "";
            parserSummaryEl.hidden = false;
            parserSummaryEl.textContent = `${specLabel} · Engine: ${engines} · ${filesCount} file${filesCount === 1 ? "" : "s"} scanned · ${inferredCount} inferred.${note}`;
          } catch {
            if (!signal?.aborted && parserSummaryEl?.isConnected) {
              parserSummaryEl.hidden = false;
              parserSummaryEl.textContent = "Save parser inspection unavailable.";
            }
          } finally {
            parserBtn.disabled = false;
            parserBtn.removeAttribute("aria-busy");
          }
        },
        "dashboard-save-mini-btn",
        signal,
      );
      parserBtn.setAttribute("aria-controls", parserNoteId);
      actionsRow.append(parserBtn);
    }

    if (actionsRow.childElementCount > 0) {
      targetEl.append(actionsRow);
    }
    parserSummaryEl = element("p", "hint dashboard-save-parser-note", "");
    parserSummaryEl.id = parserNoteId;
    parserSummaryEl.setAttribute("role", "status");
    parserSummaryEl.setAttribute("aria-live", "polite");
    parserSummaryEl.hidden = true;
    targetEl.append(parserSummaryEl);

    const slots = Array.isArray(cached?.slots) ? cached.slots : [];
    if (!cached && loadingConfig === configName) {
      targetEl.append(element("p", "hint", text("saveBackup.loadingSlots", "Loading rollback slots…")));
      return;
    }
    if (!slots.length) {
      targetEl.append(element("p", "hint", text("saveBackup.noSlots", "No backup slots yet. Exit saves rotate up to your slot limit (5-200, default 50); manual checkpoints stay protected.")));
      return;
    }

    const list = element("ul", "dashboard-save-slots");
    const kindMap = { manual: "Pinned", "auto-save": "Legacy Auto", exit: "Exit", "cloud-pull": "Cloud Sync", "game-archive": "Game Archive" };
    for (const slot of slots) {
      const li = element("li", "dashboard-save-slot");
      const mainInfo = element("div", "dashboard-save-slot-main");
      const titleRow = element("div", "dashboard-save-slot-title");
      const displayLabel = slot.label || formatSlotTime(slot.when) || slot.name;
      titleRow.append(element("span", "dashboard-save-slot-name", displayLabel));
      const kindTag = kindMap[slot.kind] || (slot.protected ? "Pinned" : "Backup");
      titleRow.append(element("span", `dashboard-save-slot-kind kind-${slot.kind || "backup"}`, kindTag));
      mainInfo.append(titleRow, element("div", "dashboard-save-slot-sub", formatSlotTime(slot.when)));

      const rowActions = element("div", "dashboard-save-slot-actions");
      if (!slot.readOnly) {
        const renameBtn = button(text("common.rename", "Rename"), () => {
          const existingEdit = li.querySelector(".dashboard-save-rename-form");
          if (existingEdit) {
            existingEdit.remove();
            return;
          }
          const rForm = element("form", "dashboard-save-rename-form");
          const rInput = document.createElement("input");
          rInput.type = "text";
          rInput.maxLength = 64;
          rInput.value = slot.label || "";
          const renamePlaceholder = text("saveBackup.renamePlaceholder", "Label this save slot…");
          rInput.placeholder = renamePlaceholder;
          rInput.setAttribute("aria-label", renamePlaceholder);
          const rSave = button(text("common.save", "Save"), async () => {
            await window.api?.renameSaveBackupSlot?.({ configName, backupName: slot.name, label: rInput.value.trim() });
            onReload?.(true);
          }, "dashboard-save-mini-btn", signal);
          rForm.addEventListener("submit", event => {
            event.preventDefault();
            rSave.click();
          }, signal ? { signal } : undefined);
          rForm.append(rInput, rSave);
          li.append(rForm);
          rInput.focus();
        }, "dashboard-save-mini-btn", signal);
        rowActions.append(renameBtn);
      }

      const restoreSlotBtn = button(text("saveBackup.restoreSlot", "Rollback"), async () => {
        const slotLabel = slot.label || formatSlotTime(slot.when) || slot.name;
        const confirmed = await window.showAppConfirm?.({
          title: text("saveBackup.restoreConfirmTitle", "Restore game saves?"),
          message: `Roll back saves for ${configName} to "${slotLabel}"?`,
          detail: text("saveBackup.restoreConfirmDetail", "Existing save files on disk for this game will be overwritten by this backup."),
          okText: text("saveBackup.restoreSlot", "Rollback"),
          cancelText: text("appConfirmCancelBtn", "Cancel"),
        });
        if (!confirmed) return;
        const res = await window.api?.restoreSaveBackup?.({ configName, backupName: slot.name });
        window.showNotification?.(
          res?.ok ? `Rolled back to ${slotLabel}.` : (res?.error || "Rollback failed."),
          res?.ok ? "#4CAF50" : "#ff9800"
        );
      }, "dashboard-save-mini-btn is-restore", signal);

      rowActions.append(restoreSlotBtn);
      li.append(mainInfo, rowActions);
      list.append(li);
    }
    targetEl.append(list);
  }

  return { getCached, loadSlots, render };
})();
