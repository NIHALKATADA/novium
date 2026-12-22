
      let soundOptionsLoadPromise = null;

      function populateMainSoundDropdown(sounds, preferredSound = "") {
        const soundSelect = document.getElementById("soundSelect");
        if (!soundSelect) return;
        const previousValue = soundSelect.value;
        soundSelect.innerHTML = "";

        const muteOption = document.createElement("option");
        muteOption.value = "mute";
        muteOption.textContent = tUi("option.soundSelect.mute", "🔇 Mute");
        soundSelect.appendChild(muteOption);

        const randomOption = document.createElement("option");
        randomOption.value = "random";
        randomOption.textContent = tUi(
          "option.soundSelect.random",
          "Randomize",
        );
        soundSelect.appendChild(randomOption);

        const soundFiles = Array.isArray(sounds) ? sounds : [];
        soundFiles.forEach((sound) => {
          const option = document.createElement("option");
          option.value = sound;
          option.textContent = sound;
          soundSelect.appendChild(option);
        });

        const selectedValue = preferredSound || previousValue;
        if (
          selectedValue &&
          Array.from(soundSelect.options).some(
            (option) => option.value === selectedValue,
          )
        ) {
          soundSelect.value = selectedValue;
        }
      }

      function ensureSoundOptionsLoaded(preferredSound = "") {
        if (soundOptionsLoadPromise) return soundOptionsLoadPromise;
        soundOptionsLoadPromise = window.api
          .getSounds()
          .then((sounds) => {
            populateMainSoundDropdown(sounds, preferredSound);
            return sounds;
          })
          .catch((error) => {
            soundOptionsLoadPromise = null;
            console.error(
              tUi("log.soundLoadError", "Sound Load Error:"),
              error,
            );
            throw error;
          });
        return soundOptionsLoadPromise;
      }

      window.onload = async () => {
        const soundSelect = document.getElementById("soundSelect");

        try {
          const prefs = await loadPreferencesFromDisk();
          try {
            window.__dashboardShowOnStart = !!prefs.showDashboardOnStart;
            window.__prepareDashboardForStartup?.();
            window.__markUiDataReady?.();
          } catch {}

          await ensureSoundOptionsLoaded(prefs?.sound || "");

          renderSteamApiKeyStatusFromPrefs(prefs);

          if (
            prefs &&
            prefs.sound &&
            soundSelect.querySelector(`option[value="${prefs.sound}"]`)
          ) {
            soundSelect.value = prefs.sound;
          }

          await populateSanPresetControls(prefs);

          const settingsSoundVolumeSlider = document.getElementById(
            "settings-soundVolumeSlider",
          );
          if (settingsSoundVolumeSlider) {
            settingsSoundVolumeSlider.value = normalizeSoundVolumePercent(
              prefs?.soundVolume,
            );
            updateSettingsSoundVolumeLabel();
          }

          if (prefs.disableProgress !== undefined) {
            document.getElementById("disableProgressCheckbox").checked =
              prefs.disableProgress;
          }

          if (prefs.disablePlaytime !== undefined) {
            const cb = document.getElementById(
              "settings-disablePlaytimeCheckbox",
            );

            if (cb) cb.checked = !!prefs.disablePlaytime;
          }

          if (typeof window.api.disableProgress === "function") {
            window.api.disableProgress(!!prefs?.disableProgress);
          }

          if (typeof window.api.setDisablePlaytime === "function") {
            window.api.setDisablePlaytime(!!prefs?.disablePlaytime);
          }
        } catch (err) {
          console.error(tUi("log.soundLoadError", "Sound Load Error:"), err);
        } finally {
          window.__markUiDataReady?.();
        }
      };

      window.api.onPlaySound(async (soundName) => {
        if (soundName && soundName !== "mute") {
          stopPreviewSound();
          await playCustomSound(soundName);
        }
      });

      if (window.api?.on) {
        window.api.on("blacklist:updated", async (_evt, payload) => {
          try {
            if (
              Array.isArray(payload?.appids) ||
              Array.isArray(payload?.configKeys) ||
              Array.isArray(payload?.entries)
            ) {
              applyBlacklistPayload(payload);
            } else {
              await syncBlacklistList();
            }
            const selectedName = document.getElementById("configList")?.value;
            const selectedMeta = selectedName
              ? configMetaIndex.get(selectedName) || lastSelectedConfigMeta
              : null;
            updateBlacklistButtonState(selectedMeta || null);
            updateMainPlayButtonState(selectedMeta);
            renderBlacklistList();
            if (settingsStatsActive) renderSettingsStats();
            window.__dashboardNeedsRebuild = true;
            if (
              window.__dashboardOpen &&
              typeof buildDashboard === "function"
            ) {
              await buildDashboard();
            }
          } catch (err) {
            console.warn(
              tUi(
                "log.blacklistUpdateHandlingFailed",
                "Blacklist update handling failed:",
              ),
              err,
            );
          }
        });
      }

      let soundAudioContext = null;

      function normalizeSoundVolumePercent(rawValue) {
        const parsed = Number.parseInt(rawValue, 10);
        if (!Number.isFinite(parsed)) return 100;
        return Math.max(0, Math.min(200, parsed));
      }

      function getOpenSettingsSoundVolumePercent() {
        const slider = document.getElementById("settings-soundVolumeSlider");
        if (!slider || !isSettingsOpen()) return null;
        return normalizeSoundVolumePercent(slider.value);
      }

      async function loadPreferencesFromDisk() {
        try {
          const prefs = await window.api.loadPreferences();
          window.__preferencesCache = { ...(prefs || {}) };
          window.DashboardExperience?.hydrate(prefs);
          applyDashboard3dEffects(prefs?.dashboard3dEffects);
          return window.__preferencesCache;
        } catch (err) {
          console.error(
            tUi("log.preferencesLoadFailed", "Failed to load preferences:"),
            err,
          );
          return getCachedPreferences();
        }
      }

      async function getSoundVolumeValue(options = {}) {
        const preferPersisted = options.preferPersisted === true;
        const liveVolumePercent = preferPersisted
          ? null
          : getOpenSettingsSoundVolumePercent();
        if (Number.isFinite(liveVolumePercent)) {
          return liveVolumePercent / 100;
        }
        const prefs = await loadPreferencesFromDisk();
        const volume = normalizeSoundVolumePercent(prefs?.soundVolume) / 100;
        return Math.max(0, Math.min(2, volume));
      }

      function playAudioWithVolume(audio, volume, label) {
        const vol = Math.max(0, Math.min(2, volume));
        if (vol <= 1) {
          audio.volume = vol;
          audio.play().catch((err) => {
            console.error(label, err);
          });
          return;
        }
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) {
          audio.volume = 1;
          audio.play().catch((err) => {
            console.error(label, err);
          });
          return;
        }
        try {
          if (!soundAudioContext || soundAudioContext.state === "closed") {
            soundAudioContext = new AudioCtx();
          }
          if (soundAudioContext.state === "suspended") {
            soundAudioContext.resume().catch(() => {});
          }
          const source = soundAudioContext.createMediaElementSource(audio);
          const gainNode = soundAudioContext.createGain();
          gainNode.gain.value = vol;
          source.connect(gainNode).connect(soundAudioContext.destination);
          let cleanedUp = false;
          const cleanup = () => {
            if (cleanedUp) return;
            cleanedUp = true;
            try {
              source.disconnect();
            } catch {}
            try {
              gainNode.disconnect();
            } catch {}
            if (audio.__volumeGraphCleanup === cleanup) {
              try {
                delete audio.__volumeGraphCleanup;
              } catch {
                audio.__volumeGraphCleanup = null;
              }
            }
          };
          audio.__volumeGraphCleanup = cleanup;
          audio.addEventListener("ended", cleanup, { once: true });
          audio.addEventListener("error", cleanup, { once: true });
        } catch (err) {
          audio.volume = 1;
        }
        audio.play().catch((err) => {
          console.error(label, err);
        });
      }

      async function playSelectedSound() {
        const soundSelect = document.getElementById("soundSelect");
        const selectedSound = soundSelect?.value;

        if (!selectedSound || selectedSound === "mute") return;

        const audio = new Audio(await window.api.getSoundFullPath(selectedSound));
        const volume = await getSoundVolumeValue();
        playAudioWithVolume(audio, volume, "?? Sound play error:");
      }

      let activePreviewAudio = null;
      let activePlaybackAudio = null;
      let activePreviewSelectId = "settings-soundSelect";
      const lastRandomPreviewSoundBySelect = new Map();

      function stopManagedAudio(audio) {
        if (!audio) return;
        audio.pause();
        audio.currentTime = 0;
        try {
          audio.__volumeGraphCleanup?.();
        } catch {}
      }

      function stopPreviewSound() {
        if (!activePreviewAudio) return;
        stopManagedAudio(activePreviewAudio);
        activePreviewAudio = null;
      }

      function stopPlaybackSound() {
        if (!activePlaybackAudio) return;
        stopManagedAudio(activePlaybackAudio);
        activePlaybackAudio = null;
      }

      function stopUiAudioPlayback() {
        stopPreviewSound();
        stopPlaybackSound();
      }

      function resolvePreviewSound(fileName, sourceSelectId) {
        if (fileName !== "random") return fileName;
        const select =
          document.getElementById(sourceSelectId) ||
          document.getElementById("settings-soundSelect");
        const sounds = Array.from(select?.options || [])
          .map((option) => option.value)
          .filter((value) => value && value !== "mute" && value !== "random");
        if (!sounds.length) return "mute";

        const key = sourceSelectId || "settings-soundSelect";
        const previous = lastRandomPreviewSoundBySelect.get(key) || "";
        const candidates =
          sounds.length > 1
            ? sounds.filter((candidate) => candidate !== previous)
            : sounds;
        const selected =
          candidates[Math.floor(Math.random() * candidates.length)];
        lastRandomPreviewSoundBySelect.set(key, selected);
        return selected;
      }

      async function playPreviewSound(fileName, sourceSelectId) {
        if (sourceSelectId) {
          activePreviewSelectId = sourceSelectId;
        }
        stopUiAudioPlayback();
        const resolvedFileName = resolvePreviewSound(fileName, sourceSelectId);
        if (!resolvedFileName || resolvedFileName === "mute") return;

        try {
          const fullPath = await window.api.getSoundFullPath(resolvedFileName);
          activePreviewAudio = new Audio(fullPath);
          const volume = await getSoundVolumeValue();
          playAudioWithVolume(
            activePreviewAudio,
            volume,
            "Preview sound play error:",
          );
        } catch (err) {
          console.error(
            tUi("log.soundPathLoadFailed", "Failed to load sound path:"),
            err,
          );
        }
      }
