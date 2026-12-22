
      // Zoom model:
      // - __userZoom: preference from UI dropdown.
      // - __effectiveZoom: webContents zoom (userZoom / display scale).
      let __userZoom = 1;
      let __effectiveZoom = 1;
      // Extra size boost only for fullscreen + 200% zoom (requested behavior).
      const DASH_FULLSCREEN_ZOOM200_THRESHOLD = 1.99;
      const DASH_FULLSCREEN_ZOOM200_BOOST = 1.3;
      const ZOOM_LOG_EPS = 0.001;
      let __lastZoomLog = null;
      let __isMaximized = false;
      let __displayWorkArea = null;

      const refreshDisplayWorkArea = async () => {
        if (!window.api?.getDisplayWorkArea) return;
        try {
          const metrics = await window.api.getDisplayWorkArea();
          if (
            metrics &&
            typeof metrics.width === "number" &&
            typeof metrics.height === "number"
          ) {
            __displayWorkArea = metrics;
          }
        } catch {}
      };

      const getViewportDimensions = () => {
        const viewport = {
          width:
            document.documentElement?.clientWidth || window.innerWidth || 0,
          height:
            document.documentElement?.clientHeight || window.innerHeight || 0,
        };

        if (
          __displayWorkArea &&
          typeof __displayWorkArea.width === "number" &&
          typeof __displayWorkArea.height === "number"
        ) {
          const zoom = Math.max(__effectiveZoom || 1, 0.01);
          viewport.width = Math.min(
            viewport.width,
            __displayWorkArea.width / zoom,
          );
          viewport.height = Math.min(
            viewport.height,
            __displayWorkArea.height / zoom,
          );
        } else if (window.visualViewport) {
          viewport.width = Math.min(
            viewport.width,
            window.visualViewport.width,
          );
          viewport.height = Math.min(
            viewport.height,
            window.visualViewport.height,
          );
        }

        return viewport;
      };
      function computeDashSize() {
        const { width: vw, height: vh } = getViewportDimensions();
        const baseW = Math.min(
          __isMaximized ? 1600 : 1400,
          Math.max(860, (__isMaximized ? 0.995 : 0.98) * vw),
        );
        const baseH = Math.min(
          __isMaximized ? 1180 : 1080,
          Math.max(560, (__isMaximized ? 0.97 : 0.92) * vh),
        );

        let factor = 1;
        const zoom = Math.max(__userZoom || 1, 0.01);
        if (Math.abs(zoom - 1) > 0.001) {
          factor = 1 / zoom;
          if (zoom <= 0.75) {
            factor *= 0.9;
          } else if (zoom == 1.25) {
            factor *= 1.3;
          } else if (zoom >= 1.25) {
            factor *= 1.5;
          }
        }
        if (__isMaximized && __userZoom >= DASH_FULLSCREEN_ZOOM200_THRESHOLD) {
          factor *= DASH_FULLSCREEN_ZOOM200_BOOST;
        }

        return {
          width: Math.round(baseW * factor),
          height: Math.round(baseH * factor),
        };
      }

      function applyDashSize() {
        const panel = document.getElementById("dashboardPanel");
        if (!panel) return;

        const { width: vw, height: vh } = getViewportDimensions();

        const baseW = __isMaximized ? vw : Math.max(820, 0.94 * vw);
        const baseH = __isMaximized ? vh : Math.max(520, 0.86 * vh);
        let factor = 1;
        const zoom = Math.max(__userZoom || 1, 0.01);
        if (Math.abs(zoom - 1) > 0.001) {
          factor = 1 / zoom;
          if (zoom <= 0.75) {
            factor *= 0.9;
          } else if (zoom == 1.25) {
            factor *= 1.3;
          } else if (zoom >= 1.25) {
            factor *= 1.5;
          }
        }
        if (__isMaximized && __userZoom >= DASH_FULLSCREEN_ZOOM200_THRESHOLD) {
          factor *= DASH_FULLSCREEN_ZOOM200_BOOST;
        }

        const padX = __isMaximized
          ? Math.max(3, vw * 0.02)
          : Math.max(12, vw * 0.02);
        const padY = __isMaximized
          ? Math.max(85, vh * 0.04)
          : Math.max(12, vh * 0.02);

        const availableW = Math.max(0, Math.floor(vw - padX));
        const availableH = Math.max(0, Math.floor(vh - padY));

        let width = Math.min(Math.round(baseW * factor), availableW);
        let height = Math.min(Math.round(baseH * factor), availableH);

        if ((__userZoom || 1) >= DASH_FULLSCREEN_ZOOM200_THRESHOLD) {
          const maxNormalWidth = __isMaximized
            ? availableW
            : Math.max(660, Math.min(880, availableW - 60));
          const maxNormalHeight = __isMaximized
            ? availableH
            : Math.max(740, Math.min(900, availableH - 80));
          width = Math.min(width, maxNormalWidth);
          height = Math.min(height, maxNormalHeight);
        }

        width = Math.max(0, Math.floor(width));
        height = Math.max(0, Math.floor(height));

        const overlay = document.getElementById("dashboardOverlay");
        const root = document.documentElement;
        const topbarHeight =
          Number.parseFloat(
            getComputedStyle(root).getPropertyValue("--topbar-height"),
          ) || 0;
        const hostWidth = Math.max(
          0,
          Math.floor(overlay?.clientWidth || root?.clientWidth || vw),
        );
        const hostHeight = Math.max(
          0,
          Math.floor(
            overlay?.clientHeight ||
              Math.max(0, (root?.clientHeight || vh) - topbarHeight),
          ),
        );

        width = Math.min(width, hostWidth);
        height = Math.min(height, hostHeight);

        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
        panel.style.left = `${Math.max(
          0,
          Math.round((hostWidth - width) / 2),
        )}px`;
        panel.style.top = `${Math.max(
          0,
          Math.round((hostHeight - height) / 2),
        )}px`;
      }
      let dashboardLayoutFrame = 0;
      function scheduleDashSize() {
        if (dashboardLayoutFrame) {
          cancelAnimationFrame(dashboardLayoutFrame);
        }
        dashboardLayoutFrame = requestAnimationFrame(() => {
          dashboardLayoutFrame = 0;
          applyDashSize();
        });
      }
      (window.electron?.ipcRenderer?.on || window.api?.on)?.(
        "configs:changed",
        async () => {
          try {
            const cfgs = await window.api.loadConfigs();
            const normalizedCfgs = normalizeConfigList(cfgs);
            settingsStatsConfigs = normalizedCfgs;
            if (settingsStatsActive) renderSettingsStats();
            rememberCoverNamesFromList(normalizedCfgs);
            if (typeof renderConfigs === "function")
              renderConfigs(normalizedCfgs);
            if (typeof reloadConfigsDropdown === "function")
              await reloadConfigsDropdown(true);
            if (window.__dashboardOpen) {
              await buildDashboard();
            } else {
              window.__dashboardNeedsRebuild = true;
            }
          } catch (e) {
            console.warn(
              tUi(
                "log.refreshConfigsOnChangedFailed",
                "Failed to refresh configs on configs:changed:",
              ),
              e,
            );
          }
        },
      );

      window.api?.on?.("zoom-factor-changed", (z) => {
        const payload = z || {};
        const userZoom =
          Number(payload.userZoom ?? (typeof z === "number" ? z : NaN)) || 1;
        const effectiveZoom =
          Number(payload.effectiveZoom ?? (typeof z === "number" ? z : NaN)) ||
          1;
        __userZoom = userZoom;
        __effectiveZoom = effectiveZoom;
        document.body.dataset.zoom = String(Math.round(__userZoom * 100));
        document.body.dataset.effectiveZoom = String(
          Math.round(__effectiveZoom * 100),
        );
        const scaleFactor =
          __effectiveZoom > 0 ? __userZoom / __effectiveZoom : 1;
        const next = {
          userZoom: __userZoom,
          effectiveZoom: __effectiveZoom,
          scaleFactor,
        };
        const shouldLog =
          !__lastZoomLog ||
          Math.abs(__lastZoomLog.userZoom - next.userZoom) > ZOOM_LOG_EPS ||
          Math.abs(__lastZoomLog.effectiveZoom - next.effectiveZoom) >
            ZOOM_LOG_EPS ||
          Math.abs(__lastZoomLog.scaleFactor - next.scaleFactor) > ZOOM_LOG_EPS;
        if (shouldLog) {
          __lastZoomLog = next;
          console.info("zoom:ui", next);
        }
        refreshDisplayWorkArea().finally(scheduleDashSize);
        try {
          __updateAchStatsResponsive?.();
        } catch {}
      });

      window.electron?.ipcRenderer?.on?.("window-state-change", (isMax) => {
        __isMaximized = !!isMax;
        document.body.classList.toggle("window-maximized", __isMaximized);
        refreshDisplayWorkArea().finally(scheduleDashSize);
      });

      window.electron?.ipcRenderer?.on?.(
        "window-fullscreen-change",
        (isFullscreen) => {
          __isMaximized = !!isFullscreen;
          document.body.classList.toggle("window-maximized", __isMaximized);
          refreshDisplayWorkArea().finally(scheduleDashSize);
        },
      );

      const zoomDd = document.getElementById("app-zoom-dropdown");
      if (zoomDd) {
        zoomDd.addEventListener("change", (e) => {
          const z = parseFloat(e.target.value) || 1;
          __userZoom = z;
          document.body.dataset.zoom = String(
            Math.round((__userZoom || 1) * 100),
          );
          document.body.dataset.effectiveZoom = String(
            Math.round((__userZoom || 1) * 100),
          );
          scheduleDashSize();
          window.api.setZoom(z);
          if (isSettingsOpen()) {
            requestAnimationFrame(() =>
              applySettingsModalLayout({ useSavedSize: false }),
            );
          }
        });
      }

      window.addEventListener("resize", () => {
        refreshDisplayWorkArea().finally(scheduleDashSize);
        try {
          __updateAchStatsResponsive?.();
        } catch {}
      });
      refreshDisplayWorkArea().finally(scheduleDashSize);
      const dashboard = document.getElementById("dashboardOverlay");
      const dashboardBody = document.getElementById("dashboardBody");
      let dashboardScrollTop = 0;

      (function hookDashOpen() {
        const dashboard = document.getElementById("dashboardOverlay");
        const gridEl = document.getElementById("dashboardGrid");
        const btnToggle = document.getElementById("toggleDashboardBtn");
        const btnClose = document.getElementById("closeDashboard");
        if (!btnToggle || !dashboard) return;

        if (window.__dashHandlersBound) return;
        window.__dashHandlersBound = true;

        const onOpen = (e) => {
          e.preventDefault();
          window.openDashboard?.();
        };
        const onClose = (e) => {
          e.preventDefault();
          window.closeDashboard?.();
        };

        btnToggle.addEventListener("click", onOpen);
        btnClose?.addEventListener("click", onClose);
        dashboard.addEventListener("click", (e) => {
          if (
            e.target === dashboard &&
            String(document.getElementById("configList")?.value || "").trim()
          ) {
            onClose(e);
          }
        });

        window.addEventListener("DOMContentLoaded", async () => {
          try {
            await loadPreferencesCached();
            const prefs = getCachedPreferences();
            __userZoom = Number(prefs?.windowZoomFactor || 1) || 1;
            __effectiveZoom = __userZoom;
          } catch {}
          scheduleDashSize();
          try {
            __updateAchStatsResponsive?.();
          } catch {}
        });
      })();
      // === achStats: responsive width guard (robust) ===
      (function makeAchStatsResponsive() {
        const stats = document.getElementById("achStats");
        if (!stats) return;
        const leftTop = document.getElementById("toggleDashboardBtn");
        const leftBot = document.getElementById("toggleBtn");
        const playBtn = document.getElementById("playBtn");

        function getFrame() {
          const vw =
            window.innerWidth || document.documentElement.clientWidth || 0;
          const frameW = Math.min(1100, Math.max(0, vw - 80));
          const frameLeft = (vw - frameW) / 2;
          return { left: frameLeft, right: frameLeft + frameW, width: frameW };
        }

        let bootGatingActive = true;
        let bootUpdateDone = false;
        let bootCompleteHandled = false;

        const isBootingNow = () =>
          document.body.classList.contains("booting") ||
          window.__bootUiReady === false;

        const allowBootUpdate = () => {
          if (!bootGatingActive) return true;
          if (bootUpdateDone) return false;
          bootUpdateDone = true;
          return true;
        };

        const runPostBootUpdates = () => {
          if (bootCompleteHandled) return;
          bootCompleteHandled = true;
          bootGatingActive = false;
          bootUpdateDone = false;
          requestAnimationFrame(() => {
            update();
            setTimeout(update, 100);
          });
        };

        function update() {
          if (!allowBootUpdate()) return;
          try {
            // The hero is a flex card now: the stats block sits inside the
            // hero identity column and can no longer overlap surrounding
            // controls, so the legacy centered width clamp is obsolete.
            stats.style.maxWidth = "";
          } catch {
            stats.style.maxWidth = "";
          }
        }

        // Expose and schedule safely so first layout has happened
        window.__updateAchStatsResponsive = update;

        if (isBootingNow()) {
          requestAnimationFrame(() => update());
        } else {
          requestAnimationFrame(() => {
            update();
            setTimeout(update, 60);
          });
          window.addEventListener("load", () => setTimeout(update, 0), {
            once: true,
          });
        }

        window.api?.on?.("boot:complete", runPostBootUpdates);
        window.api
          ?.getBootStatus?.()
          .then((status) => {
            if (status?.bootDone) {
              runPostBootUpdates();
            }
          })
          .catch(() => {});
      })();

      function sanitizeConfigName(raw) {
        const s = String(raw || "")
          .replace(/[\\/\\:*?"<>|]/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .replace(/[. ]+$/, "");
        const base = s || "config";
        return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)
          ? `_${base}`
          : base;
      }

      const pendingFileUpdateRetry = new Map();
      async function handleAchievementsFileUpdated(payload, isRetry = false) {
        try {
          const { appid, configName } = payload || {};
          const cfg =
            configName || document.getElementById("configList")?.value;
          const selectedConfigRaw =
            document.getElementById("configList")?.value || "";
          const selectedConfig = sanitizeConfigName(selectedConfigRaw);
          const cfgSanitized = sanitizeConfigName(cfg);
          const sameAsActive =
            selectedConfig && cfgSanitized && selectedConfig === cfgSanitized;
          const autoSelectMatch =
            __watcherAutoSelect &&
            cfgSanitized &&
            __watcherAutoSelect === cfgSanitized;
          clearWatcherAutoSelect(cfgSanitized);
          if (!cfg) return;

          const [achData, saved] = await Promise.all([
            window.api.loadAchievementData(cfg, { includeRarity: false }),
            window.api.loadSavedAchievements(cfg),
          ]);

          const list = Array.isArray(achData?.achievements)
            ? achData.achievements
            : [];
          const savedMap = saved?.achievements || {};
          if (cfg) {
            window.__clearDashboardSavedCache?.(cfg);
          }

          if (list.length && Object.keys(savedMap).length === 0) {
            const attempts = pendingFileUpdateRetry.get(cfg) || 0;
            if (!isRetry && attempts < 3) {
              pendingFileUpdateRetry.set(cfg, attempts + 1);
              setTimeout(() => {
                handleAchievementsFileUpdated(payload, true);
              }, 350);
            }
            return;
          }
          if (cfg) pendingFileUpdateRetry.delete(cfg);

          let unlocked = 0;
          for (const a of list) if (savedMap?.[a.name]?.earned) unlocked++;

          const K = `achPrevUnlocked:${cfg}`;
          const prev = Number(localStorage.getItem(K) || 0);

          const namesKey = `${K}:names`;
          const prevNames = JSON.parse(localStorage.getItem(namesKey) || "[]");
          if (unlocked > prev) {
            const shouldNotify = !sameAsActive || autoSelectMatch;
            await loadPreferencesCached();
            const prefs = getCachedPreferences() || {};
            const preset =
              prefs.preset ||
              document.getElementById("presetDropdown")?.value ||
              "default";
            const position =
              prefs.position ||
              document.getElementById("positionDropdown")?.value ||
              "center-bottom";
            const sound =
              prefs.sound ||
              document.getElementById("soundSelect")?.value ||
              "mute";
            const scale = parseFloat(
              prefs.mainNotificationScale ?? prefs.notificationScale ??
                document.getElementById("scaleSlider")?.value ??
                1,
            );
            const notificationConfig =
              configMetaIndex.get(cfg) ||
              (await window.api.getConfigByName(cfg).catch(() => null));
            const lang =
              resolveAchievementLanguageForConfigData(notificationConfig);
            const newlyEarned = list.filter((achievement) => {
              const state = savedMap?.[achievement.name];
              return state?.earned && !prevNames.includes(achievement.name);
            });
            for (const achievement of newlyEarned) {
              const displayName = getSafeLocalizedText(
                achievement.displayName,
                lang,
              );
              const description = getSafeLocalizedText(
                achievement.description,
                lang,
              );
              const icon =
                achievement.icon ||
                achievement.icon_gray ||
                achievement.icongray ||
                "";
              const iconGray =
                achievement.icon_gray || achievement.icongray || "";
              // notification sent by watcher (main process)
              // if (shouldNotify) {
              //   window.api.queueAchievementNotification({
              //     displayName,
              //     description,
              //     icon,
              //     icon_gray: iconGray,
              //     config_path: achData.config_path,
              //     preset,
              //     position,
              //     sound,
              //     scale,
              //   });
              // }
              if (shouldNotify && !prefs?.disableProgress) {
                const state = savedMap[achievement.name];
                if (
                  Number.isFinite(state?.progress) &&
                  Number.isFinite(state?.max_progress) &&
                  state.max_progress > 0
                ) {
                  window.api.queueProgressNotification({
                    name: achievement.name,
                    displayName,
                    icon,
                    progress: state.progress,
                    max_progress: state.max_progress,
                    progress_is_float: state.progress_is_float || undefined,
                    config_path: achData.config_path,
                    configName: cfg,
                    language: lang,
                    source: "renderer-file-updated",
                  });
                }
              }
            }

            if (newlyEarned.length) {
              localStorage.setItem(
                namesKey,
                JSON.stringify([
                  ...new Set([...prevNames, ...newlyEarned.map((a) => a.name)]),
                ]),
              );
              // A background game's update must not replace the selected cover.
              const activeConfig = sanitizeConfigName(
                document.getElementById("configList")?.value || "",
              );
              if (sameAsActive && activeConfig === cfgSanitized) {
                await window.loadLocalCover?.(
                  String(appid),
                  notificationConfig?.platform || null,
                  { configName: cfg },
                );
              }
            }
          }
          localStorage.setItem(K, String(unlocked));
          if (
            window.__dashboardOpen &&
            typeof window.refreshDashboardCardProgress === "function"
          ) {
            try {
              await window.refreshDashboardCardProgress(cfg, {
                reason: "achievements-file-updated",
              });
            } catch {}
          }
        } catch (e) {
          console.warn(
            tUi(
              "log.achievementsFileUpdatedFailed",
              "achievements:file-updated handler failed:",
            ),
            e,
          );
        }
      }
      window.api?.on?.(
        "achievements:file-updated",
        handleAchievementsFileUpdated,
      );
