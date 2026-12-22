"use strict";

/**
 * Shared Saves & Checkpoints UI widget used by both the Dashboard detail
 * sidebar and the Game Detail dialog so slot loading, manual checkpoints,
 * auto-save timestamps, renaming, and rollbacks share one code path.
 */
window.SaveCheckpointsWidget = (() => {
  const HIDE_ARCHIVES_KEY = "novium.hideGameArchives";
  const saveCache = new Map();
  const savingConfigs = new Set();
  const draftLabels = new Map();
  let loadingConfig = "";
  let hideGameArchives = (() => {
    try {
      return window.localStorage?.getItem(HIDE_ARCHIVES_KEY) === "1";
    } catch {
      return false;
    }
  })();

  const setHideGameArchives = next => {
    hideGameArchives = Boolean(next);
    try {
      window.localStorage?.setItem(HIDE_ARCHIVES_KEY, hideGameArchives ? "1" : "0");
    } catch {
      // Ignore storage quota/sandbox errors; in-memory state still updates.
    }
  };

  const isGameArchiveSlot = slot =>
    slot?.kind === "game-archive" || String(slot?.name || "").startsWith("native-save::");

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
    const metaText = cached?.cloudSyncing
      ? text("saveBackup.cloudSyncing", "Syncing to cloud…")
      : (autoTs > 0
        ? `Last exit save: ${formatSlotTime(autoTs)}`
        : text("saveBackup.noAutoSaveYet", "Backup on exit"));
    const metaBadge = element(
      "span",
      "dashboard-saves-timestamp",
      metaText
    );
    headRow.append(metaBadge);
    targetEl.append(headRow);

    const isSaving = savingConfigs.has(configName);
    const form = element("form", "dashboard-checkpoint-form");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "dashboard-checkpoint-input";
    nameInput.maxLength = 64;
    nameInput.value = draftLabels.get(configName) || "";
    nameInput.placeholder = text("saveBackup.checkpointPlaceholder", "Checkpoint name (optional)…");
    nameInput.setAttribute("aria-label", text("saveBackup.checkpointName", "Checkpoint name"));
    nameInput.addEventListener("input", () => {
      draftLabels.set(configName, nameInput.value);
    }, signal ? { signal } : undefined);

    const captureBtn = button(
      isSaving
        ? text("saveBackup.savingCheckpoint", "Saving…")
        : text("saveBackup.saveCheckpoint", "Save Checkpoint"),
      async () => {
      if (captureBtn.disabled || savingConfigs.has(configName)) return;
      savingConfigs.add(configName);
      captureBtn.disabled = true;
      captureBtn.setAttribute("aria-busy", "true");
      captureBtn.textContent = text("saveBackup.savingCheckpoint", "Saving…");
      try {
        const typedLabel = (nameInput.value || draftLabels.get(configName) || "").trim();
        const res = await window.api?.runSaveBackup?.({ configName, label: typedLabel, kind: "manual" });
        const cloudErr = res?.entry?.cloudError || res?.cloudError || "";
        const cloudSyncing = Boolean(res?.entry?.cloudSyncing);
        if (res?.ok && cloudErr) {
          window.showNotification?.(`Local backup OK, but cloud sync failed: ${cloudErr}`, "#ff9800");
        } else if (res?.ok && res?.entry?.unchanged) {
          if (typedLabel) {
            nameInput.value = "";
            draftLabels.delete(configName);
            window.showNotification?.(
              cloudSyncing
                ? text("saveBackup.labelPinnedCloud", "Checkpoint label saved locally. Syncing to cloud in background…")
                : text("saveBackup.labelPinned", "Checkpoint label saved on latest local backup slot."),
              "#4CAF50"
            );
          } else {
            window.showNotification?.(
              cloudSyncing
                ? text("saveBackup.unchangedCloud", "Local backup already exists. Syncing to cloud in background…")
                : text("saveBackup.unchanged", "Local save files are already backed up (unchanged since latest slot)."),
              cloudSyncing ? "#4CAF50" : "#78909c"
            );
          }
        } else if (res?.ok) {
          nameInput.value = "";
          draftLabels.delete(configName);
          window.showNotification?.(
            cloudSyncing
              ? text("saveBackup.checkpointSavedCloud", "Checkpoint saved locally. Syncing to cloud in background…")
              : text("saveBackup.checkpointSaved", "Checkpoint saved."),
            "#4CAF50"
          );
        } else {
          window.showNotification?.(res?.error || res?.entry?.error || "Save checkpoint failed.", "#ff9800");
        }
      } catch (err) {
        window.showNotification?.(err?.message || "Save checkpoint failed.", "#ff9800");
      } finally {
        savingConfigs.delete(configName);
        captureBtn.disabled = false;
        captureBtn.removeAttribute("aria-busy");
        captureBtn.textContent = text("saveBackup.saveCheckpoint", "Save Checkpoint");
        saveCache.delete(configName);
        onReload?.(true);
      }
    }, "dashboard-checkpoint-btn", signal);
    if (isSaving) {
      captureBtn.disabled = true;
      captureBtn.setAttribute("aria-busy", "true");
    }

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

    const slots = Array.isArray(cached?.slots) ? cached.slots : [];
    const archiveSlots = slots.filter(isGameArchiveSlot);
    const visibleSlots = hideGameArchives ? slots.filter(slot => !isGameArchiveSlot(slot)) : slots;
    const deletableSlots = slots.filter(slot => !slot.readOnly);
    if (deletableSlots.length > 0 && typeof window.api?.deleteSaveBackupSlot === "function") {
      const deleteAllBtn = button(
        text("saveBackup.deleteAll", "Delete All Backups"),
        async () => {
          if (deleteAllBtn.disabled) return;
          const confirmOpts = {
            title: text("saveBackup.deleteAllConfirmTitle", "Delete all save backups?"),
            message: `Delete all ${deletableSlots.length} backed-up save slot${deletableSlots.length === 1 ? "" : "s"} for ${configName}?`,
            detail: text(
              "saveBackup.deleteAllConfirmDetail",
              "This removes local Ludusavi backup slots and pinned checkpoints for this game. Your live game save files and built-in game archives are not deleted."
            ),
            okText: text("saveBackup.deleteAllConfirmOk", "Delete All"),
            cancelText: text("appConfirmCancelBtn", "Cancel"),
          };
          const confirmed = Boolean(await window.showAppConfirm?.(confirmOpts));
          if (!confirmed) return;
          deleteAllBtn.disabled = true;
          deleteAllBtn.setAttribute("aria-busy", "true");
          try {
            const res = await window.api.deleteSaveBackupSlot({ configName, deleteAll: true });
            if (res?.ok) {
              const count = Number(res.deletedCount || deletableSlots.length);
              window.showNotification?.(
                `Deleted ${count} save backup${count === 1 ? "" : "s"} for ${configName}.`,
                "#4CAF50"
              );
              saveCache.delete(configName);
              onReload?.(true);
            } else {
              window.showNotification?.(res?.error || "Failed to delete save backups.", "#ff9800");
            }
          } finally {
            deleteAllBtn.disabled = false;
            deleteAllBtn.removeAttribute("aria-busy");
          }
        },
        "dashboard-save-mini-btn is-danger",
        signal,
      );
      actionsRow.append(deleteAllBtn);
    }

    if (archiveSlots.length > 0) {
      const toggleLabel = hideGameArchives
        ? `${text("saveBackup.showGameArchives", "Show Game Archives")} (${archiveSlots.length})`
        : `${text("saveBackup.hideGameArchives", "Hide Game Archives")} (${archiveSlots.length})`;
      const toggleArchivesBtn = button(
        toggleLabel,
        () => {
          setHideGameArchives(!hideGameArchives);
          render({ targetEl, configName, text, signal, onReload });
        },
        "dashboard-save-mini-btn",
        signal,
      );
      toggleArchivesBtn.setAttribute("aria-pressed", hideGameArchives ? "true" : "false");
      toggleArchivesBtn.title = text(
        "saveBackup.gameArchiveBadgeTooltip",
        "Created by the game itself inside its own save folder (not a Novium backup)."
      );
      actionsRow.append(toggleArchivesBtn);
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
    if (archiveSlots.length > 0) {
      const noteCopy = hideGameArchives
        ? (archiveSlots.length === 1
            ? text(
                "saveBackup.gameArchiveHiddenNoteOne",
                "1 Game Archive entry hidden (created by the game itself inside its own save folder, not by Novium)."
              )
            : `${archiveSlots.length} ${text(
                "saveBackup.gameArchiveHiddenNote",
                "Game Archive entries hidden (created by the game itself inside its own save folder, not by Novium)."
              )}`)
        : text(
            "saveBackup.gameArchiveNote",
            "Note: \"Game Archive\" entries are created by the game itself inside its own save folder (not by Novium). You can roll back to them or delete them permanently."
          );
      targetEl.append(element("p", "hint dashboard-save-archive-note", noteCopy));
    }
    if (!visibleSlots.length && archiveSlots.length > 0) {
      targetEl.append(
        element(
          "p",
          "hint",
          text(
            "saveBackup.allSlotsHidden",
            "All listed saves are built-in game archives and are currently hidden. Click \"Show Game Archives\" above to view them."
          )
        )
      );
      return;
    }
    for (const slot of visibleSlots) {
      const isGameArchive = isGameArchiveSlot(slot);
      const li = element("li", "dashboard-save-slot");
      const mainInfo = element("div", "dashboard-save-slot-main");
      const titleRow = element("div", "dashboard-save-slot-title");
      const displayLabel = slot.label || formatSlotTime(slot.when) || slot.name;
      titleRow.append(element("span", "dashboard-save-slot-name", displayLabel));
      const kindTag = kindMap[slot.kind] || (slot.protected ? "Pinned" : "Backup");
      const kindBadge = element("span", `dashboard-save-slot-kind kind-${slot.kind || "backup"}`, kindTag);
      if (isGameArchive) {
        kindBadge.title = text(
          "saveBackup.gameArchiveBadgeTooltip",
          "Created by the game itself inside its own save folder (not a Novium backup)."
        );
      }
      titleRow.append(kindBadge);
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
        const parsedMs = (() => {
          if (typeof slot.when === "number" && Number.isFinite(slot.when)) {
            return slot.when > 10_000_000_000 ? slot.when : slot.when * 1000;
          }
          const t = Date.parse(String(slot.when || ""));
          return Number.isFinite(t) ? t : 0;
        })();
        const cutoffUnixSec = parsedMs > 0 ? Math.floor(parsedMs / 1000) : 0;
        const confirmOpts = {
          title: text("saveBackup.restoreConfirmTitle", "Restore game saves?"),
          message: `Roll back saves for ${configName} to "${slotLabel}"?`,
          detail: text(
            "saveBackup.restoreConfirmDetail",
            "Existing save files on disk for this game will be overwritten by this backup. Leave the checkbox off to keep your unlocked achievements."
          ),
          okText: text("saveBackup.restoreSlot", "Rollback"),
          cancelText: text("appConfirmCancelBtn", "Cancel"),
          checkboxLabel: cutoffUnixSec > 0
            ? text(
                "saveBackup.resetAchievementsCheckbox",
                "Also reset local achievements earned after this backup (emulator saves only; saves a .bak copy)"
              )
            : undefined,
          checkboxDefault: false,
        };
        let confirmed = false;
        let resetAchievements = false;
        if (typeof window.safeConfirmWithCheckbox === "function") {
          const outcome = await window.safeConfirmWithCheckbox(confirmOpts);
          confirmed = Boolean(outcome?.confirmed);
          resetAchievements = Boolean(outcome?.checked);
        } else {
          confirmed = Boolean(await window.showAppConfirm?.(confirmOpts));
        }
        if (!confirmed) return;
        const res = await window.api?.restoreSaveBackup?.({
          configName,
          backupName: slot.name,
          resetAchievements,
          resetAchievementsAfterSec: cutoffUnixSec > 0 ? cutoffUnixSec : undefined,
        });
        let msg = res?.ok ? `Rolled back to ${slotLabel}.` : (res?.error || "Rollback failed.");
        if (res?.ok && resetAchievements) {
          const ar = res.achievementsReset;
          if (ar?.resetCount > 0) {
            msg += ` Reset ${ar.resetCount} achievement${ar.resetCount === 1 ? "" : "s"} (restart the game if it is running).`;
          } else if (ar?.skippedReason) {
            msg += ` ${ar.skippedReason}`;
          } else if (ar?.error) {
            msg += ` Achievement reset error: ${ar.error}`;
          } else {
            msg += " No newer achievements found to reset.";
          }
        }
        window.showNotification?.(msg, res?.ok ? "#4CAF50" : "#ff9800");
      }, "dashboard-save-mini-btn is-restore", signal);

      rowActions.append(restoreSlotBtn);
      if ((!slot.readOnly || isGameArchive) && typeof window.api?.deleteSaveBackupSlot === "function") {
        const deleteSlotBtn = button(text("common.delete", "Delete"), async () => {
          if (deleteSlotBtn.disabled) return;
          const slotLabel = slot.label || formatSlotTime(slot.when) || slot.name;
          const confirmOpts = isGameArchive
            ? {
                title: text("saveBackup.deleteArchiveConfirmTitle", "Delete game archive save permanently?"),
                message: `Delete the game's own archive "${slotLabel}" for ${configName}?`,
                detail: text(
                  "saveBackup.deleteArchiveConfirmDetail",
                  "WARNING: This save archive was created by the game itself and lives inside the game's own save folder on disk (not in Novium's backups). Deleting it cannot be undone. Your active save file is not deleted. Close the game first before deleting."
                ),
                okText: text("saveBackup.deleteArchiveConfirmOk", "Delete Archive"),
                cancelText: text("appConfirmCancelBtn", "Cancel"),
              }
            : {
                title: text("saveBackup.deleteConfirmTitle", "Delete save backup?"),
                message: `Delete backup "${slotLabel}" for ${configName}?`,
                detail: text(
                  "saveBackup.deleteConfirmDetail",
                  "This permanently deletes this local backup slot and any pinned checkpoint copy. Your live game save files are not touched."
                ),
                okText: text("common.delete", "Delete"),
                cancelText: text("appConfirmCancelBtn", "Cancel"),
              };
          const confirmed = Boolean(await window.showAppConfirm?.(confirmOpts));
          if (!confirmed) return;
          deleteSlotBtn.disabled = true;
          deleteSlotBtn.setAttribute("aria-busy", "true");
          try {
            const payload = isGameArchive
              ? { configName, backupName: slot.name, confirmGameArchive: true }
              : { configName, backupName: slot.name };
            const res = await window.api.deleteSaveBackupSlot(payload);
            if (res?.ok) {
              window.showNotification?.(
                isGameArchive
                  ? `Deleted game archive "${slotLabel}".`
                  : `Deleted backup "${slotLabel}".`,
                "#4CAF50"
              );
              saveCache.delete(configName);
              onReload?.(true);
            } else {
              window.showNotification?.(
                res?.error || (isGameArchive ? "Failed to delete game archive." : "Failed to delete backup."),
                "#ff9800"
              );
            }
          } catch (err) {
            window.showNotification?.(
              err?.message || (isGameArchive ? "Failed to delete game archive." : "Failed to delete backup."),
              "#ff9800"
            );
          } finally {
            deleteSlotBtn.disabled = false;
            deleteSlotBtn.removeAttribute("aria-busy");
          }
        }, "dashboard-save-mini-btn is-danger", signal);
        rowActions.append(deleteSlotBtn);
      }
      li.append(mainInfo, rowActions);
      list.append(li);
    }
    targetEl.append(list);
  }

  return { getCached, loadSlots, render };
})();
