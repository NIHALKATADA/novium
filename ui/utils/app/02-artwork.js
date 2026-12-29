
      // Image script
      window.addEventListener("DOMContentLoaded", () => {
        const embedRoot = document.getElementById("embeddedGameImage");
        const imgWrap = document.getElementById("embeddedImageContainer");
        const imgEl = document.getElementById("embeddedGameImageImg");
        const redownloadCoverBtn = document.getElementById(
          "redownload-cover-btn",
        );
        const fallbackBox = document.getElementById("embeddedCoverEditor");
        const fallbackIcon = new URL(
          "./assets/novium-logo.png",
          window.location.href,
        ).toString();
        function buildSteamGridSearchTerm(input) {
          return String(input || "")
            .trim()
            .replace(/\+/g, " ")
            .replace(/\s+/g, "+");
        }
        function normalizeCoverPlatform(value) {
          return String(value || "")
            .trim()
            .toLowerCase();
        }
        function isSteamGridOnlyPlatform(value) {
          const platform = normalizeCoverPlatform(value);
          return (
            platform === "ps3recomp" || platform === "ps4recomp" ||
            platform === "pcports" ||
            platform === "x360recomp" ||
            platform === "xenia" ||
            platform === "rpcs3" ||
            platform === "shadps4" ||
            platform === "kytyps5" ||
            platform === "ps4" ||
            platform === "xlivelessness"
          );
        }
        function shouldUseSteamCoverSources(
          platformValue,
          targetAppId,
          fetchAppId,
        ) {
          const platform = normalizeCoverPlatform(platformValue);
          const target = String(targetAppId || "").trim();
          const remote = String(fetchAppId || "").trim();
          if (!platform) return /^\d+$/.test(remote);
          if (
            platform === "steam" ||
            platform === "steam-official" ||
            platform === "markerpatch" ||
            platform === "madnesspatch"
          ) {
            return /^\d+$/.test(remote);
          }
          if (platform === "uplay" || platform === "ubisoft-official") {
            return /^\d+$/.test(remote) && remote !== target;
          }
          return false;
        }
        function stripCoverSuffix(name) {
          let out = String(name || "").trim();
          if (!out) return "";
          const rx =
            /\s*\((?:steam|steam[-\s]?official|epic[-\s]?official|retroachievements|pc port|pc ports|xbox 360 recomp|xenia|rpcs3|ps4|shadps4|ps5|kytyps5|markerpatch|madnesspatch|xlivelessness)\)\s*$/i;
          while (rx.test(out)) out = out.replace(rx, "").trim();
          return out;
        }
        if (!embedRoot || !imgWrap || !imgEl) return;
        const isPlatinumFlagEnabled = (value) => {
          if (value === true || value === 1) return true;
          const normalized = String(value || "")
            .trim()
            .toLowerCase();
          return normalized === "true" || normalized === "1";
        };
        const trophyIconUrl = new URL(
          "./assets/trophy-icon.png",
          window.location.href,
        ).toString();
        const perfectBadge = document.createElement("img");
        perfectBadge.loading = "lazy";
        perfectBadge.decoding = "async";
        perfectBadge.alt = "Perfect Game";
        perfectBadge.style.position = "absolute";
        perfectBadge.style.left = "10px";
        perfectBadge.style.bottom = "10px";
        perfectBadge.style.width = "30%";
        perfectBadge.style.height = "25%";
        perfectBadge.style.display = "none";
        perfectBadge.style.pointerEvents = "none";
        perfectBadge.style.zIndex = "5";
        imgWrap.style.position = "relative";
        imgWrap.appendChild(perfectBadge);
        window.__setEmbeddedPlatinumBadgeByConfig = (configMeta, schema, snapshot) => {
          const isKyty = String(configMeta?.platform || "").trim().toLowerCase() === "kytyps5";
          const shouldShow = isKyty
            ? Array.isArray(schema) && schema.length > 0 && schema.every((item) =>
                snapshot?.achievements?.[item.name]?.earned === true)
            : isPlatinumFlagEnabled(configMeta?.platinum);
          if (shouldShow && !perfectBadge.getAttribute("src")) {
            perfectBadge.src = trophyIconUrl;
          }
          perfectBadge.style.display = shouldShow ? "block" : "none";
        };

        // --- fallback logo ---
        imgEl.loading = "lazy";
        imgEl.decoding = "async";
        function showFallbackLogo() {
          imgEl.onload = null;
          imgEl.onerror = null;
          imgEl.src = fallbackIcon;
          imgWrap.style.display = "flex";
          if (fallbackBox) fallbackBox.style.display = "none";
        }
        window.__showFallbackLogo = showFallbackLogo;
        if (embedRoot.offsetParent !== null) {
          showFallbackLogo();
        }

        // --- UI helpers ---
        function setVisible(hasImage) {
          if (hasImage) {
            if (fallbackBox) fallbackBox.style.display = "none";
            imgWrap.style.display = "flex";
          } else {
            imgWrap.style.display = "flex";
            if (fallbackBox) fallbackBox.style.display = "none";
          }
        }

        function fileUrl(p) {
          const raw = String(p || "").trim();
          if (!raw) return "";
          if (typeof window.api?.toMediaUrl === "function") {
            return window.api.toMediaUrl(raw);
          }
          return "";
        }

        const CUSTOM_COVER_CACHE_MAX = 6;
        const customCoverDataUrlCache = new Map();
        function setCustomCoverDataUrlCache(key, value) {
          if (customCoverDataUrlCache.has(key)) customCoverDataUrlCache.delete(key);
          while (customCoverDataUrlCache.size >= CUSTOM_COVER_CACHE_MAX) {
            customCoverDataUrlCache.delete(customCoverDataUrlCache.keys().next().value);
          }
          customCoverDataUrlCache.set(key, value);
        }
        let embeddedCoverLoadToken = 0;
        function cancelEmbeddedCoverLoads() {
          embeddedCoverLoadToken += 1;
        }
        window.__cancelEmbeddedCoverLoads = cancelEmbeddedCoverLoads;

        async function resolveCustomCoverImageSrc(customCoverPath, mtimeMs = null) {
          const safePath = String(customCoverPath || "").trim();
          if (!safePath) return "";
          const cached = customCoverDataUrlCache.get(safePath);
          if (cached && (mtimeMs == null || cached.mtimeMs === mtimeMs)) {
            customCoverDataUrlCache.delete(safePath);
            customCoverDataUrlCache.set(safePath, cached);
            return cached.dataUrl || "";
          }
          const result = await window.api.readLocalImageDataUrl?.(safePath);
          const dataUrl =
            result?.success && typeof result?.dataUrl === "string"
              ? result.dataUrl
              : "";
          if (dataUrl) {
            setCustomCoverDataUrlCache(safePath, { dataUrl, mtimeMs });
          } else {
            customCoverDataUrlCache.delete(safePath);
          }
          return dataUrl;
        }

        function probeImageSource(src) {
          return new Promise((resolve, reject) => {
            const safeSrc = String(src || "").trim();
            if (!safeSrc) {
              reject(new Error("empty-image-source"));
              return;
            }
            const probe = new Image();
            const hasVersion = /^data:/i.test(safeSrc) || /[?&]_m=/.test(safeSrc);
            const versioned = hasVersion
              ? safeSrc
              : `${safeSrc}${safeSrc.includes("?") ? "&" : "?"}_=${Date.now()}`;
            const cleanup = () => {
              probe.onload = null;
              probe.onerror = null;
              probe.src = "";
            };
            probe.onload = () => {
              cleanup();
              resolve(versioned);
            };
            probe.onerror = () => {
              cleanup();
              reject(new Error(`image probe failed: ${versioned}`));
            };
            probe.src = versioned;
          });
        }

        async function resolveRenderableCustomCoverSrc(customCoverPath, options = {}) {
          const safePath = String(customCoverPath || "").trim();
          if (!safePath) return "";
          const baseSrc = fileUrl(safePath);
          const mtimeSrc = baseSrc && options.mtimeMs
            ? `${baseSrc}${baseSrc.includes("?") ? "&" : "?"}_m=${options.mtimeMs}`
            : baseSrc;
          const localSrc = mtimeSrc
            ? (window.api?.withMediaWidth?.(mtimeSrc, 640) || mtimeSrc)
            : "";
          if (localSrc) {
            try {
              return await probeImageSource(localSrc);
            } catch {}
          }
          const dataSrc = await resolveCustomCoverImageSrc(safePath, options.mtimeMs ?? null);
          if (dataSrc) {
            try {
              return await probeImageSource(dataSrc);
            } catch {}
          }
          return "";
        }
        window.__resolveRenderableCustomCoverSrc =
          resolveRenderableCustomCoverSrc;

        function setImg(src, token = null) {
          return new Promise((resolve, reject) => {
            const safeSrc = String(src || "");
            const versioned = /^data:/i.test(safeSrc)
              ? safeSrc
              : `${safeSrc}${safeSrc.includes("?") ? "&" : "?"}_=${Date.now()}`;

            imgEl.onload = () => {
              if (
                token != null &&
                Number(token) !== Number(embeddedCoverLoadToken)
              ) {
                resolve();
                return;
              }
              resolve();
            };
            imgEl.onerror = () =>
              reject(new Error(`image load failed: ${versioned}`));
            if (
              token != null &&
              Number(token) !== Number(embeddedCoverLoadToken)
            ) {
              resolve();
              return;
            }
            imgEl.src = "";
            requestAnimationFrame(() => {
              if (
                token != null &&
                Number(token) !== Number(embeddedCoverLoadToken)
              ) {
                resolve();
                return;
              }
              imgEl.src = versioned;
            });
          });
        }

        async function setImgFromLocal(localPath, token = null) {
          const url = fileUrl(localPath);
          const sized = url ? (window.api?.withMediaWidth?.(url, 640) || url) : url;
          await setImg(sized, token);
        }

        const NOT_FOUND_TAG = "steamdb-miss";
        const isNotFoundError = (err) =>
          !!err && (err.tag === NOT_FOUND_TAG || err.code === NOT_FOUND_TAG);

        const CDN_HOSTS = [
          "https://shared.fastly.steamstatic.com",
          "https://shared.cloudflare.steamstatic.com",
          "https://cdn.akamai.steamstatic.com/",
        ];
        const REMOTE_APPID_CACHE_MAX = 128;
        const remoteAppIdCache = new Map();
        function setRemoteAppIdCache(key, value) {
          if (remoteAppIdCache.has(key)) remoteAppIdCache.delete(key);
          while (remoteAppIdCache.size >= REMOTE_APPID_CACHE_MAX) {
            remoteAppIdCache.delete(remoteAppIdCache.keys().next().value);
          }
          remoteAppIdCache.set(key, value);
        }
        async function resolveRemoteAppId(appid, options = {}) {
          const key = String(appid || "").trim();
          if (!/^\d+$/.test(key)) return key;
          const platform = normalizeCoverPlatform(options?.platform);
          const steamAppIdHint = String(options?.steamAppId || "").trim();
          const cacheKey = `${key}::${platform || "auto"}::${
            /^\d+$/.test(steamAppIdHint) ? steamAppIdHint : ""
          }`;
          if (remoteAppIdCache.has(cacheKey)) {
            const hit = remoteAppIdCache.get(cacheKey);
            remoteAppIdCache.delete(cacheKey);
            remoteAppIdCache.set(cacheKey, hit);
            return hit;
          }

          if (platform === "steam" || platform === "steam-official") {
            setRemoteAppIdCache(cacheKey, key);
            return key;
          }

          if (
            (platform === "uplay" || platform === "ubisoft-official") &&
            /^\d+$/.test(steamAppIdHint) &&
            steamAppIdHint !== key
          ) {
            setRemoteAppIdCache(cacheKey, steamAppIdHint);
            return steamAppIdHint;
          }

          try {
            const mapped = await window.api.getSteamLookupAppId(key);
            const effective =
              mapped && /^\d+$/.test(String(mapped)) ? String(mapped) : key;
            setRemoteAppIdCache(cacheKey, effective);
            return effective;
          } catch {
            setRemoteAppIdCache(cacheKey, key);
            return key;
          }
        }
        async function resolvePlatformForCurrentApp(appid) {
          try {
            const selectedConfig = document.getElementById("configList")?.value;
            if (selectedConfig && window.api.getConfigByName) {
              const cfg = await window.api.getConfigByName(selectedConfig);
              const cfgAppId = cfg?.appid || cfg?.appId;
              if (cfg && String(cfgAppId || "") === String(appid || cfgAppId)) {
                return cfg.platform || null;
              }
            }
          } catch {}
          return null;
        }
        async function resolveSteamAppIdForCurrentApp(appid) {
          try {
            const selectedConfig = document.getElementById("configList")?.value;
            if (selectedConfig && window.api.getConfigByName) {
              const cfg = await window.api.getConfigByName(selectedConfig);
              const cfgAppId = cfg?.appid || cfg?.appId;
              if (cfg && String(cfgAppId || "") === String(appid || cfgAppId)) {
                const localPlatform = normalizeCoverPlatform(cfg?.platform);
                if (
                  (localPlatform === "uplay" ||
                    localPlatform === "ubisoft-official") &&
                  /^\d+$/.test(String(cfg?.steamAppId || "").trim())
                ) {
                  return String(cfg.steamAppId).trim();
                }
              }
            }
          } catch {}
          return null;
        }
        async function getConfigForCoverContext(
          appid,
          explicitConfigName = "",
        ) {
          try {
            const configName =
              String(explicitConfigName || "").trim() ||
              String(document.getElementById("configList")?.value || "").trim();
            if (!configName || !window.api?.getConfigByName) return null;
            const cfg = await window.api.getConfigByName(configName);
            if (!cfg || cfg.__notFound || cfg.__failed) return null;
            const wantedAppId = String(appid || "").trim();
            const cfgIds = [cfg?.appid, cfg?.appId, cfg?.steamAppId]
              .map((value) => String(value || "").trim())
              .filter(Boolean);
            if (
              !wantedAppId ||
              !cfgIds.length ||
              cfgIds.includes(wantedAppId)
            ) {
              return cfg;
            }
          } catch {}
          return null;
        }
        async function resolveCustomCoverPathForCurrentApp(
          appid,
          explicitConfigName = "",
        ) {
          const cfg = await getConfigForCoverContext(appid, explicitConfigName);
          const customPath = String(cfg?.custom_cover_path || "").trim();
          return customPath || "";
        }
        async function populateCustomCoverPathField(explicitConfigName = "") {
          const field = document.getElementById("customCoverPath");
          if (!field) return;
          try {
            const cfg = await getConfigForCoverContext("", explicitConfigName);
            field.value = String(
              cfg?.custom_cover_source_path || cfg?.custom_cover_path || "",
            ).trim();
          } catch {
            field.value = "";
          }
        }
        async function downloadFromCdnAndCache(targetAppId, fetchAppIdOverride = null, options = {}) {
          try {
            const response = await window.api.ensureGameArtwork({
              configName: options.configName || "", appid: String(targetAppId), platform: options.platform || "", type: "cover",
            });
            return response?.results?.[0]?.ok === true;
          } catch (error) {
            window.api.logCoverEvent?.("warn", "cover:ensure-failed", { appid: targetAppId, error: error.message });
            return false;
          }
        }
        async function updateRedownloadCoverButtonState(
          appid = "",
          explicitConfigName = "",
        ) {
          if (!redownloadCoverBtn) return;
          const customPath = await resolveCustomCoverPathForCurrentApp(
            appid,
            explicitConfigName,
          );
          if (customPath) {
            redownloadCoverBtn.disabled = true;
            const text = tUi(
              "title.redownload-cover-btn.customBlocked",
              "Custom local image is active. Clear it to redownload the default cover.",
            );
            redownloadCoverBtn.title = text;
            redownloadCoverBtn.setAttribute("aria-label", text);
            return;
          }
          redownloadCoverBtn.disabled = false;
          const text = tUi(
            "title.redownload-cover-btn",
            "Redownload cover",
          );
          redownloadCoverBtn.title = text;
          redownloadCoverBtn.setAttribute("aria-label", text);
        }

        async function loadLocalCover(
          appid,
          platformHint = null,
          options = {},
        ) {
          if (!appid) {
            showFallbackLogo();
            return;
          }
          const loadToken = ++embeddedCoverLoadToken;

          const coverNameHint = getCoverSearchTerm(appid) || "";
          const coverConfig = await getConfigForCoverContext(
            appid,
            options?.configName || "",
          );
          if (loadToken !== embeddedCoverLoadToken) return;
          const platform =
            normalizeCoverPlatform(platformHint) ||
            normalizeCoverPlatform(coverConfig?.platform) ||
            (await resolvePlatformForCurrentApp(appid)) ||
            "steam";
          const steamAppIdHint = await resolveSteamAppIdForCurrentApp(appid);
          const fetchAppId = await resolveRemoteAppId(appid, {
            platform,
            steamAppId: steamAppIdHint,
          });
          await updateRedownloadCoverButtonState(
            appid,
            options?.configName || "",
          );

          try {
            const customCoverPath = await resolveCustomCoverPathForCurrentApp(
              appid,
              options?.configName || "",
            );
            if (customCoverPath) {
              try {
                const customCoverSrc =
                  await resolveRenderableCustomCoverSrc(customCoverPath);
                if (!customCoverSrc)
                  throw new Error("custom-cover-read-failed");
                await setImg(customCoverSrc, loadToken);
                if (loadToken !== embeddedCoverLoadToken) return;
                setVisible(true);
                return;
              } catch {
                if (loadToken !== embeddedCoverLoadToken) return;
                showFallbackLogo();
                return;
              }
            }
            const localPath = await window.api.checkLocalGameImage(
              String(appid),
              platform,
            );

            if (localPath) {
              try {
                await setImgFromLocal(localPath, loadToken);
                if (loadToken !== embeddedCoverLoadToken) return;
                setVisible(true);
                return;
              } catch {
                showFallbackLogo();
                return;
              }
            }
            showFallbackLogo();

            const ok = await downloadFromCdnAndCache(
              String(appid),
              fetchAppId,
              {
                gameName: coverNameHint,
                platform,
                configName:
                  options?.configName ||
                  document.getElementById("configList")?.value || null,
              },
            );
            if (!ok) return;

            const newLocal = await window.api.checkLocalGameImage(
              String(appid),
              platform,
            );
            if (newLocal) {
              try {
                await setImgFromLocal(newLocal, loadToken);
                if (loadToken !== embeddedCoverLoadToken) return;
                setVisible(true);
              } catch {
                showFallbackLogo();
              }
            } else {
              showFallbackLogo();
            }
          } catch {
            showFallbackLogo();
          }
        }
        window.__applyEmbeddedGameImageForAppId = async function (
          appid,
          platformHint = null,
          options = {},
        ) {
          if (!appid) {
            showFallbackLogo();
            return;
          }
          try {
            await loadLocalCover(String(appid), platformHint, options || {});
          } catch {
            showFallbackLogo();
          }
        };

        // ✎ local cover editor
        window.showCustomCoverEditor = function () {
          const imageRect = imgWrap.getBoundingClientRect();
          if (fallbackBox && imageRect.width > 0 && imageRect.height > 0) {
            fallbackBox.style.aspectRatio = `${imageRect.width} / ${imageRect.height}`;
          }
          if (fallbackBox) fallbackBox.style.display = "flex";
          imgWrap.style.display = "none";
          void populateCustomCoverPathField();
          document.getElementById("customCoverChooseBtn")?.focus();
        };

        window.closeCustomCoverEditor = function () {
          if (fallbackBox) fallbackBox.style.display = "none";
          imgWrap.style.display = "flex";
          document.getElementById("edit-btn")?.focus();
        };

        async function redownloadGameCoverForConfig(configName = "", options = {}) {
          const name = configName || document.getElementById("configList")?.value || "";
          return window.GameArtworkControls?.open(name, "cover", options.button || document.activeElement);
        }
        window.redownloadGameCoverForConfig = redownloadGameCoverForConfig;
        window.redownloadGameLandscapeCoverForConfig = configName => window.GameArtworkControls?.open(configName || document.getElementById("configList")?.value || "", "header");
        window.redownloadGameCover = () => redownloadGameCoverForConfig("", { button: redownloadCoverBtn });

        window.chooseCustomCoverImage = async function () {
          const selectedConfig = String(
            document.getElementById("configList")?.value || "",
          ).trim();
          if (!selectedConfig) return;
          const picked =
            (await window.api.selectImageFile?.()) ||
            (await window.api.selectFile?.());
          if (!picked) return;
          try {
            const previewSrc = await resolveRenderableCustomCoverSrc(picked);
            if (previewSrc) {
              await setImg(previewSrc);
            }
          } catch {
            // Ignore preview failures here; persist and reload through the normal cover pipeline.
          }
          const result = await window.api.setCustomCoverPath(
            selectedConfig,
            picked,
          );
          if (!result?.success) {
            showNotification?.(
              result?.error || "Failed to save custom cover image.",
              "#f44336",
            );
            return;
          }
          customCoverDataUrlCache.delete(picked);
          if (result?.coverPath) {
            customCoverDataUrlCache.delete(String(result.coverPath));
          }
          const field = document.getElementById("customCoverPath");
          if (field) {
            field.value = String(
              result?.sourceCoverPath || picked || "",
            ).trim();
          }
          window.__clearDashboardCachesFor?.(selectedConfig);
          const renderableCustomSrc = await resolveRenderableCustomCoverSrc(
            String(result?.coverPath || picked || "").trim(),
          );
          try {
            if (renderableCustomSrc) {
              localStorage.setItem(
                `${IMG_CACHE_PREFIX}${selectedConfig}`,
                renderableCustomSrc,
              );
            } else {
              localStorage.removeItem(`${IMG_CACHE_PREFIX}${selectedConfig}`);
            }
          } catch {}
          const currentConfig =
            await window.api.getConfigByName(selectedConfig);
          const currentAppId = String(
            currentConfig?.appid || currentConfig?.appId || "",
          ).trim();
          const currentPlatform = currentConfig?.platform || null;
          if (currentAppId) {
            await loadLocalCover(currentAppId, currentPlatform, {
              configName: selectedConfig,
            });
          }
          if (window.__dashboardOpen) {
            if (typeof buildDashboard === "function") {
              buildDashboard().catch(() => {});
            } else {
              refreshDashboardImageByConfigName(selectedConfig).catch(() => {});
            }
          } else {
            window.__dashboardNeedsRebuild = true;
          }
          if (fallbackBox) fallbackBox.style.display = "none";
          imgWrap.style.display = "flex";
        };
        window.clearCustomCoverImage = async function () {
          const selectedConfig = String(
            document.getElementById("configList")?.value || "",
          ).trim();
          if (!selectedConfig) return;
          const result = await window.api.setCustomCoverPath(
            selectedConfig,
            "",
          );
          if (!result?.success) {
            showNotification?.(
              result?.error || "Failed to clear custom cover image.",
              "#f44336",
            );
            return;
          }
          const previousPath = String(
            document.getElementById("customCoverPath")?.value || "",
          ).trim();
          if (previousPath) {
            customCoverDataUrlCache.delete(previousPath);
          }
          const field = document.getElementById("customCoverPath");
          if (field) field.value = "";
          window.__clearDashboardCachesFor?.(selectedConfig);
          try {
            localStorage.removeItem(`${IMG_CACHE_PREFIX}${selectedConfig}`);
          } catch {}
          const currentConfig =
            await window.api.getConfigByName(selectedConfig);
          const currentAppId = String(
            currentConfig?.appid || currentConfig?.appId || "",
          ).trim();
          const currentPlatform = currentConfig?.platform || null;
          if (currentAppId) {
            await loadLocalCover(currentAppId, currentPlatform, {
              configName: selectedConfig,
            });
          } else {
            showFallbackLogo();
          }
          if (window.__dashboardOpen) {
            if (typeof buildDashboard === "function") {
              buildDashboard().catch(() => {});
            } else {
              refreshDashboardImageByConfigName(selectedConfig).catch(() => {});
            }
          } else {
            window.__dashboardNeedsRebuild = true;
          }
          if (fallbackBox) fallbackBox.style.display = "none";
          imgWrap.style.display = "flex";
        };

        // update main
        if (!window.__imageListenerAttached) {
          if (typeof window.__imageListenerUnsub === "function") {
            try {
              window.__imageListenerUnsub();
            } catch {}
          }
          window.__imageListenerUnsub = window.api.onImageUpdate(
            async (payload) => {
              // Landscape updates have their own local-file refresh flow.
              if (payload?.variant === "landscape") return;
              const appid = getImageUpdateAppId(payload);
              if (!appid) return;
              const platformHint =
                typeof payload === "object" && payload?.platform
                  ? String(payload.platform)
                  : null;
              let selectedAppId = null;
              let selectedConfig = "";
              try {
                selectedConfig = String(
                  document.getElementById("configList")?.value || "",
                ).trim();
                const payloadConfigName =
                  typeof payload === "object" && payload?.configName
                    ? String(payload.configName).trim()
                    : "";
                if (
                  payloadConfigName &&
                  selectedConfig &&
                  payloadConfigName !== selectedConfig
                ) {
                  return;
                }
                if (selectedConfig && window.api.getConfigByName) {
                  const cfg = await window.api.getConfigByName(selectedConfig);
                  const selectedPlatform = normalizeCoverPlatform(cfg?.platform);
                  if (
                    platformHint && selectedPlatform &&
                    normalizeCoverPlatform(platformHint) !== selectedPlatform
                  ) return;
                  selectedAppId = String(
                    cfg?.appid || cfg?.appId || cfg?.steamAppId || "",
                  ).trim();
                }
              } catch {}
              if (!selectedAppId || selectedAppId !== appid) return;
              await loadLocalCover(appid, platformHint, {
                configName: selectedConfig,
              });
            },
          );

          window.__imageListenerAttached = true;
        }
        window.__coverResolveRemoteAppId = resolveRemoteAppId;
        window.__coverDownloadFromCdnAndCache = downloadFromCdnAndCache;
        window.loadLocalCover = loadLocalCover;
      });

      window.addEventListener("DOMContentLoaded", () => {
        const url = getAppIconUrl();
        const el = document.getElementById("appIcon");
        if (el && url) el.src = url;
      });
      function getAppIconUrl() {
        const q = new URLSearchParams(location.search).get("icon");
        if (q) return decodeURIComponent(q);
        try {
          return new URL("./assets/icon.png", window.location.href).toString();
        } catch {
          return "./assets/icon.png";
        }
      }
      //Achievements Images
      async function resolveAchievementIcon(imgEl, cfgPath, rel) {
        const FALLBACK = getAppIconUrl();
        const r = String(rel || "");
        const base = r.split(/[\\/]/).pop();

        const candidates = []
          .concat(r ? [`${cfgPath}\\${r}`] : [])
          .concat([
            `${cfgPath}\\achievement_images\\${base}`,
            `${cfgPath}\\steam_settings\\achievement_images\\${base}`,
            `${cfgPath}\\img\\${base}`,
            `${cfgPath}\\images\\${base}`,
          ])
          .filter((v, i, a) => v && a.indexOf(v) === i)
          .map((p) => (window.api?.toMediaUrl ? window.api.toMediaUrl(p) : ""));

        let i = 0;
        const tryNext = () => {
          if (i >= candidates.length) {
            imgEl.src = FALLBACK;
            return;
          }
          imgEl.onerror = () => {
            i++;
            tryNext();
          };
          imgEl.src = candidates[i];
        };
        tryNext();
      }
