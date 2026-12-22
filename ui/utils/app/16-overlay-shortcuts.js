
      const DEFAULT_OVERLAY_CONTROLLER_TOGGLE_BINDING = Object.freeze([
        "BACK",
        "START",
      ]);
      const DEFAULT_OVERLAY_CONTROLLER_CONTROL_MODE_BINDING = Object.freeze([
        "LEFT_SHOULDER",
        "RIGHT_SHOULDER",
      ]);
      const OVERLAY_CONTROLLER_CAPTURE_BUTTON_ORDER = Object.freeze([
        "BACK",
        "START",
        "GUIDE",
        "A",
        "B",
        "X",
        "LEFT_SHOULDER",
        "RIGHT_SHOULDER",
        "LEFT_THUMB",
        "RIGHT_THUMB",
      ]);
      const OVERLAY_CONTROLLER_TOGGLE_CAPTURE_BUTTON_SET = new Set([
        "BACK",
        "START",
        "GUIDE",
        "A",
        "B",
        "X",
        "LEFT_THUMB",
        "RIGHT_THUMB",
      ]);
      const OVERLAY_CONTROLLER_CONTROL_MODE_CAPTURE_BUTTON_SET = new Set(
        OVERLAY_CONTROLLER_CAPTURE_BUTTON_ORDER,
      );
      const OVERLAY_CONTROLLER_GAMEPAD_INDEX_TO_BUTTON = Object.freeze({
        0: "A",
        1: "B",
        2: "X",
        4: "LEFT_SHOULDER",
        5: "RIGHT_SHOULDER",
        8: "BACK",
        9: "START",
        10: "LEFT_THUMB",
        11: "RIGHT_THUMB",
        16: "GUIDE",
      });
      const OVERLAY_CONTROLLER_BUTTON_LABELS = Object.freeze({
        A: "A",
        B: "B",
        X: "X",
        BACK: "Select",
        START: "Start",
        GUIDE: "Guide / PS",
        LEFT_SHOULDER: "LB",
        RIGHT_SHOULDER: "RB",
        LEFT_THUMB: "L3",
        RIGHT_THUMB: "R3",
      });

      function normalizeOverlayControllerBinding(value, options = {}) {
        const fallback = Object.prototype.hasOwnProperty.call(
          options,
          "fallback",
        )
          ? options.fallback
          : null;
        const allowedButtons = new Set(
          Array.isArray(options.allowedButtons)
            ? options.allowedButtons
            : OVERLAY_CONTROLLER_CAPTURE_BUTTON_ORDER,
        );
        const allowSingle = options.allowSingle !== false;
        const maxButtons = Math.max(1, Number(options.maxButtons) || 2);
        const source = Array.isArray(value)
          ? value
          : value && typeof value === "object" && Array.isArray(value.buttons)
            ? value.buttons
            : typeof value === "string"
              ? value.split("+")
              : [];
        const seen = new Set();
        const out = [];
        for (const raw of source) {
          const normalized = String(raw || "")
            .trim()
            .toUpperCase();
          if (!allowedButtons.has(normalized) || seen.has(normalized)) {
            continue;
          }
          seen.add(normalized);
          out.push(normalized);
        }
        out.sort(
          (a, b) =>
            OVERLAY_CONTROLLER_CAPTURE_BUTTON_ORDER.indexOf(a) -
            OVERLAY_CONTROLLER_CAPTURE_BUTTON_ORDER.indexOf(b),
        );
        const isValid =
          (allowSingle ? out.length >= 1 : out.length >= 2) &&
          out.length <= maxButtons;
        if (isValid) return out;
        if (fallback) {
          return normalizeOverlayControllerBinding(fallback, {
            fallback: null,
            allowedButtons: [...allowedButtons],
            allowSingle,
            maxButtons,
          });
        }
        return null;
      }

      function normalizeOverlayControllerToggleBinding(
        value,
        fallback = DEFAULT_OVERLAY_CONTROLLER_TOGGLE_BINDING,
      ) {
        return normalizeOverlayControllerBinding(value, {
          fallback,
          allowedButtons: [...OVERLAY_CONTROLLER_TOGGLE_CAPTURE_BUTTON_SET],
          allowSingle: true,
          maxButtons: 2,
        });
      }

      function normalizeOverlayControllerControlModeBinding(
        value,
        fallback = DEFAULT_OVERLAY_CONTROLLER_CONTROL_MODE_BINDING,
      ) {
        return normalizeOverlayControllerBinding(value, {
          fallback,
          allowedButtons: [
            ...OVERLAY_CONTROLLER_CONTROL_MODE_CAPTURE_BUTTON_SET,
          ],
          allowSingle: true,
          maxButtons: 2,
        });
      }

      function getOverlayControllerToggleBindingFromPrefs(source = null) {
        return normalizeOverlayControllerToggleBinding(
          source?.overlayControllerToggleBinding,
        );
      }

      function getOverlayControllerControlModeBindingFromPrefs(source = null) {
        return normalizeOverlayControllerControlModeBinding(
          source?.overlayControllerControlModeBinding,
        );
      }

      const OVERLAY_CONTROLLER_MAIN_COMBO_PENDING_MS = 160;
      const overlayControllerRuntimeState = {
        supportEnabled: false,
        toggleBinding: [...DEFAULT_OVERLAY_CONTROLLER_TOGGLE_BINDING],
        controlModeBinding: [
          ...DEFAULT_OVERLAY_CONTROLLER_CONTROL_MODE_BINDING,
        ],
        controlModeActive: false,
        controlModeUserIndex: null,
      };
      const overlayControllerPendingMainActions = new Map();

      function applyOverlayControllerRuntimeState(source = null) {
        if (!source || typeof source !== "object") return;
        if (typeof source.supportEnabled === "boolean") {
          overlayControllerRuntimeState.supportEnabled =
            source.supportEnabled === true;
        }
        if (Array.isArray(source.toggleBinding)) {
          overlayControllerRuntimeState.toggleBinding =
            normalizeOverlayControllerToggleBinding(source.toggleBinding) || [
              ...DEFAULT_OVERLAY_CONTROLLER_TOGGLE_BINDING,
            ];
        }
        if (Array.isArray(source.controlModeBinding)) {
          overlayControllerRuntimeState.controlModeBinding =
            normalizeOverlayControllerControlModeBinding(
              source.controlModeBinding,
            ) || [...DEFAULT_OVERLAY_CONTROLLER_CONTROL_MODE_BINDING];
        }
        overlayControllerRuntimeState.controlModeActive =
          source.controlModeActive === true;
        overlayControllerRuntimeState.controlModeUserIndex =
          Number.isFinite(Number(source.controlModeUserIndex)) &&
          Number(source.controlModeUserIndex) >= 0
            ? Number(source.controlModeUserIndex)
            : null;
      }

      function getOverlayControllerRuntimeStateSnapshot(source = null) {
        const prefs =
          source && typeof source === "object"
            ? source
            : getCachedPreferences();
        return {
          supportEnabled:
            typeof overlayControllerRuntimeState.supportEnabled === "boolean"
              ? overlayControllerRuntimeState.supportEnabled
              : prefs?.overlayControllerSupportEnabled === true,
          toggleBinding: normalizeOverlayControllerToggleBinding(
            overlayControllerRuntimeState.toggleBinding?.length
              ? overlayControllerRuntimeState.toggleBinding
              : prefs?.overlayControllerToggleBinding,
          ) || [...DEFAULT_OVERLAY_CONTROLLER_TOGGLE_BINDING],
          controlModeBinding: normalizeOverlayControllerControlModeBinding(
            overlayControllerRuntimeState.controlModeBinding?.length
              ? overlayControllerRuntimeState.controlModeBinding
              : prefs?.overlayControllerControlModeBinding,
          ) || [...DEFAULT_OVERLAY_CONTROLLER_CONTROL_MODE_BINDING],
          controlModeActive:
            overlayControllerRuntimeState.controlModeActive === true,
          controlModeUserIndex:
            Number.isFinite(
              Number(overlayControllerRuntimeState.controlModeUserIndex),
            ) && Number(overlayControllerRuntimeState.controlModeUserIndex) >= 0
              ? Number(overlayControllerRuntimeState.controlModeUserIndex)
              : null,
        };
      }

      function overlayControllerBindingIncludesButton(binding, buttonName) {
        return Array.isArray(binding) && binding.includes(buttonName);
      }

      function overlayControllerBindingPressed(binding, pressedMap) {
        return (
          Array.isArray(binding) &&
          binding.length > 0 &&
          binding.every((buttonName) => pressedMap?.[buttonName] === true)
        );
      }

      function overlayControllerBindingWasPressed(binding, previousButtons) {
        return (
          Array.isArray(binding) &&
          binding.length > 0 &&
          binding.every((buttonName) => previousButtons?.[buttonName] === true)
        );
      }

      function queueOverlayControllerPendingMainAction(buttonName, execute) {
        if (!buttonName || typeof execute !== "function") return;
        overlayControllerPendingMainActions.set(buttonName, {
          execute,
          executeAt:
            performance.now() + OVERLAY_CONTROLLER_MAIN_COMBO_PENDING_MS,
        });
      }

      function cancelOverlayControllerPendingMainAction(buttonName) {
        if (!buttonName) return;
        overlayControllerPendingMainActions.delete(buttonName);
      }

      function cancelOverlayControllerPendingActionsForBinding(binding = []) {
        if (!Array.isArray(binding)) return;
        binding.forEach((buttonName) =>
          cancelOverlayControllerPendingMainAction(buttonName),
        );
      }

      function flushOverlayControllerPendingMainActions(
        now = performance.now(),
      ) {
        for (const [buttonName, entry] of overlayControllerPendingMainActions) {
          if (!entry || now < Number(entry.executeAt || 0)) continue;
          overlayControllerPendingMainActions.delete(buttonName);
          try {
            entry.execute();
          } catch {}
        }
      }

      if (window.api?.onOverlayControllerRuntimeState) {
        window.api.onOverlayControllerRuntimeState((state) => {
          applyOverlayControllerRuntimeState(state);
        });
      }

      function overlayControllerBindingsOverlap(a, b) {
        const first = normalizeOverlayControllerBinding(a, { fallback: null });
        const second = normalizeOverlayControllerBinding(b, { fallback: null });
        if (!first?.length || !second?.length) return false;
        const firstSet = new Set(first);
        return second.some((button) => firstSet.has(button));
      }

      function formatOverlayControllerBinding(value, options = {}) {
        const normalize =
          typeof options.normalize === "function"
            ? options.normalize
            : normalizeOverlayControllerBinding;
        const binding = normalize(value);
        if (!binding?.length) return "Select + Start";
        return binding
          .map((button) => OVERLAY_CONTROLLER_BUTTON_LABELS[button] || button)
          .join(" + ");
      }

      function formatOverlayControllerToggleBinding(value) {
        return formatOverlayControllerBinding(value, {
          normalize: normalizeOverlayControllerToggleBinding,
        });
      }

      function formatOverlayControllerControlModeBinding(value) {
        const hold = tUi("shortcutsOverlayControlModeXboxHold", "Hold");
        return `${hold} ${formatOverlayControllerBinding(value, {
          normalize: normalizeOverlayControllerControlModeBinding,
        })}`;
      }

      function getPressedOverlayControllerCaptureButtons(
        pad,
        allowedButtonsSet = OVERLAY_CONTROLLER_TOGGLE_CAPTURE_BUTTON_SET,
      ) {
        const pressed = [];
        if (!pad?.buttons) return pressed;
        for (const [index, buttonName] of Object.entries(
          OVERLAY_CONTROLLER_GAMEPAD_INDEX_TO_BUTTON,
        )) {
          if (
            allowedButtonsSet.has(buttonName) &&
            pad.buttons?.[Number(index)]?.pressed
          ) {
            pressed.push(buttonName);
          }
        }
        return (
          normalizeOverlayControllerBinding(pressed, {
            fallback: null,
            allowedButtons: [...allowedButtonsSet],
            allowSingle: true,
            maxButtons: 2,
          }) || []
        );
      }

      const overlayControllerShortcutBtn = document.getElementById(
        "overlay-controller-shortcut-btn",
      );
      const overlayControllerControlModeShortcutBtn = document.getElementById(
        "overlay-controller-control-mode-shortcut-btn",
      );
      const overlayControllerControlModeShortcutLabel = document.getElementById(
        "overlay-controller-control-mode-shortcut-label",
      );
      const shortcutsOverlayControllerShortcutValueEl = document.getElementById(
        "shortcutsOverlayControllerShortcutValue",
      );
      const shortcutsOverlayControlModeValueEl = document.getElementById(
        "shortcutsOverlayControlModeValue",
      );
      const shortcutsOverlayControlModeEndEl = document.getElementById(
        "shortcutsOverlayControlModeEnd",
      );
      let isListeningForOverlayControllerShortcut = false;
      let overlayControllerShortcutCaptureFrame = 0;
      let overlayControllerShortcutWaitingForNeutral = false;
      let overlayControllerShortcutCandidate = [];
      let overlayControllerShortcutStartedAt = 0;
      let isListeningForOverlayControllerControlModeShortcut = false;
      let overlayControllerControlModeShortcutCaptureFrame = 0;
      let overlayControllerControlModeShortcutWaitingForNeutral = false;
      let overlayControllerControlModeShortcutCandidate = [];
      let overlayControllerControlModeShortcutStartedAt = 0;
      const OVERLAY_CONTROLLER_CAPTURE_SETTLE_MS = 220;
      const getPressButtonsLabel = () =>
        tUi("ui.shortcut.pressButtons", "Press buttons...");

      function updateOverlayControllerShortcutUiFromPrefs(source = null) {
        const prefs =
          source && typeof source === "object"
            ? source
            : getCachedPreferences();
        const label = formatOverlayControllerToggleBinding(
          getOverlayControllerToggleBindingFromPrefs(prefs),
        );
        if (
          overlayControllerShortcutBtn &&
          !overlayControllerShortcutBtn.classList.contains("listening")
        ) {
          overlayControllerShortcutBtn.textContent = label;
        }
        if (shortcutsOverlayControllerShortcutValueEl) {
          shortcutsOverlayControllerShortcutValueEl.textContent = label;
        }
      }

      function updateOverlayControllerControlModeShortcutUiFromPrefs(
        source = null,
      ) {
        const prefs =
          source && typeof source === "object"
            ? source
            : getCachedPreferences();
        if (overlayControllerControlModeShortcutLabel) {
          overlayControllerControlModeShortcutLabel.textContent = tUi(
            "shortcutsOverlayControlModeTitle",
            "Overlay Control Mode",
          );
        }
        const label = formatOverlayControllerBinding(
          getOverlayControllerControlModeBindingFromPrefs(prefs),
          {
            normalize: normalizeOverlayControllerControlModeBinding,
          },
        );
        const helpLabel = formatOverlayControllerControlModeBinding(
          getOverlayControllerControlModeBindingFromPrefs(prefs),
        );
        if (
          overlayControllerControlModeShortcutBtn &&
          !overlayControllerControlModeShortcutBtn.classList.contains(
            "listening",
          )
        ) {
          overlayControllerControlModeShortcutBtn.textContent = label;
        }
        if (shortcutsOverlayControlModeValueEl) {
          shortcutsOverlayControlModeValueEl.textContent = helpLabel;
        }
        if (shortcutsOverlayControlModeEndEl) {
          shortcutsOverlayControlModeEndEl.textContent = tUi(
            "shortcutsOverlayControlModeEndGeneric",
            "Ends when the controller shortcut is released, the controller disconnects, or the overlay is unavailable",
          );
        }
      }

      async function restoreSavedOverlayControllerShortcutLabel() {
        await refreshPreferencesCache();
        updateOverlayControllerShortcutUiFromPrefs(getCachedPreferences());
      }

      async function restoreSavedOverlayControllerControlModeShortcutLabel() {
        await refreshPreferencesCache();
        updateOverlayControllerControlModeShortcutUiFromPrefs(
          getCachedPreferences(),
        );
      }

      function cleanupOverlayControllerShortcutRecording() {
        isListeningForOverlayControllerShortcut = false;
        overlayControllerShortcutWaitingForNeutral = false;
        overlayControllerShortcutCandidate = [];
        overlayControllerShortcutStartedAt = 0;
        if (overlayControllerShortcutCaptureFrame) {
          cancelAnimationFrame(overlayControllerShortcutCaptureFrame);
          overlayControllerShortcutCaptureFrame = 0;
        }
        overlayControllerShortcutBtn?.classList?.remove("listening");
      }

      function cleanupOverlayControllerControlModeShortcutRecording() {
        isListeningForOverlayControllerControlModeShortcut = false;
        overlayControllerControlModeShortcutWaitingForNeutral = false;
        overlayControllerControlModeShortcutCandidate = [];
        overlayControllerControlModeShortcutStartedAt = 0;
        if (overlayControllerControlModeShortcutCaptureFrame) {
          cancelAnimationFrame(
            overlayControllerControlModeShortcutCaptureFrame,
          );
          overlayControllerControlModeShortcutCaptureFrame = 0;
        }
        overlayControllerControlModeShortcutBtn?.classList?.remove("listening");
      }

      function showOverlayControllerBindingInvalidState(
        buttonEl,
        restoreFn,
        message = null,
      ) {
        if (!buttonEl) return;
        buttonEl.textContent =
          message || tUi("ui.shortcut.invalidCombo", "Invalid combo");
        setTimeout(() => restoreFn?.().catch?.(() => {}), 1200);
      }

      async function commitOverlayControllerShortcutBinding(binding) {
        const normalized = normalizeOverlayControllerToggleBinding(binding);
        if (!normalized?.length) return;
        const controlModeBinding =
          getOverlayControllerControlModeBindingFromPrefs(
            getCachedPreferences(),
          );
        if (overlayControllerBindingsOverlap(normalized, controlModeBinding)) {
          showOverlayControllerBindingInvalidState(
            overlayControllerShortcutBtn,
            restoreSavedOverlayControllerShortcutLabel,
          );
          return;
        }
        window.__preferencesCache = {
          ...getCachedPreferences(),
          overlayControllerToggleBinding: [...normalized],
        };
        updateOverlayControllerShortcutUiFromPrefs(getCachedPreferences());
        await window.api.savePreferences({
          overlayControllerToggleBinding: normalized,
        });
        await refreshPreferencesCache();
        updateOverlayControllerShortcutUiFromPrefs(getCachedPreferences());
      }

      async function commitOverlayControllerControlModeShortcutBinding(
        binding,
      ) {
        const normalized =
          normalizeOverlayControllerControlModeBinding(binding);
        if (!normalized?.length) return;
        const toggleBinding = getOverlayControllerToggleBindingFromPrefs(
          getCachedPreferences(),
        );
        if (overlayControllerBindingsOverlap(normalized, toggleBinding)) {
          showOverlayControllerBindingInvalidState(
            overlayControllerControlModeShortcutBtn,
            restoreSavedOverlayControllerControlModeShortcutLabel,
          );
          return;
        }
        window.__preferencesCache = {
          ...getCachedPreferences(),
          overlayControllerControlModeBinding: [...normalized],
        };
        updateOverlayControllerControlModeShortcutUiFromPrefs(
          getCachedPreferences(),
        );
        await window.api.savePreferences({
          overlayControllerControlModeBinding: normalized,
        });
        await refreshPreferencesCache();
        updateOverlayControllerControlModeShortcutUiFromPrefs(
          getCachedPreferences(),
        );
      }

      function pollOverlayControllerShortcutCapture() {
        if (!isListeningForOverlayControllerShortcut) return;
        const pad = window.__getMainNavigationGamepad?.() || null;
        const pressed = getPressedOverlayControllerCaptureButtons(pad);
        const now = performance.now();

        if (overlayControllerShortcutWaitingForNeutral) {
          if (!pressed.length) {
            overlayControllerShortcutWaitingForNeutral = false;
            overlayControllerShortcutCandidate = [];
            overlayControllerShortcutStartedAt = 0;
          }
          overlayControllerShortcutCaptureFrame = requestAnimationFrame(
            pollOverlayControllerShortcutCapture,
          );
          return;
        }

        if (!overlayControllerShortcutCandidate.length) {
          if (pressed.length) {
            overlayControllerShortcutCandidate = pressed;
            overlayControllerShortcutStartedAt = now;
            if (overlayControllerShortcutBtn) {
              overlayControllerShortcutBtn.textContent =
                formatOverlayControllerToggleBinding(
                  overlayControllerShortcutCandidate,
                );
            }
          }
          overlayControllerShortcutCaptureFrame = requestAnimationFrame(
            pollOverlayControllerShortcutCapture,
          );
          return;
        }

        const merged = normalizeOverlayControllerToggleBinding(
          [...overlayControllerShortcutCandidate, ...pressed],
          null,
        );
        if (merged?.length) {
          overlayControllerShortcutCandidate = merged;
          if (overlayControllerShortcutBtn) {
            overlayControllerShortcutBtn.textContent =
              formatOverlayControllerToggleBinding(
                overlayControllerShortcutCandidate,
              );
          }
        }

        const shouldCommit =
          !pressed.length ||
          now - overlayControllerShortcutStartedAt >=
            OVERLAY_CONTROLLER_CAPTURE_SETTLE_MS;
        if (shouldCommit) {
          const binding = [...overlayControllerShortcutCandidate];
          cleanupOverlayControllerShortcutRecording();
          commitOverlayControllerShortcutBinding(binding).catch((err) => {
            console.error(
              tUi("log.preferencesSaveFailed", "Failed to save preferences:"),
              err,
            );
            restoreSavedOverlayControllerShortcutLabel().catch(() => {});
          });
          return;
        }

        overlayControllerShortcutCaptureFrame = requestAnimationFrame(
          pollOverlayControllerShortcutCapture,
        );
      }

      function pollOverlayControllerControlModeShortcutCapture() {
        if (!isListeningForOverlayControllerControlModeShortcut) return;
        const pad = window.__getMainNavigationGamepad?.() || null;
        const pressed = getPressedOverlayControllerCaptureButtons(
          pad,
          OVERLAY_CONTROLLER_CONTROL_MODE_CAPTURE_BUTTON_SET,
        );
        const now = performance.now();

        if (overlayControllerControlModeShortcutWaitingForNeutral) {
          if (!pressed.length) {
            overlayControllerControlModeShortcutWaitingForNeutral = false;
            overlayControllerControlModeShortcutCandidate = [];
            overlayControllerControlModeShortcutStartedAt = 0;
          }
          overlayControllerControlModeShortcutCaptureFrame =
            requestAnimationFrame(
              pollOverlayControllerControlModeShortcutCapture,
            );
          return;
        }

        if (!overlayControllerControlModeShortcutCandidate.length) {
          if (pressed.length) {
            overlayControllerControlModeShortcutCandidate = pressed;
            overlayControllerControlModeShortcutStartedAt = now;
            if (overlayControllerControlModeShortcutBtn) {
              overlayControllerControlModeShortcutBtn.textContent =
                formatOverlayControllerBinding(
                  overlayControllerControlModeShortcutCandidate,
                  {
                    normalize: normalizeOverlayControllerControlModeBinding,
                  },
                );
            }
          }
          overlayControllerControlModeShortcutCaptureFrame =
            requestAnimationFrame(
              pollOverlayControllerControlModeShortcutCapture,
            );
          return;
        }

        const merged = normalizeOverlayControllerControlModeBinding(
          [...overlayControllerControlModeShortcutCandidate, ...pressed],
          null,
        );
        if (merged?.length) {
          overlayControllerControlModeShortcutCandidate = merged;
          if (overlayControllerControlModeShortcutBtn) {
            overlayControllerControlModeShortcutBtn.textContent =
              formatOverlayControllerBinding(
                overlayControllerControlModeShortcutCandidate,
                {
                  normalize: normalizeOverlayControllerControlModeBinding,
                },
              );
          }
        }

        const shouldCommit =
          !pressed.length ||
          now - overlayControllerControlModeShortcutStartedAt >=
            OVERLAY_CONTROLLER_CAPTURE_SETTLE_MS;
        if (shouldCommit) {
          const binding = [...overlayControllerControlModeShortcutCandidate];
          cleanupOverlayControllerControlModeShortcutRecording();
          commitOverlayControllerControlModeShortcutBinding(binding).catch(
            (err) => {
              console.error(
                tUi("log.preferencesSaveFailed", "Failed to save preferences:"),
                err,
              );
              restoreSavedOverlayControllerControlModeShortcutLabel().catch(
                () => {},
              );
            },
          );
          return;
        }

        overlayControllerControlModeShortcutCaptureFrame =
          requestAnimationFrame(
            pollOverlayControllerControlModeShortcutCapture,
          );
      }

      if (overlayControllerShortcutBtn) {
        overlayControllerShortcutBtn.addEventListener("click", () => {
          if (
            overlayControllerShortcutBtn.classList.contains("listening") ||
            overlayControllerShortcutBtn.textContent === getPressButtonsLabel()
          ) {
            cleanupOverlayControllerShortcutRecording();
            restoreSavedOverlayControllerShortcutLabel().catch(() => {});
            return;
          }

          if (isListeningForShortcut) {
            cleanupShortcutRecording();
            restoreSavedShortcutLabel();
          }
          if (isListeningForInteractShortcut) {
            cleanupInteractShortcutRecording();
            restoreSavedInteractShortcutLabel();
          }
          if (isListeningForOverlayControllerControlModeShortcut) {
            cleanupOverlayControllerControlModeShortcutRecording();
            restoreSavedOverlayControllerControlModeShortcutLabel().catch(
              () => {},
            );
          }

          isListeningForOverlayControllerShortcut = true;
          overlayControllerShortcutWaitingForNeutral = true;
          overlayControllerShortcutCandidate = [];
          overlayControllerShortcutStartedAt = 0;
          overlayControllerShortcutBtn.textContent = getPressButtonsLabel();
          overlayControllerShortcutBtn.classList.add("listening");
          overlayControllerShortcutCaptureFrame = requestAnimationFrame(
            pollOverlayControllerShortcutCapture,
          );
        });
      }

      if (overlayControllerControlModeShortcutBtn) {
        overlayControllerControlModeShortcutBtn.addEventListener(
          "click",
          () => {
            if (
              overlayControllerControlModeShortcutBtn.classList.contains(
                "listening",
              ) ||
              overlayControllerControlModeShortcutBtn.textContent ===
                getPressButtonsLabel()
            ) {
              cleanupOverlayControllerControlModeShortcutRecording();
              restoreSavedOverlayControllerControlModeShortcutLabel().catch(
                () => {},
              );
              return;
            }

            if (isListeningForShortcut) {
              cleanupShortcutRecording();
              restoreSavedShortcutLabel();
            }
            if (isListeningForInteractShortcut) {
              cleanupInteractShortcutRecording();
              restoreSavedInteractShortcutLabel();
            }
            if (isListeningForOverlayControllerShortcut) {
              cleanupOverlayControllerShortcutRecording();
              restoreSavedOverlayControllerShortcutLabel().catch(() => {});
            }

            isListeningForOverlayControllerControlModeShortcut = true;
            overlayControllerControlModeShortcutWaitingForNeutral = true;
            overlayControllerControlModeShortcutCandidate = [];
            overlayControllerControlModeShortcutStartedAt = 0;
            overlayControllerControlModeShortcutBtn.textContent =
              getPressButtonsLabel();
            overlayControllerControlModeShortcutBtn.classList.add("listening");
            overlayControllerControlModeShortcutCaptureFrame =
              requestAnimationFrame(
                pollOverlayControllerControlModeShortcutCapture,
              );
          },
        );
      }

      window.refreshOverlayControllerShortcutLabel = () => {
        if (
          !overlayControllerShortcutBtn ||
          overlayControllerShortcutBtn.classList.contains("listening")
        ) {
          return;
        }
        updateOverlayControllerShortcutUiFromPrefs(getCachedPreferences());
      };

      window.refreshOverlayControllerControlModeShortcutLabel = () => {
        if (
          !overlayControllerControlModeShortcutBtn ||
          overlayControllerControlModeShortcutBtn.classList.contains(
            "listening",
          )
        ) {
          return;
        }
        updateOverlayControllerControlModeShortcutUiFromPrefs(
          getCachedPreferences(),
        );
      };

      // Overlay shortcut functionality
      const overlayShortcutBtn = document.getElementById(
        "overlay-shortcut-btn",
      );
      let isListeningForShortcut = false;
      let pressedKeys = new Set();
      let shortcutTimeout;
      let currentKeyHandler = null;
      const getPressKeysLabel = () =>
        tUi("ui.shortcut.pressKeys", "Press keys...");

      const normalizeShortcutKey = (event) => {
        if (event.key === "AltGraph") return "AltGraph";
        if (event.key === "Alt" && event.location === 2) return "AltGraph";
        return event.key;
      };

      const buildShortcutCombo = (keysSet, opts = {}) => {
        const allowSingle = opts.allowSingle === true;
        const keys = [];
        const hasCtrl = keysSet.has("Control");
        const hasShift = keysSet.has("Shift");
        const hasAltGr = keysSet.has("AltGraph");
        const hasAlt = keysSet.has("Alt");

        if (hasCtrl) keys.push("Control");
        if (hasShift) keys.push("Shift");
        if (hasAltGr) keys.push("AltGr");
        else if (hasAlt) keys.push("Alt");

        const mainKeys = [...keysSet].filter(
          (k) => !["Control", "Shift", "Alt", "AltGraph", "Meta"].includes(k),
        );
        if (mainKeys.length > 0) {
          const mainKey = mainKeys[0];
          keys.push(mainKey.length === 1 ? mainKey.toUpperCase() : mainKey);
          if (!allowSingle && keys.length < 2) return null;
          return keys.join("+");
        }
        return null;
      };

      overlayShortcutBtn.addEventListener("click", () => {
        if (
          overlayShortcutBtn.textContent === getPressKeysLabel() ||
          overlayShortcutBtn.classList.contains("listening")
        ) {
          cleanupShortcutRecording();
          restoreSavedShortcutLabel();
          return;
        }

        overlayShortcutBtn.textContent = getPressKeysLabel();
        overlayShortcutBtn.classList.add("listening");
        isListeningForShortcut = true;
        pressedKeys.clear();

        if (isListeningForInteractShortcut) {
          cleanupInteractShortcutRecording();
          restoreSavedInteractShortcutLabel();
        }

        const handleKeyDown = (e) => {
          if (!isListeningForShortcut) return;

          e.preventDefault();
          pressedKeys.add(normalizeShortcutKey(e));

          clearTimeout(shortcutTimeout);
          shortcutTimeout = setTimeout(() => {
            if (!isListeningForShortcut) return;
            const combo = buildShortcutCombo(pressedKeys, {
              allowSingle: false,
            });
            if (!combo) {
              overlayShortcutBtn.textContent = tUi(
                "ui.shortcut.invalidCombo",
                "Invalid combo",
              );
              setTimeout(() => restoreSavedShortcutLabel(), 1200);
            } else {
              overlayShortcutBtn.textContent = combo;
              window.api.savePreferences({ overlayShortcut: combo });
              window.api.updateOverlayShortcut?.(combo);
            }

            cleanupShortcutRecording();
          }, 400);
        };

        currentKeyHandler = handleKeyDown;
        document.addEventListener("keydown", handleKeyDown);
      });

      function cleanupShortcutRecording() {
        isListeningForShortcut = false;
        pressedKeys.clear();
        clearTimeout(shortcutTimeout);
        overlayShortcutBtn.classList.remove("listening");

        if (currentKeyHandler) {
          document.removeEventListener("keydown", currentKeyHandler);
          currentKeyHandler = null;
        }
      }

      async function restoreSavedShortcutLabel() {
        await loadPreferencesCached();
        const prefs = getCachedPreferences();
        overlayShortcutBtn.textContent =
          prefs?.overlayShortcut || tUi("overlay-shortcut-btn", "Set Shortcut");
      }
      window.refreshShortcutLabel = () => {
        if (
          !overlayShortcutBtn ||
          overlayShortcutBtn.classList.contains("listening")
        )
          return;
        restoreSavedShortcutLabel();
      };

      // Overlay interaction shortcut functionality
      const overlayInteractShortcutBtn = document.getElementById(
        "overlay-interact-shortcut-btn",
      );
      const DEFAULT_OVERLAY_INTERACT_SHORTCUT = "\\";
      let isListeningForInteractShortcut = false;
      let pressedInteractKeys = new Set();
      let interactShortcutTimeout;
      let currentInteractKeyHandler = null;

      function formatInteractShortcutLabel(value) {
        if (!value) return "";
        return value
          .replace(/(^|\\+)AltGr(\\+|$)/g, (match, p1, p2) => {
            return `${p1}${tUi("overlay-interact-shortcut-btn", "Right Alt")}${p2}`;
          })
          .replace(/(^|\\+)Backslash(\\+|$)/gi, (match, p1, p2) => {
            return `${p1}\\${p2}`;
          });
      }

      function updateInteractShortcutInfoText() {
        const infoEl = document.getElementById(
          "overlay-interact-shortcut-info",
        );
        if (!infoEl) return;
        const titleText = tUi(
          "title.overlay-interact-shortcut-info",
          "Toggle interaction: press once to enable drag/scroll, press again to return to click-through. Requires a non-modifier key (e.g. \\).",
        );
        const ariaText = tUi("aria.overlay-interact-shortcut-info", titleText);
        infoEl.title = titleText;
        infoEl.setAttribute("aria-label", ariaText);
      }
      window.refreshInteractShortcutInfo = updateInteractShortcutInfoText;

      overlayInteractShortcutBtn?.addEventListener("click", () => {
        if (
          overlayInteractShortcutBtn.textContent === getPressKeysLabel() ||
          overlayInteractShortcutBtn.classList.contains("listening")
        ) {
          cleanupInteractShortcutRecording();
          restoreSavedInteractShortcutLabel();
          return;
        }

        if (isListeningForShortcut) {
          cleanupShortcutRecording();
          restoreSavedShortcutLabel();
        }

        overlayInteractShortcutBtn.textContent = getPressKeysLabel();
        overlayInteractShortcutBtn.classList.add("listening");
        isListeningForInteractShortcut = true;
        pressedInteractKeys.clear();

        const handleKeyDown = (e) => {
          if (!isListeningForInteractShortcut) return;

          e.preventDefault();
          pressedInteractKeys.add(normalizeShortcutKey(e));

          clearTimeout(interactShortcutTimeout);
          interactShortcutTimeout = setTimeout(() => {
            if (!isListeningForInteractShortcut) return;

            const combo = buildShortcutCombo(pressedInteractKeys, {
              allowSingle: true,
            });
            if (!combo) {
              overlayInteractShortcutBtn.textContent = tUi(
                "ui.shortcut.invalidCombo",
                "Invalid combo",
              );
              setTimeout(() => restoreSavedInteractShortcutLabel(), 1200);
            } else {
              overlayInteractShortcutBtn.textContent =
                formatInteractShortcutLabel(combo);
              window.api.savePreferences({ overlayInteractShortcut: combo });
            }

            cleanupInteractShortcutRecording();
          }, 400);
        };

        currentInteractKeyHandler = handleKeyDown;
        document.addEventListener("keydown", handleKeyDown);
      });

      function cleanupInteractShortcutRecording() {
        isListeningForInteractShortcut = false;
        pressedInteractKeys.clear();
        clearTimeout(interactShortcutTimeout);
        overlayInteractShortcutBtn?.classList.remove("listening");

        if (currentInteractKeyHandler) {
          document.removeEventListener("keydown", currentInteractKeyHandler);
          currentInteractKeyHandler = null;
        }
      }

      async function restoreSavedInteractShortcutLabel() {
        await loadPreferencesCached();
        const prefs = getCachedPreferences();
        overlayInteractShortcutBtn.textContent =
          formatInteractShortcutLabel(prefs?.overlayInteractShortcut) ||
          formatInteractShortcutLabel(DEFAULT_OVERLAY_INTERACT_SHORTCUT);
      }
      window.refreshInteractShortcutLabel = () => {
        if (
          !overlayInteractShortcutBtn ||
          overlayInteractShortcutBtn.classList.contains("listening")
        )
          return;
        restoreSavedInteractShortcutLabel();
      };
