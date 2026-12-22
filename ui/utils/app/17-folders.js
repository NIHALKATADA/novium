
      // ==== FOLDERS TAB – UI & IPC ====
      (function initFoldersTab() {
        const listEl = document.getElementById("foldersList");
        const addBtn = document.getElementById("foldersAddBtn");
        const rescanBtn = document.getElementById("foldersRescanBtn");

        if (!listEl || !addBtn || !rescanBtn) return;

        async function invoke(channel, ...args) {
          const folderMethodByChannel = {
            "folders:list": "list",
            "folders:add": "add",
            "folders:remove": "remove",
            "folders:block": "block",
            "folders:unblock": "unblock",
            "folders:rescan": "rescan",
          };
          const folderMethod = folderMethodByChannel[channel];
          if (
            folderMethod &&
            typeof window.folders?.[folderMethod] === "function"
          ) {
            return window.folders[folderMethod](...args);
          }
          if (window.api?.invoke) return window.api.invoke(channel, ...args);
          if (window.electron?.ipcRenderer?.invoke)
            return window.electron.ipcRenderer.invoke(channel, ...args);
          console.warn(
            tUi(
              "log.ipcInvokeBridgeMissing",
              "IPC invoke bridge not found for",
            ),
            channel,
          );
          return null;
        }

        function renderFoldersList(folders) {
          listEl.innerHTML = "";

          const arr = Array.isArray(folders) ? folders : [];
          if (arr.length === 0) {
            listEl.innerHTML = `<div class="hint" style="padding:12px;"><small>${tUi(
              "folders.empty",
              "No watched folders yet.",
            )}</small></div>`;
            return;
          }

          for (const f of arr) {
            const folderPath = typeof f === "string" ? f : f?.path;
            const blocked = typeof f === "object" && !!f?.blocked;
            const isDefault = typeof f === "object" && !!f?.isDefault;
            const exists = typeof f === "object" ? f?.exists !== false : true;

            const row = document.createElement("div");
            row.className = "wf-row";
            if (blocked) row.classList.add("wf-row--blocked");
            if (!exists) row.classList.add("wf-row--missing");
            row.setAttribute("role", "listitem");
            row.dataset.folder = folderPath;

            const pathEl = document.createElement("div");
            pathEl.className = "wf-path";
            pathEl.title = folderPath;
            if (blocked)
              pathEl.dataset.status = tUi("folders.statusIgnored", "Ignored");
            else if (!exists)
              pathEl.dataset.status = tUi("folders.statusMissing", "Missing");
            else delete pathEl.dataset.status;
            pathEl.textContent = folderPath;

            const actions = document.createElement("div");
            actions.className = "wf-actions";

            //BLOCK
            const btnBlock = document.createElement("button");
            btnBlock.className = blocked
              ? "icon-btn unblock"
              : "icon-btn block";
            btnBlock.title = blocked
              ? tUi("tooltip.folderResume", "Resume watching")
              : tUi("tooltip.folderIgnore", "Ignore this folder");
            btnBlock.setAttribute("aria-label", btnBlock.title);
            btnBlock.innerHTML = blocked
              ? faWithFallback("fa-solid fa-bell-slash", "🔕") // ignore
              : faWithFallback("fa-solid fa-bell", "🔔"); // active
            btnBlock.addEventListener("click", async () => {
              const channel = blocked ? "folders:unblock" : "folders:block";
              const res = await invoke(channel, folderPath);
              if (res?.ok) renderFoldersList(res.folders);
              else
                alert(
                  res?.error ||
                    tUi("alert.folderUpdateFailed", "Failed to update folder"),
                );
            });

            // EDIT (✎)
            const btnEdit = document.createElement("button");
            btnEdit.className = "icon-btn edit";
            btnEdit.title = tUi("tooltip.folderEdit", "Edit folder");
            btnEdit.setAttribute("aria-label", btnEdit.title);
            btnEdit.innerHTML = faWithFallback(
              "fa-regular fa-pen-to-square",
              "✎",
            );
            btnEdit.addEventListener("click", async () => {
              let next = null;
              if (typeof window.api?.selectFolder === "function") {
                next = await window.api.selectFolder();
              }
              if (!next || next === folderPath) return;
              const rem = await invoke("folders:remove", folderPath);
              if (!rem?.ok) {
                alert(
                  rem?.error ||
                    tUi(
                      "alert.folderReplaceRemoveFailed",
                      "Failed to replace folder (remove step).",
                    ),
                );
                return;
              }

              const add = await invoke("folders:add", next);
              if (!add?.ok) {
                alert(
                  add?.error ||
                    tUi(
                      "alert.folderReplaceAddFailed",
                      "Failed to replace folder (add step).",
                    ),
                );
                await invoke("folders:add", folderPath);
                return;
              }
              renderFoldersList(add.folders);
            });

            // REMOVE
            const btnRemove = document.createElement("button");
            btnRemove.className = "icon-btn remove";
            btnRemove.title = tUi("tooltip.folderRemove", "Remove folder");
            btnRemove.setAttribute("aria-label", btnRemove.title);
            btnRemove.innerHTML = faWithFallback(
              "fa-regular fa-trash-can",
              "🗑",
            );
            btnRemove.addEventListener("click", async () => {
              const res = await invoke("folders:remove", folderPath);
              if (res?.ok) renderFoldersList(res.folders);
              else
                alert(
                  resolveFolderError(
                    res,
                    "alert.folderRemoveFailed",
                    "Failed to remove folder",
                  ),
                );
            });
            if (isDefault) {
              btnRemove.style.display = "none";
              btnEdit.style.display = "none";
            }

            actions.append(btnEdit, btnRemove, btnBlock);
            row.append(pathEl, actions);
            listEl.appendChild(row);
          }
        }

        async function loadFolders() {
          try {
            const res = await invoke("folders:list");
            renderFoldersList(res?.folders || []);
          } catch (e) {
            console.warn(
              tUi("log.foldersLoadFailed", "Failed to load folders:"),
              e,
            );
            renderFoldersList([]);
          }
        }

        function resolveFolderError(res, fallbackKey, fallbackText) {
          if (res && res.errorCode) {
            return tUi(`alert.${res.errorCode}`, res?.error || fallbackText);
          }
          return res?.error || tUi(fallbackKey, fallbackText);
        }

        addBtn.addEventListener("click", async () => {
          try {
            const dir = await (window.api?.selectFolder?.() ||
              invoke("selectFolder"));
            if (!dir) return;
            const res = await invoke("folders:add", dir);
            if (res?.ok) renderFoldersList(res.folders || []);
            else
              alert(
                resolveFolderError(
                  res,
                  "alert.folderAddFailed",
                  "Failed to add folder",
                ),
              );
          } catch (e) {
            console.error(tUi("log.folderAddError", "Add folder error:"), e);
          }
        });

        rescanBtn.addEventListener("click", async () => {
          try {
            if (typeof window.openFoldersRescanModal === "function") {
              await window.openFoldersRescanModal();
              return;
            }
            const res = await invoke("folders:rescan");
            if (res?.ok) {
              renderFoldersList(res.folders || []);
            } else {
              alert(
                resolveFolderError(
                  res,
                  "alert.watcherRestartFailed",
                  "Failed to restart watchers",
                ),
              );
            }
          } catch (e) {
            console.error(tUi("log.folderRescanError", "Rescan error:"), e);
          }
        });

        document
          .getElementById("settingsBtn")
          ?.addEventListener("click", () => {
            setTimeout(loadFolders, 50);
          });

        window.refreshFoldersList = loadFolders;
        loadFolders();
      })();
