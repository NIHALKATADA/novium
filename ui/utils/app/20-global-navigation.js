
      // GLOBAL NAV MANAGER (keyboard + gamepad)

      //Dashboard Navigation
      if (!window.dashboardArrow) {
        (function () {
          function visibleCards() {
            const grid = document.getElementById("dashboardGrid");
            if (!grid) return [];
            return Array.from(grid.querySelectorAll(".dash-card")).filter(
              (el) =>
                el.offsetParent !== null &&
                getComputedStyle(el).display !== "none",
            );
          }
          function gridCols() {
            const grid = document.getElementById("dashboardGrid");
            if (!grid) return 1;
            const tpl = getComputedStyle(grid).gridTemplateColumns || "";
            const cols = tpl.split(" ").filter(Boolean).length;
            return Math.max(cols || 1, 1);
          }
          window.dashboardArrow = function (evtOrKey) {
            const key = typeof evtOrKey === "string" ? evtOrKey : evtOrKey?.key;
            const cards = visibleCards();
            if (!cards.length) return;

            const active =
              document.querySelector("#dashboardGrid .dash-card.active") ||
              document.querySelector("#dashboardGrid .dash-card:focus") ||
              cards[0];
            let idx = Math.max(0, cards.indexOf(active));
            const cols = gridCols();

            switch (key) {
              case "ArrowLeft":
                idx -= 1;
                break;
              case "ArrowRight":
                idx += 1;
                break;
              case "ArrowUp":
                idx -= cols;
                break;
              case "ArrowDown":
                idx += cols;
                break;
              case "Home":
                idx = 0;
                break;
              case "End":
                idx = cards.length - 1;
                break;
              default:
                return;
            }
            window.dashboardFocusCardAt?.(idx);
          };
        })();
      }

      (function () {
        if (window.__unifiedNavActive) return;
        window.__unifiedNavActive = true;
        window.__unifiedGpActive = true;

        // ---- Options
        const controllerNavigation = window.AchievementsMainControllerNavigation;
        const DEADZONE = controllerNavigation.LEFT_DEADZONE;
        const REPEAT_MS = 160;
        const controllerSession = controllerNavigation.createInputSession({
          onDiagnostic: (message, data) => logUiEvent("info", message, data),
        });
        let gamepadFrame = 0;
        let navigationDestroyed = false;
        function getMainNavigationGamepad() {
          return controllerSession.getGamepad(navigator.getGamepads?.() || []);
        }

        // ---- Utils
        const $ = (sel) => document.querySelector(sel);
        const byId = (id) => document.getElementById(id);
        const isHidden = (el) =>
          !el ||
          el.classList.contains("hidden") ||
          getComputedStyle(el).display === "none" ||
          getComputedStyle(el).visibility === "hidden";
        const isVisible = (el) => el && !isHidden(el);
        const isTypingTarget = (el) =>
          el &&
          (el.isContentEditable ||
            (el.tagName === "INPUT" &&
              el.type !== "checkbox" &&
              el.type !== "radio") ||
            el.tagName === "TEXTAREA" ||
            el.tagName === "SELECT");

        // ---- RS scroll helpers ----

        window.__lastScrollSource = { src: null, t: 0 };
        function markScrollSource(src) {
          window.__lastScrollSource = { src, t: performance.now() };
        }
        function wasRSRecently(ms = 220) {
          const s = window.__lastScrollSource;
          return s && s.src === "rs" && performance.now() - s.t < ms;
        }
        const RS_DEADZONE = controllerNavigation.RIGHT_DEADZONE;
        let rsSelection = { element: null, direction: 0, nextAt: 0 };
        let rsRemainder = { target: null, axis: "", value: 0 };

        function canScroll(el, axis = "y") {
          if (!el) return false;
          if (
            el === document.scrollingElement ||
            el === document.documentElement ||
            el === document.body
          ) {
            return axis === "y"
              ? el.scrollHeight > el.clientHeight + 1
              : el.scrollWidth > el.clientWidth + 1;
          }
          const cs = getComputedStyle(el);
          const overflow = axis === "y" ? cs.overflowY : cs.overflowX;
          const canOverflow =
            overflow === "auto" ||
            overflow === "scroll" ||
            overflow === "overlay";
          return (
            canOverflow &&
            (axis === "y"
              ? el.scrollHeight > el.clientHeight + 1
              : el.scrollWidth > el.clientWidth + 1)
          );
        }

        function resolveScrollTarget({ axis = "y", overlay, focused }) {
          const candidates = [];

          const focusContainer = focused?.closest(
            ".tab-content, .settings-tabs-content, [data-scroll-container='1'], #dashboardCollectionsList, .dashboard-collection-create-layout, .dashboard-details-scroll, #dashboardBody, .modal-content, #bootOnboardingList",
          );
          if (focusContainer) candidates.push(focusContainer);

          if (overlay === "settings") {
            candidates.push(
              activeSettingsPanel(),
              document.querySelector(".settings-tabs-content") ||
                document.querySelector(".settings-content"),
            );
          } else if (overlay === "dashboard") {
            const details = document.querySelector("#dashboardGameDetails:not([hidden]) .dashboard-details-scroll");
            if (details && (details.contains(focused) || document.getElementById("dashboardPanel")?.matches(".has-game-page,.dashboard-narrow-details"))) candidates.push(details);
            candidates.push(document.getElementById("dashboardBody"));
          } else if (overlay === "collections") {
            candidates.push(
              document.getElementById("dashboardCollectionsList"),
            );
          } else if (overlay === "collection-create") {
            candidates.push(
              document.querySelector(
                "#dashboardCollectionCreateModal .dashboard-collection-create-layout",
              ),
            );
          } else if (overlay === "onboarding") {
            const bootModal = document.getElementById("bootOnboardingModal");
            const bootList = bootModal?.querySelector("#bootOnboardingList");
            if (bootList) candidates.push(bootList);
            const modal = bootModal?.querySelector(".modal-content");
            if (modal) candidates.push(modal);
          } else if (overlay === "config") {
            const modal = document
              .getElementById("configModal")
              ?.querySelector(".modal-content");
            if (modal) candidates.push(modal);
          } else {
            const main = document.getElementById("mainScroll");
            if (main) candidates.push(main);
            candidates.push(
              document.querySelector(
                "[data-scroll-container='1'], .scroll-container",
              ),
            );
            candidates.push(document.scrollingElement);
            candidates.push(document.documentElement);
            candidates.push(document.body);
          }

          return (
            candidates.filter(Boolean).find((el) => (overlay !== "dashboard" || !window.DashboardNavigation || window.DashboardNavigation.visible(el)) && canScroll(el, axis)) || null
          );
        }

        function scrollByPage(direction) {
          const overlay =
            (typeof getActiveOverlaySafe === "function" &&
              getActiveOverlaySafe()) ||
            "main";
          const target = resolveScrollTarget({
            axis: "y",
            overlay,
            focused: document.activeElement,
          });
          if (!target) return;

          const step =
            target === document.body ||
            target === document.documentElement ||
            target === document.scrollingElement
              ? window.innerHeight
              : target.clientHeight;
          const delta = direction === "down" ? step : -step;

          if (
            target === document.body ||
            target === document.documentElement ||
            target === document.scrollingElement
          ) {
            window.scrollBy({ top: delta, behavior: "auto" });
          } else {
            target.scrollTop += delta;
          }
          markScrollSource("kb");
          window.__markDashboardUserScroll?.();
          if (overlay === "dashboard") {
            window.focusFirstVisibleDashCard?.();
          }
        }

        function findScrollableFrom(start, axis = "y") {
          let el = start;
          if (
            el &&
            el.tagName === "SELECT" &&
            el.getAttribute("data-sel-open") === "1"
          ) {
            return el;
          }
          while (el && el !== document.documentElement) {
            if (canScroll(el, axis)) return el;
            el = el.parentElement || el.parentNode;
          }
          return null;
        }

        function wheelOn(el, dx, dy) {
          if (!el) return;
          const evt = new WheelEvent("wheel", {
            deltaX: dx,
            deltaY: dy,
            bubbles: true,
            cancelable: true,
          });
          const notPrevented =
            el.dispatchEvent(evt) !== false && !evt.defaultPrevented;
          if (notPrevented) {
            if (Math.abs(dy) > 0 && canScroll(el, "y")) el.scrollTop += dy;
            if (Math.abs(dx) > 0 && canScroll(el, "x")) el.scrollLeft += dx;
          }
        }

        function rightStickScroll(dy, dx) {
          markScrollSource("rs");
          window.__markDashboardUserScroll?.();

          const overlay =
            (typeof getActiveOverlaySafe === "function" &&
              getActiveOverlaySafe()) ||
            "main";
          const focused = document.activeElement;
          const axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";

          const target = resolveScrollTarget({ axis, overlay, focused });
          if (!target) return;

          if (rsRemainder.target !== target || rsRemainder.axis !== axis) {
            rsRemainder = { target, axis, value: 0 };
          }
          const accumulated = rsRemainder.value + (axis === "y" ? dy : dx);
          const amount = Math.trunc(accumulated);
          rsRemainder.value = accumulated - amount;
          if (!amount) return;
          if (axis === "y") target.scrollTop += amount;
          else target.scrollLeft += amount;

          if (
            axis === "y" &&
            window.__dashboardOpen &&
            target.id === "dashboardBody"
          ) {
            cancelAnimationFrame(window.__dashFocusRAF || 0);
            window.__dashFocusRAF = requestAnimationFrame(() => {
              if (!wasRSRecently()) return;

              const hoverCard = document.querySelector(
                "#dashboardGrid .dash-card:hover",
              );
              if (hoverCard) return;

              const active = document.activeElement?.closest?.(".dash-card");
              if (active) {
                const bodyRect = target.getBoundingClientRect();
                const r = active.getBoundingClientRect();
                const stillVisible =
                  r.bottom > bodyRect.top + 1 && r.top < bodyRect.bottom - 1;
                if (stillVisible) return;
              }

              window.focusFirstVisibleDashCard?.();
            });
          }
        }

        function handleMainRightStick(rx, ry, elapsedSeconds, now) {
          if (window.ConfigListSearch?.scroll(controllerNavigation.scrollDelta(ry, elapsedSeconds))) return;
          const focused = document.activeElement;
          if (focused?.tagName === "SELECT" && isSelectOpen(focused)) {
            rsRemainder = { target: null, axis: "", value: 0 };
            const direction = Math.abs(ry) > RS_DEADZONE ? Math.sign(ry) : 0;
            if (!direction) {
              rsSelection = { element: null, direction: 0, nextAt: 0 };
              return;
            }
            const first = rsSelection.element !== focused || rsSelection.direction !== direction;
            if (first || now >= rsSelection.nextAt) {
              moveSelectBy(focused, direction);
              rsSelection = { element: focused, direction, nextAt: now + (first ? 400 : REPEAT_MS) };
            }
            return;
          }
          rsSelection = { element: null, direction: 0, nextAt: 0 };
          const dy = controllerNavigation.scrollDelta(ry, elapsedSeconds);
          const dx = controllerNavigation.scrollDelta(rx, elapsedSeconds);
          if (dy || dx) rightStickScroll(dy, dx);
          else rsRemainder = { target: null, axis: "", value: 0 };
        }

        //Keyboard Scroll
        document.getElementById("dashboardBody")?.addEventListener(
          "scroll",
          () => {
            if (!wasRSRecently()) return;
            if (!window.__dashboardOpen) return;
            cancelAnimationFrame(window.__dashFocusRAF || 0);
            window.__dashFocusRAF = requestAnimationFrame(() => {
              window.focusFirstVisibleDashCard?.();
            });
          },
          { passive: true },
        );

        (function installScrollSourceMarkers() {
          const db = document.getElementById("dashboardBody");
          if (!db || db.__sourceMarkersInstalled) return;
          db.__sourceMarkersInstalled = true;

          db.addEventListener("wheel", () => markScrollSource("mouse"), {
            passive: true,
            capture: true,
          });
          db.addEventListener("touchmove", () => markScrollSource("touch"), {
            passive: true,
            capture: true,
          });
        })();

        // === Select dropdown behavior (Main Window) ===
        const SELECT_OPEN_ATTR = "data-sel-open";
        let dashboardFloatingSelect = null;

        function isSelectEl(el) {
          return el && el.tagName === "SELECT";
        }
        function isSelectOpen(el) {
          return el && el.getAttribute(SELECT_OPEN_ATTR) === "1";
        }

        function placeholderIndex(select) {
          const opts = Array.from(select.options || []);
          let idx = opts.findIndex(
            (o) =>
              o.disabled ||
              o.value === "" ||
              /^select$/i.test((o.text || "").trim()),
          );
          if (idx < 0) idx = 0;
          return idx;
        }
        function isSkippableOption(opt) {
          if (!opt) return true;
          const txt = (opt.text || "").trim();
          return opt.disabled || opt.value === "" || /^select$/i.test(txt);
        }

        function nextSelectableIndex(select, fromIndex, dir) {
          const { options } = select;
          let i = fromIndex;

          if (isSkippableOption(options[i])) {
            i = dir > 0 ? -1 : options.length;
          }
          for (let step = 0; step < options.length; step++) {
            i += dir;
            if (i < 0 || i >= options.length) break;
            if (!isSkippableOption(options[i])) return i;
          }
          return fromIndex;
        }

        function moveSelectBy(select, steps) {
          if (!select || select.tagName !== "SELECT" || !Number.isFinite(steps))
            return;
          const dir = Math.sign(steps);
          let todo = Math.abs(steps);
          let idx = select.selectedIndex;

          while (todo-- > 0) {
            const ni = nextSelectableIndex(select, idx, dir);
            if (ni === idx) break;
            idx = ni;
          }
          if (idx !== select.selectedIndex) {
            select.selectedIndex = idx;
            const opt = select.options[idx];
            if (opt) opt.scrollIntoView({ block: "nearest" });
          }
        }

        function restoreDashboardFloatingSelect(select) {
          const state = dashboardFloatingSelect;
          if (!state || state.select !== select) return;
          document.removeEventListener(
            "pointerdown",
            state.onOutsidePointer,
            true,
          );
          window.removeEventListener("resize", state.onResize);
          if (state.placeholder.isConnected) {
            state.placeholder.replaceWith(select);
          } else if (state.parent.isConnected) {
            state.parent.insertBefore(
              select,
              state.nextSibling?.parentNode === state.parent
                ? state.nextSibling
                : null,
            );
          }
          select.style.cssText = state.originalStyle;
          dashboardFloatingSelect = null;
        }

        function floatDashboardSelect(select, rect, size) {
          const parent = select.parentNode;
          if (!parent) return;
          const computed = getComputedStyle(select);
          const visual = {
            font: computed.font,
            color: computed.color,
            backgroundColor: computed.backgroundColor,
            border: computed.border,
            borderRadius: computed.borderRadius,
          };
          const placeholder = document.createElement("span");
          placeholder.setAttribute("aria-hidden", "true");
          placeholder.style.cssText = `display:block;flex:0 0 ${rect.width}px;width:${rect.width}px;height:${rect.height}px`;
          const originalStyle = select.style.cssText;
          const nextSibling = select.nextSibling;
          parent.insertBefore(placeholder, select);
          const minTop = Math.max(
            8,
            (document
              .getElementById("dashboardOverlay")
              ?.getBoundingClientRect().top || 0) + 8,
          );
          const height = Math.min(
            Math.max(60, size * Math.max(26, rect.height) + 4),
            Math.max(60, window.innerHeight - minTop - 8),
          );
          const top = Math.max(
            minTop,
            Math.min(rect.top, window.innerHeight - height - 8),
          );
          const left = Math.max(
            8,
            Math.min(rect.left, window.innerWidth - rect.width - 8),
          );
          document.body.appendChild(select);
          Object.assign(select.style, {
            position: "fixed",
            top: `${top}px`,
            left: `${left}px`,
            width: `${rect.width}px`,
            minWidth: "0",
            maxWidth: "none",
            height: `${height}px`,
            boxSizing: "border-box",
            zIndex: "10001",
            overflowY: "auto",
            ...visual,
          });
          const onOutsidePointer = (event) => {
            if (event.target === select || select.contains(event.target))
              return;
            closeSelectList(select, true);
          };
          const onResize = () => closeSelectList(select, false);
          dashboardFloatingSelect = {
            select,
            parent,
            nextSibling,
            placeholder,
            originalStyle,
            onOutsidePointer,
            onResize,
          };
          document.addEventListener("pointerdown", onOutsidePointer, true);
          window.addEventListener("resize", onResize);
        }

        function openSelectList(select) {
          if (select?.id === "configList") {
            if (window.ConfigListSearch) {
              window.ConfigListSearch.open();
              return;
            }
            void window
              .loadUiModule("utils/config-list-search.js")
              .then(() => {
                if (isSelectEl(select) && !isSelectOpen(select)) {
                  window.ConfigListSearch?.open();
                }
              })
              .catch((error) =>
                console.warn("config-list-search:load-failed", error),
              );
            return;
          }
          if (!isSelectEl(select) || isSelectOpen(select)) return;
          if (dashboardFloatingSelect) {
            closeSelectList(dashboardFloatingSelect.select, false);
          }
          const dashboardRect =
            select.closest("#dashboardHeader") ||
            select.id === "dashboardCollectionFilter"
              ? select.getBoundingClientRect()
              : null;
          select.setAttribute(SELECT_OPEN_ATTR, "1");
          select.dataset.prevIndex = String(select.selectedIndex);
          const size = Math.max(2, Math.min(8, select.options.length || 2));
          select.classList.add("sel-open");
          select.setAttribute("size", String(size));
          if (dashboardRect) floatDashboardSelect(select, dashboardRect, size);
          select.focus({ preventScroll: true });
          const i = Math.max(0, select.selectedIndex);
          if (select.options[i])
            select.options[i].scrollIntoView({ block: "nearest" });
        }
        function closeSelectList(select, confirm) {
          if (!isSelectEl(select) || !isSelectOpen(select)) return;

          const prevIdxRaw = select.dataset.prevIndex;
          const prevIdx = Number.isFinite(+prevIdxRaw) ? +prevIdxRaw : -1;

          if (!confirm) {
            const fallback = placeholderIndex(select);
            const target = prevIdx >= 0 ? prevIdx : fallback;
            select.selectedIndex = Math.max(
              0,
              Math.min(select.options.length - 1, target),
            );
          }

          select.classList.remove("sel-open");
          select.removeAttribute("size");
          select.removeAttribute(SELECT_OPEN_ATTR);
          restoreDashboardFloatingSelect(select);

          const changed =
            prevIdx >= 0 ? select.selectedIndex !== prevIdx : true;
          if (changed) {
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }

          delete select.dataset.prevIndex;
          select.focus({ preventScroll: true });
        }

        window.__openMainSelectList = openSelectList;
        window.__closeMainSelectList = closeSelectList;
        window.__closeDashboardFloatingSelect = () => {
          if (dashboardFloatingSelect) {
            closeSelectList(dashboardFloatingSelect.select, false);
          }
        };

        function handleOpenSelectKey(e, select) {
          const key = e.key;
          if (key === "ArrowDown" || key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            const dir = key === "ArrowDown" ? +1 : -1;
            let i = select.selectedIndex;
            i = Math.max(0, Math.min(select.options.length - 1, i + dir));
            select.selectedIndex = i;
            const opt = select.options[i];
            if (opt) opt.scrollIntoView({ block: "nearest" });
            return;
          }
          if (key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            closeSelectList(select, /*confirm*/ true);
            return;
          }
          if (key === "Escape" || key === "Backspace") {
            e.preventDefault();
            e.stopPropagation();
            closeSelectList(select, /*confirm*/ false);
            return;
          }

          if (key === "Tab") {
            closeSelectList(select, /*confirm*/ true);
            return;
          }

          if (key === "ArrowLeft" || key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            if (getActiveOverlaySafe() === "dashboard") {
              closeSelectList(select, /*confirm*/ true);
              dashArrow(key);
            }
          }
        }

        function getActiveOverlaySafe() {
          const tourOverlay = byId("noviumTourOverlay");
          if (tourOverlay && !tourOverlay.classList.contains("hidden")) {
            return "tour";
          }
          if (byId("noviumQuickSetupDialog")?.open) {
            return "quick-setup";
          }
          if (byId("saveImportPreviewDialog")?.open) {
            return "save-import";
          }
          const confirmModal = byId("appConfirmModal");
          if (confirmModal && !confirmModal.classList.contains("hidden")) {
            return "confirm";
          }
          const restoreModal = byId("profileRestoreOnboardingModal");
          if (restoreModal && !restoreModal.classList.contains("hidden")) {
            return "profile-restore";
          }
          const onboardingModal = byId("bootOnboardingModal");
          if (
            onboardingModal &&
            !onboardingModal.classList.contains("hidden")
          ) {
            return "onboarding";
          }
          const collectionCreate = byId("dashboardCollectionCreateModal");
          if (
            collectionCreate &&
            !collectionCreate.classList.contains("hidden")
          ) {
            return "collection-create";
          }
          const collections = byId("dashboardCollectionsModal");
          if (collections && !collections.classList.contains("hidden")) {
            return "collections";
          }
          if (typeof window.getActiveOverlay === "function") {
            try {
              return window.getActiveOverlay();
            } catch {
              /* fallback */
            }
          }
          const settings = byId("settingsMenu");
          const dashboard = byId("dashboardOverlay");
          const config = byId("configModal");
          const onboarding = byId("bootOnboardingModal");
          const confirm = byId("appConfirmModal");
          if (onboarding && !onboarding.classList.contains("hidden"))
            return "onboarding";
          if (confirm && !confirm.classList.contains("hidden"))
            return "confirm";
          if (settings && !settings.classList.contains("hidden"))
            return "settings";
          if (config && !config.classList.contains("hidden")) return "config";
          if (dashboard && dashboard.classList.contains("open"))
            return "dashboard";
          return "main";
        }

        window.focusablesIn = function focusablesIn(root) {
          if (!root) return [];
          const nodes = root.querySelectorAll(
            'button,[href],input,select,textarea,summary,[tabindex]:not([tabindex="-1"])',
          );
          return Array.from(nodes).filter((el) => {
            if (el.disabled) return false;
            if (el.closest("[hidden]")) return false;
            const st = getComputedStyle(el);
            if (st.visibility === "hidden" || st.display === "none")
              return false;
            if (
              el.offsetWidth + el.offsetHeight + el.getClientRects().length ===
              0
            )
              return false;
            return true;
          });
        };

        function mainNavFocusList() {
          const topBar = byId("mainTopBar");
          const controlsRow = byId("mainControlsRow");
          const container = byId("buttonContainer");
          const filterVisibleButtons = (root) =>
            root
              ? Array.from(root.querySelectorAll("button")).filter((el) => {
                  if (el.disabled) return false;
                  if (el.closest("[hidden]")) return false;
                  const st = getComputedStyle(el);
                  if (st.visibility === "hidden" || st.display === "none")
                    return false;
                  if (
                    el.offsetWidth +
                      el.offsetHeight +
                      el.getClientRects().length ===
                    0
                  )
                    return false;
                  return true;
                })
              : [];
          const rowButtons = [
            ...filterVisibleButtons(topBar),
            ...filterVisibleButtons(controlsRow),
          ];
          const hasConfig = !!(byId("configList")?.value || "");
          const inContainer = window
            .focusablesIn(container)
            .filter(
              (el) =>
                hasConfig ||
                (el.id !== "edit-btn" && el.id !== "redownload-cover-btn"),
            );
          const headerControls = window
            .focusablesIn(byId("achievementsHeader"))
            .filter((el) => {
              if (el.id === "achievementsSearchInput") {
                return document
                  .getElementById("achievementsSearch")
                  ?.classList.contains("open");
              }
              return true;
            });
          const explicitOrder = [
            "toggleBtn",
            "createNewConfigBtn",
            "generateConfigsBtn",
            "configList",
            "edit-btn",
            "redownload-cover-btn",
            "muteProgressCheckbox",
            "deleteConfigBtn",
            "blacklistConfigBtn",
            "editConfigBtn",
            "backButton",
            "languageSelect",
            "achFilterStatusBtn",
            "achSortTimeBtn",
            "achSortNameBtn",
            "achSortRarityBtn",
            "achievementsSearchToggle",
            "achievementsSearchInput",
            "achievementsRefreshRarityBtn",
          ];
          const ordered = [];
          const seen = new Set();
          const candidates = inContainer.concat(headerControls);
          for (const id of explicitOrder) {
            const el = candidates.find((candidate) => candidate.id === id);
            if (el) {
              ordered.push(el);
              seen.add(el);
            }
          }
          const rest = candidates.filter((el) => !seen.has(el));
          return rowButtons.concat(ordered, rest);
        }

        function moveFocus(root, delta, list) {
          if (!root) return;
          const items = list || window.focusablesIn(root);
          if (!items.length) return;
          let idx = items.indexOf(document.activeElement);
          if (idx === -1) idx = delta > 0 ? -1 : 0;
          const next = items[(idx + delta + items.length) % items.length];
          next?.focus({ preventScroll: true });
          next?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        }

        // ---------- Settings navigation  ----------
        const __swallowScrollWhenSettings = (e) => {
          const open = !document
            .getElementById("settingsMenu")
            ?.classList.contains("hidden");
          if (!open) return;
          const isInsideAllowedOverlay = e.target?.closest?.(
            ".settings-content, #bootOnboardingModal:not(.hidden), #profileRestoreOnboardingModal:not(.hidden), #appConfirmModal:not(.hidden), #achievementEnablerModal:not(.hidden), #achievementMediaModal:not(.hidden), #onScreenKeyboardModal:not([hidden]), #gameArtworkModal[open]",
          );
          if (!isInsideAllowedOverlay) {
            e.preventDefault();
            e.stopPropagation();
          }
        };

        document.addEventListener("wheel", __swallowScrollWhenSettings, {
          passive: false,
          capture: true,
        });
        document.addEventListener("touchmove", __swallowScrollWhenSettings, {
          passive: false,
          capture: true,
        });
        let __settingsMode = null; // 'tabs' | 'section'

        function activeSettingsTabBtn() {
          return $(".settings-tab.active") || $(".settings-tab");
        }
        function activeSettingsPanel() {
          const btn = activeSettingsTabBtn();
          const id = btn?.getAttribute("data-tab");
          if (id === "platformGuide") ensureShortcutsTabContent();
          return id ? byId(id + "Tab") : null;
        }
        function ensureShortcutsTabContent() {
          const target = document.getElementById(
            "documentationShortcutsContent",
          );
          if (!target || target.dataset.ready === "1") return;
          const tpl = document.getElementById("shortcutsTabTemplate");
          if (!tpl) return;
          target.appendChild(tpl.content.cloneNode(true));
          target.dataset.ready = "1";
          const strings =
            typeof window.i18nUi?.getStrings === "function"
              ? window.i18nUi.getStrings()
              : null;
          if (
            strings &&
            typeof window.i18nUi?.applyLocaleStrings === "function"
          ) {
            window.i18nUi.applyLocaleStrings(strings);
            window.__refreshNotificationTimingLabels?.();
          }
          if (settingsSearchInput?.value.trim()) {
            filterSettings(settingsSearchInput.value);
          }
        }
        window.ensureShortcutsTabContent = ensureShortcutsTabContent;
        function settingsSectionFocusList(content) {
          const list = window.focusablesIn(content).filter((el) => {
            if (el.closest(".settings-tabs")) return false;
            if (el.classList.contains("settings-close-button")) return false;
            let ancestor = el.parentElement;
            while (ancestor && content.contains(ancestor)) {
              if (ancestor.tagName === "DETAILS" && !ancestor.open) {
                const summary = ancestor.querySelector(":scope > summary");
                if (!summary?.contains(el)) return false;
              }
              ancestor = ancestor.parentElement;
            }
            return true;
          });
          // The executable-search cancel control lives on the shared rail,
          // but remains reachable from Settings navigation while it is shown.
          const railCancel = byId("generationProgressCancelExecutableBtn");
          if (railCancel && !railCancel.hidden && !railCancel.disabled && railCancel.getClientRects().length) list.push(railCancel);
          return list;
        }
        function focusFirstInActiveSection() {
          const content = activeSettingsPanel() || $(".settings-content");
          const list = settingsSectionFocusList(content);
          (list[0] || content)?.focus({ preventScroll: true });
        }

        window.settingsEnterTabsMode = function () {
          __settingsMode = "tabs";
          window.__settingsMode = "tabs";
          const activeTab = document.querySelector(".settings-tab.active");
          if (activeTab) {
            activeTab.focus({ preventScroll: true });
          }
        };
        window.settingsEnterSectionMode = function () {
          __settingsMode = "section";
          window.__settingsMode = "section";
          const tabsContent = document.querySelector(".settings-tabs-content");
          const activePanel = tabsContent?.classList.contains("settings-search-active")
            ? tabsContent.querySelector(":scope > .tab-content:not(.settings-search-panel-hidden)") || activeSettingsPanel()
            : activeSettingsPanel();
          if (activePanel) {
            const firstFocusable = settingsSectionFocusList(activePanel)[0];
            (firstFocusable || activePanel)?.focus({ preventScroll: true });
          }
        };
        window.settingsTabsSelect = function () {
          const t = document.activeElement;
          if (t?.id === "settingsAchievementEnabler") {
            t.click();
            return;
          }
          if (t?.classList?.contains("settings-tab")) {
            t.click();
            setTimeout(() => window.settingsEnterSectionMode(), 0);
          }
        };
        window.settingsSectionFocusMove = function (delta) {
          const content = activeSettingsPanel() || $(".settings-content");
          const list = settingsSectionFocusList(content);
          if (!list.length) return;
          const cur = document.activeElement;
          let idx = list.findIndex(
            (el) => el === cur || (cur && el.contains(cur)),
          );
          if (idx === -1) idx = delta > 0 ? -1 : 0;
          const next = list[(idx + delta + list.length) % list.length];
          next?.focus({ preventScroll: true });
          if (next?.id !== "generationProgressCancelExecutableBtn") next?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        };

        function settingsAdjust(dir) {
          const el = document.activeElement;
          if (!el) return;
          if (el.tagName === "INPUT" && el.type === "checkbox") {
            el.checked = dir > 0;
            el.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (el.tagName === "INPUT" && el.type === "range") {
            const step = parseFloat(el.step || "1") || 1;
            const min = parseFloat(el.min || "0") || 0;
            const max = parseFloat(el.max || "100") || 100;
            const next = Math.max(
              min,
              Math.min(max, Number(el.value) + step * dir),
            );
            el.value = String(next);
            el.dispatchEvent(new Event("input", { bubbles: true }));
          } else if (el.tagName === "SELECT") {
            const i = Math.min(
              el.options.length - 1,
              Math.max(0, el.selectedIndex + dir),
            );
            if (i !== el.selectedIndex) {
              el.selectedIndex = i;
              el.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }
        }

        function settingsTabsFocusMove(delta) {
          const tabs = Array.from(
            document.querySelectorAll(
              "#settingsTabs .settings-guide-link, #settingsTabs .settings-tab",
            ),
          );
          if (!tabs.length) return;
          const focused = document.activeElement;
          let idx = tabs.indexOf(focused);
          if (idx < 0) idx = tabs.indexOf($(".settings-tab.active"));
          idx = (idx + delta + tabs.length) % tabs.length;
          tabs[idx]?.focus({ preventScroll: true });
          tabs[idx]?.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
        function settingsTabsCycle(delta) {
          const tabs = Array.from(document.querySelectorAll(".settings-tab"));
          const active = $(".settings-tab.active");
          if (!tabs.length || !active) return;
          let i = tabs.indexOf(active);
          i = (i + delta + tabs.length) % tabs.length;
          tabs[i]?.click();
        }
        function settingsSectionActivate() {
          const el = document.activeElement;
          if (!el) return;
          if (el.tagName === "BUTTON" || el.tagName === "SUMMARY") el.click();
          else if (el.tagName === "INPUT" && el.type === "checkbox") {
            el.checked = !el.checked;
            el.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (el.tagName === "SELECT") el.click();
        }

        // ---- Actions
        const A = {
          UP: "UP",
          DOWN: "DOWN",
          LEFT: "LEFT",
          RIGHT: "RIGHT",
          HOME: "HOME",
          END: "END",
          CONFIRM: "CONFIRM",
          BACK: "BACK",
          SETTINGS: "SETTINGS",
          DASHBOARD: "DASHBOARD",
          OPTIONS: "OPTIONS",
          CONFIG: "CONFIG",
          PLAY: "PLAY",
          PREVIEW: "PREVIEW",
          MENU: "MENU",
          SEARCH: "SEARCH",
        };

        // ---- Command helpers
        const MOUSE_FORWARD_HISTORY_LIMIT = 24;
        const mouseForwardHistory = [];

        function toggleSettings() {
          const settingsMenu = byId("settingsMenu");
          if (!settingsMenu) return;
          const open = settingsMenu.classList.contains("hidden") === false;
          if (open) {
            window.closeSettingsModal?.() || byId("closeSettingsBtn")?.click();
          } else {
            void window.openSettingsWithReadyOptions();
          }
        }
        function toggleDashboard() {
          if (window.__dashboardOpen) window.closeDashboard?.();
          else window.openDashboard?.();
        }
        function pushMouseForwardAction(action) {
          if (!action) return;
          mouseForwardHistory.push(action);
          if (mouseForwardHistory.length > MOUSE_FORWARD_HISTORY_LIMIT) {
            mouseForwardHistory.shift();
          }
        }
        function popMouseForwardAction() {
          return mouseForwardHistory.pop() || null;
        }
        function selectConfigByName(configName) {
          const configList = byId("configList");
          if (!configList || !configName) return false;
          const exists = Array.from(configList.options || []).some(
            (option) => option.value === configName,
          );
          if (!exists) return false;
          configList.value = configName;
          configList.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }
        function getMouseForwardActionForBack() {
          const overlay = getActiveOverlaySafe();
          if (overlay === "onboarding" || overlay === "confirm") return null;
          if (overlay === "settings") {
            const mode = (window.__settingsMode ?? __settingsMode) || "tabs";
            const activeTabId = document
              .querySelector(".settings-tab.active")
              ?.getAttribute("data-tab");
            return mode === "section"
              ? {
                  type: "settings-section",
                  tabId: activeTabId || "",
                }
              : {
                  type: "settings",
                  tabId: activeTabId || "",
                };
          }
          if (overlay === "dashboard") {
            return { type: "dashboard" };
          }
          if (overlay === "config") {
            const editingName =
              typeof editingConfigName === "string" ? editingConfigName : "";
            return {
              type: editingName ? "edit-config" : "create-config",
              configName: editingName,
            };
          }
          const configList = byId("configList");
          if (configList && configList.value) {
            return { type: "config-select", configName: configList.value };
          }
          return null;
        }
        function mouseBackOrClose() {
          pushMouseForwardAction(getMouseForwardActionForBack());
          route(A.BACK);
        }
        function mouseForward() {
          const action = popMouseForwardAction();
          if (!action) return;
          const overlay = getActiveOverlaySafe();
          if (overlay === "onboarding" || overlay === "confirm") return;

          if (action.type === "dashboard") {
            window.openDashboard?.();
            return;
          }
          if (
            action.type === "settings" ||
            action.type === "settings-section"
          ) {
            void window.openSettingsWithReadyOptions().then(() => {
              if (action.tabId) {
                const tab = document.querySelector(
                  `.settings-tab[data-tab="${CSS.escape(action.tabId)}"]`,
                );
                tab?.click();
              }
              if (action.type === "settings-section") {
                setTimeout(() => window.settingsEnterSectionMode?.(), 0);
              }
            });
            return;
          }
          if (action.type === "config-select") {
            selectConfigByName(action.configName);
            return;
          }
          if (action.type === "edit-config") {
            if (action.configName) {
              void openEditConfigModalByName(action.configName);
            }
            return;
          }
          if (action.type === "create-config") {
            openConfig();
          }
        }
        function backOrClose() {
          const overlay = getActiveOverlaySafe();
          if (overlay === "profile-restore" || overlay === "onboarding") {
            return;
          }
          if (overlay === "settings") {
            const mode = (window.__settingsMode ?? __settingsMode) || "tabs";
            if (mode === "section") {
              window.settingsEnterTabsMode?.();
              return;
            }
            window.closeSettingsModal?.();
            return;
          }
          if (overlay === "dashboard") {
            const viewMenu = byId("dashboardViewMode");
            const sortMenu = byId("dashboardSortMenu");
            const platformMenu = byId("dashboardPlatformMenu");
            for (const menu of [platformMenu, sortMenu, viewMenu]) {
              if (menu?.open) {
                menu.open = false;
                menu.querySelector("summary")?.focus({ preventScroll: true });
                return;
              }
            }
            const collectionBack = byId("dashboardCollectionBack");
            if (window.DashboardNavigation?.visible(collectionBack)) { collectionBack.click(); return; }
            const hasSelectedGame = Boolean(String(byId("configList")?.value || "").trim());
            if (!hasSelectedGame) return;
            window.closeDashboard?.();
            return;
          }
          if (overlay === "config") {
            byId("closeConfigModal")?.click();
            return;
          }
          const backBtn = byId("backButton");
          if (isVisible(backBtn)) {
            backBtn.click();
            return;
          }
          const configList = byId("configList");
          if (configList && configList.value) {
            configList.value = "";
            configList.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
        function openConfig() {
          byId("createNewConfigBtn")?.click();
        }
        function toggleOptions() {
          byId("toggleBtn")?.click();
        }
        function tryPlay() {
          if (window.__dashboardOpen) { window.DashboardNavigation?.play(); return; }
          const btn = byId("playBtn");
          if (
            isVisible(btn) &&
            !btn?.disabled &&
            !btn?.classList?.contains("is-disabled")
          ) {
            btn.click();
          }
        }
        function dashboardEnter() { window.DashboardNavigation?.confirm(openSelectList); }
        function dashArrow(key) { window.DashboardNavigation?.move({ ArrowUp: "UP", ArrowDown: "DOWN", ArrowLeft: "LEFT", ArrowRight: "RIGHT", Home: "HOME", End: "END" }[key]); }
        function settingsStep(delta) {
          const content = document.querySelector(".settings-content");
          if (content) moveFocus(content, delta);
        }
        function settingsTabCycle(dir) {
          const tabs = Array.from(document.querySelectorAll(".settings-tab"));
          const active = document.querySelector(".settings-tab.active");
          if (!tabs.length || !active) return;
          let i = tabs.indexOf(active);
          i = (i + dir + tabs.length) % tabs.length;
          tabs[i]?.click();
        }
        function adjustSelectOrRangeHoriz(dir) {
          const t = document.activeElement;
          if (!t) return;
          if (t.tagName === "SELECT") {
            t.selectedIndex = Math.min(
              t.options.length - 1,
              Math.max(0, t.selectedIndex + dir),
            );
            t.dispatchEvent(new Event("change"));
          } else if (t.type === "range") {
            const step = parseFloat(t.step || "1") || 1;
            const min = parseFloat(t.min || "0") || 0;
            const max = parseFloat(t.max || "100") || 100;
            const next = Math.max(
              min,
              Math.min(max, Number(t.value) + step * dir),
            );
            t.value = String(next);
            t.dispatchEvent(new Event("input"));
          }
        }

        function shouldIgnoreMouseNavigation(event) {
          const target = event?.target;
          if (!target) return false;
          if (event.defaultPrevented) return true;
          if (
            target.closest?.(
              "#bootOnboardingModal, #profileRestoreOnboardingModal, #appConfirmModal",
            )
          ) {
            return true;
          }
          if (
            target.closest?.(
              "input, textarea, select, [contenteditable='true']",
            )
          ) {
            return true;
          }
          return false;
        }

        let lastMouseNavigation = { button: -1, time: 0 };

        function handleMouseNavigation(event) {
          if (event.button !== 3 && event.button !== 4) return;
          if (shouldIgnoreMouseNavigation(event)) return;
          const now =
            typeof event.timeStamp === "number" ? event.timeStamp : Date.now();
          if (
            lastMouseNavigation.button === event.button &&
            now - lastMouseNavigation.time < 250
          ) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          lastMouseNavigation = { button: event.button, time: now };
          event.preventDefault();
          event.stopPropagation();
          if (window.GameArtworkControls?.isOpen()) { if (event.button === 3) window.GameArtworkControls.close(); return; }
          if (window.OnScreenKeyboard?.isOpen()) { if (event.button === 3) window.OnScreenKeyboard.close(); return; }
          if (window.AchievementMediaViewer?.isOpen()) { if (event.button === 3) window.AchievementMediaViewer.close(); return; }
          if (window.AchievementEnablerPanel?.isOpen()) {
            if (event.button === 3) window.AchievementEnablerPanel.close();
            return;
          }
          if (event.button === 3) {
            mouseBackOrClose();
          } else {
            mouseForward();
          }
        }

        document.addEventListener("mouseup", handleMouseNavigation, {
          capture: true,
        });
        document.addEventListener("auxclick", handleMouseNavigation, {
          capture: true,
        });

        // ---- Action router
        function route(action) {
          if (window.GameArtworkControls?.isOpen()) { window.GameArtworkControls.action(action); return; }
          if (window.OnScreenKeyboard?.isOpen()) { window.OnScreenKeyboard.action(action); return; }
          if (window.AchievementMediaViewer?.isOpen()) { window.AchievementMediaViewer.action(action); return; }
          if (window.AchievementEnablerPanel?.isOpen()) {
            if (action === A.BACK) window.AchievementEnablerPanel.close();
            return;
          }
          const overlay = getActiveOverlaySafe();
          if (action === A.CONFIRM && window.OnScreenKeyboard?.open(document.activeElement)) return;
          if (overlay === "dashboard" && window.DashboardExperience?.handleControllerAction(action)) return;
          //Main Window
          if (overlay === "main" && window.ConfigListSearch?.action(action)) return;

          function isSkippableOption(opt) {
            if (!opt) return true;
            const txt = (opt.text || "").trim();
            return opt.disabled || opt.value === "" || /^select$/i.test(txt);
          }

          function nextSelectableIndex(select, fromIndex, dir) {
            const { options } = select;
            let i = fromIndex;

            if (isSkippableOption(options[i])) {
              i = dir > 0 ? -1 : options.length;
            }

            for (let step = 0; step < options.length; step++) {
              i += dir;
              if (i < 0 || i >= options.length) break;
              if (!isSkippableOption(options[i])) return i;
            }
            return fromIndex;
          }

          const focused = document.activeElement;
          if (overlay === "dashboard" && window.__dashboardContextMenuOpen) {
            if (window.isDashboardCoverMenuOpen?.()) {
              if (action === A.BACK || action === A.MENU) {
                window.closeDashboardCoverMenu?.(true);
                return;
              }
              if (action === A.CONFIRM) {
                window.activateDashboardCoverMenuItem?.();
                return;
              }
              if (action === A.UP || action === A.LEFT) {
                window.moveDashboardCoverMenuFocus?.(-1);
                return;
              }
              if (action === A.DOWN || action === A.RIGHT) {
                window.moveDashboardCoverMenuFocus?.(1);
                return;
              }
            }
            if (window.isDashboardLanguageMenuOpen?.()) {
              if (action === A.BACK || action === A.MENU) {
                window.closeDashboardLanguageMenu?.(true);
                return;
              }
              if (action === A.CONFIRM) {
                const languageSelect = document.getElementById(
                  "dashboardMenuLanguage",
                );
                if (!languageSelect) return;
                if (languageSelect.dataset.controllerOpen === "1") {
                  languageSelect.dispatchEvent(
                    new Event("change", { bubbles: true }),
                  );
                } else {
                  languageSelect.size = Math.min(
                    8,
                    Math.max(2, languageSelect.options.length),
                  );
                  languageSelect.dataset.controllerOpen = "1";
                  languageSelect.focus({ preventScroll: true });
                }
                return;
              }
              if (action === A.UP || action === A.LEFT) {
                window.moveDashboardLanguageSelection?.(-1);
                return;
              }
              if (action === A.DOWN || action === A.RIGHT) {
                window.moveDashboardLanguageSelection?.(1);
                return;
              }
            }
            if (action === A.BACK || action === A.MENU) {
              window.closeDashboardContextMenu?.();
              return;
            }
            if (action === A.CONFIRM) {
              window.activateDashboardContextMenu?.();
              return;
            }
            if (action === A.UP || action === A.LEFT) {
              window.moveDashboardContextMenuFocus?.(-1);
              return;
            }
            if (action === A.DOWN || action === A.RIGHT) {
              window.moveDashboardContextMenuFocus?.(1);
              return;
            }
          }
          const achievementMenu = byId("achievementManualContextMenu");
          if (
            overlay === "main" &&
            achievementMenu &&
            !achievementMenu.classList.contains("hidden")
          ) {
            if (action === A.BACK || action === A.MENU) {
              window.closeAchievementContextMenuForController?.();
              return;
            }
            if (action === A.CONFIRM) {
              const items = Array.from(achievementMenu.querySelectorAll(".dash-menu-item:not(.hidden):not(:disabled)"));
              const focused = document.activeElement?.closest?.(".dash-menu-item");
              const item = items.includes(focused) ? focused : items[0];
              item?.click();
              return;
            }
            if ([A.UP, A.DOWN, A.LEFT, A.RIGHT].includes(action)) {
              const items = Array.from(achievementMenu.querySelectorAll(".dash-menu-item:not(.hidden):not(:disabled)"));
              const index = items.indexOf(document.activeElement);
              const direction = action === A.UP || action === A.LEFT ? -1 : 1;
              items[(index + direction + items.length) % items.length]?.focus({ preventScroll: true });
              return;
            }
          }
          if (overlay === "collection-create" || overlay === "collections") {
            const modal = byId(
              overlay === "collection-create"
                ? "dashboardCollectionCreateModal"
                : "dashboardCollectionsModal",
            );
            if (action === A.BACK) {
              byId(
                overlay === "collection-create"
                  ? "dashboardCollectionCreateClose"
                  : "dashboardCollectionsClose",
              )?.click();
              return;
            }
            if (action === A.CONFIRM) {
              const active = document.activeElement;
              if (
                active &&
                modal?.contains(active) &&
                typeof active.click === "function"
              ) {
                active.click();
              } else {
                window.focusablesIn(modal)[0]?.focus({ preventScroll: true });
              }
              return;
            }
            if ([A.LEFT, A.RIGHT, A.UP, A.DOWN].includes(action)) {
              moveFocus(modal, action === A.LEFT || action === A.UP ? -1 : 1);
              return;
            }
            return;
          }
          if (overlay === "profile-restore") {
            const restoreModal = document.getElementById(
              "profileRestoreOnboardingModal",
            );
            if (action === A.BACK || action === A.MENU) {
              // Mandatory onboarding step — never dismiss.
              return;
            }
            if (action === A.CONFIRM) {
              const active = document.activeElement;
              if (
                active &&
                restoreModal?.contains(active) &&
                typeof active.click === "function"
              ) {
                active.click();
              } else {
                document
                  .getElementById("profileRestoreOnboardingImportBtn")
                  ?.focus({ preventScroll: true });
              }
              return;
            }
            if ([A.LEFT, A.RIGHT, A.UP, A.DOWN].includes(action)) {
              moveFocus(
                restoreModal,
                action === A.LEFT || action === A.UP ? -1 : 1,
              );
              return;
            }
            if (action === A.HOME || action === A.END) {
              const buttons = restoreModal
                ? (window.focusablesIn?.(restoreModal) ?? [])
                : [];
              if (buttons.length) {
                buttons[action === A.HOME ? 0 : buttons.length - 1]?.focus({
                  preventScroll: true,
                });
              }
              return;
            }
            return;
          }
          if (overlay === "onboarding") {
            const onboardingModal = document.getElementById(
              "bootOnboardingModal",
            );
            if (action === A.BACK) {
              if (window.__foldersRescanModalActive === true) {
                document.getElementById("bootOnboardingSkipBtn")?.click();
                return;
              }
              const backBtn = document.getElementById("bootOnboardingBackBtn");
              if (
                backBtn &&
                !backBtn.closest?.(".hidden") &&
                !backBtn.disabled
              ) {
                backBtn.click();
                return;
              }
              return;
            }
            if (action === A.CONFIRM) {
              const active = document.activeElement;
              if (
                active &&
                onboardingModal?.contains(active) &&
                typeof active.click === "function"
              ) {
                active.click();
                return;
              }
              const startBtn = document.getElementById(
                "bootOnboardingStartBtn",
              );
              startBtn?.click();
              return;
            }
            if (
              action === A.LEFT ||
              action === A.RIGHT ||
              action === A.UP ||
              action === A.DOWN
            ) {
              moveFocus(
                onboardingModal,
                action === A.LEFT || action === A.UP ? -1 : 1,
              );
              return;
            }
            return;
          }
          if (overlay === "confirm") {
            if (action === A.BACK) {
              closeAppConfirm(false);
              return;
            }
            if (action === A.CONFIRM) {
              const ok = document.getElementById("appConfirmOkBtn");
              const cancel = document.getElementById("appConfirmCancelBtn");
              const active = document.activeElement;
              if (active === cancel) {
                closeAppConfirm(false);
                return;
              }
              if (active === ok) {
                closeAppConfirm(true);
                return;
              }
              const confirmM = byId("appConfirmModal");
              if (
                active &&
                confirmM &&
                confirmM.contains(active) &&
                typeof active.click === "function"
              ) {
                active.click();
                return;
              }
              closeAppConfirm(true);
              return;
            }
            if (
              action === A.LEFT ||
              action === A.RIGHT ||
              action === A.UP ||
              action === A.DOWN
            ) {
              moveFocus(
                byId("appConfirmModal"),
                action === A.UP || action === A.LEFT ? -1 : 1,
              );
              return;
            }
            return;
          }
          if (
            focused &&
            focused.tagName === "SELECT" &&
            overlay !== "dashboard" &&
            (action === A.LEFT || action === A.RIGHT)
          ) {
            const dir = action === A.LEFT ? -1 : +1;
            const nextIndex = nextSelectableIndex(
              focused,
              focused.selectedIndex,
              dir,
            );
            if (nextIndex !== focused.selectedIndex) {
              focused.selectedIndex = nextIndex;
              focused.dispatchEvent(new Event("change", { bubbles: true }));
            }
            return;
          }

          // --- Controller-friendly SELECT handling (works in Main + Settings) ---
          if (focused && focused.tagName === "SELECT") {
            if (isSelectOpen && isSelectOpen(focused)) {
              if (action === A.UP || action === A.DOWN) {
                const dir = action === A.DOWN ? +1 : -1;
                let i = focused.selectedIndex;
                i = Math.max(0, Math.min(focused.options.length - 1, i + dir));
                if (i !== focused.selectedIndex) {
                  focused.selectedIndex = i;
                  const opt = focused.options[i];
                  if (opt) opt.scrollIntoView({ block: "nearest" });
                }
                return;
              }
              if (action === A.CONFIRM) {
                closeSelectList(focused, /*confirm*/ true);
                return;
              }
              if (action === A.BACK) {
                closeSelectList(focused, /*confirm*/ false);
                return;
              }
              if (action === A.LEFT || action === A.RIGHT) {
                if (overlay === "dashboard") {
                  closeSelectList(focused, /*confirm*/ true);
                  dashArrow(action === A.LEFT ? "ArrowLeft" : "ArrowRight");
                }
                return;
              }
              if (overlay === "dashboard") {
                closeSelectList(focused, false);
              }
            } else {
              if (action === A.CONFIRM) {
                openSelectList(focused, { preferNative: false });
                return;
              }
            }
          }

          if (overlay === "main") {
            const rows = Array.from(
              document.querySelectorAll(
                "#achievementsTableBody tr[data-achievement-name]",
              ),
            ).filter(
              (row) =>
                row.style.display !== "none" && row.getClientRects().length,
            );
            const row = focused?.closest?.(
              "#achievementsTableBody tr[data-achievement-name]",
            );
            const focusRow = (index) => {
              const next = rows[index];
              next?.focus({ preventScroll: true });
              next?.scrollIntoView({ block: "nearest", inline: "nearest" });
            };
            const focusConfigList = () => {
              const select = byId("configList");
              select?.focus({ preventScroll: true });
              select?.scrollIntoView({ block: "nearest", inline: "nearest" });
            };
            if (row) {
              if (action === A.MENU) {
                window.openAchievementContextMenuFromFocus?.();
                return;
              }
              if (action === A.BACK) {
                if (focused !== row) row.focus({ preventScroll: true });
                else focusConfigList();
                return;
              }
              if (action === A.LEFT && focused !== row) {
                row.focus({ preventScroll: true });
                return;
              }
              if (action === A.RIGHT && focused === row) {
                row
                  .querySelector(".hidden-description-toggle")
                  ?.focus({ preventScroll: true });
                return;
              }
              if (action === A.UP || action === A.DOWN) {
                const index = rows.indexOf(row);
                if (index === 0 && action === A.UP) {
                  const focusables = mainNavFocusList();
                  const lastControl = focusables.at(-1);
                  lastControl?.focus({ preventScroll: true });
                  lastControl?.scrollIntoView?.({
                    block: "nearest",
                    inline: "nearest",
                  });
                } else if (index === rows.length - 1 && action === A.DOWN) {
                  const focusables = mainNavFocusList();
                  const firstControl = focusables[0];
                  firstControl?.focus({ preventScroll: true });
                  firstControl?.scrollIntoView?.({
                    block: "nearest",
                    inline: "nearest",
                  });
                } else {
                  focusRow(
                    Math.max(
                      0,
                      Math.min(
                        rows.length - 1,
                        index + (action === A.UP ? -1 : 1),
                      ),
                    ),
                  );
                }
                return;
              }
              if (action === A.CONFIRM) {
                focused.click();
                return;
              }
            }
            if (rows.length && action === A.DOWN) {
              const focusables = mainNavFocusList();
              if (
                (byId("configList")?.value || "") &&
                focused?.id !== "configList" &&
                focused === focusables.at(-1)
              ) {
                focusRow(0);
                return;
              }
            }
            if (rows.length && action === A.UP) {
              const focusables = mainNavFocusList();
              if (focusables[0] && focused === focusables[0]) {
                focusRow(rows.length - 1);
                return;
              }
            }
          }

          // --- Global
          if (action === A.BACK) return backOrClose();
          if (action === A.SETTINGS) return toggleSettings();
          if (action === A.DASHBOARD) return toggleDashboard();
          if (action === A.OPTIONS) return toggleOptions();
          if (action === A.CONFIG) return openConfig();
          if (action === A.PLAY) return tryPlay();
          if (action === A.SEARCH) {
            if (overlay === "dashboard") {
              window.focusDashboardSearch?.(true);
              return;
            }
            if (overlay === "main") {
              window.focusAchievementsSearch?.(true);
              return;
            }
            return;
          }
          if (action === A.MENU) {
            if (overlay === "dashboard") {
              return window.DashboardNavigation?.context();
            }
            return;
          }

          if (overlay === "settings") {
            const mode = (window.__settingsMode ?? __settingsMode) || "tabs";

            if (mode === "tabs") {
              if (action === A.DOWN) {
                settingsTabsFocusMove(+1);
                return;
              }
              if (action === A.UP) {
                settingsTabsFocusMove(-1);
                return;
              }
              if (action === A.CONFIRM) {
                settingsTabsSelect();
                return;
              }
              if (action === A.BACK) {
                window.closeSettingsModal?.();
                return;
              }
              return;
            }

            if (mode === "section") {
              if (action === A.DOWN) {
                settingsSectionFocusMove(+1);
                return;
              }
              if (action === A.UP) {
                settingsSectionFocusMove(-1);
                return;
              }
              if (action === A.LEFT) {
                settingsAdjust(-1);
                return;
              }
              if (action === A.RIGHT) {
                settingsAdjust(+1);
                return;
              }
              if (action === A.BACK) {
                settingsEnterTabsMode();
                return;
              }
              if (action === A.CONFIRM) {
                settingsSectionActivate();
                return;
              }
              return;
            }
          }

          if (overlay === "dashboard") {
            const markKb = () => markScrollSource("kb");
            if (action === A.UP) {
              markKb();
              return dashArrow("ArrowUp");
            }
            if (action === A.DOWN) {
              markKb();
              return dashArrow("ArrowDown");
            }
            if (action === A.LEFT) {
              markKb();
              return dashArrow("ArrowLeft");
            }
            if (action === A.RIGHT) {
              markKb();
              return dashArrow("ArrowRight");
            }
            if (action === A.HOME) {
              markKb();
              return dashArrow("Home");
            }
            if (action === A.END) {
              markKb();
              return dashArrow("End");
            }
            if (action === A.CONFIRM) return dashboardEnter();
            return;
          }

          if (overlay === "config") {
            const configModalEl = byId("configModal");
            if (action === A.CONFIRM) {
              const active = document.activeElement;
              if (
                active &&
                configModalEl?.contains(active) &&
                typeof active.click === "function"
              ) {
                active.click();
              } else {
                window.focusablesIn(configModalEl)?.[0]?.focus({
                  preventScroll: true,
                });
              }
              return;
            }
            if ([A.LEFT, A.RIGHT, A.UP, A.DOWN].includes(action)) {
              moveFocus(
                configModalEl,
                action === A.LEFT || action === A.UP ? -1 : 1,
              );
              return;
            }
            return;
          }

          // main / config
          if (action === A.CONFIRM) {
            const f = document.activeElement;
            if (f && typeof f.click === "function") f.click();
            return;
          }
          if (action === A.UP || action === A.DOWN) {
            moveFocus(
              byId("mainScroll"),
              action === A.UP ? -1 : +1,
              mainNavFocusList(),
            );
          }
          // LEFT/RIGHT
        }

        // ---- Keyboard
        function onKeyDown(e) {
          if (window.AchievementMediaViewer?.isOpen() || window.AchievementEnablerPanel?.isOpen()) return;
          const bootListTarget =
            getActiveOverlaySafe() === "onboarding" &&
            e.target?.closest?.("#bootOnboardingList");
          if (bootListTarget) {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              route(e.key === "ArrowDown" ? A.DOWN : A.UP);
              return;
            }
            if (e.key === "Backspace") {
              e.preventDefault();
              e.stopPropagation();
              route(A.BACK);
              return;
            }
          }
          if (isTypingTarget(e.target) && e.key === "Backspace") {
            return;
          }
          const special =
            ["F1", "F2", "F3", "Escape", "Backspace"].includes(e.key) ||
            (e.ctrlKey &&
              ["o", "O", "d", "D", "n", "N", "Enter"].includes(e.key)) ||
            (e.key === "Enter" && (e.ctrlKey || e.shiftKey)) ||
            e.key.toLowerCase() === "p";
          const recording = byId("overlay-shortcut-btn")?.classList?.contains(
            "listening",
          );
          const overlayNow = getActiveOverlaySafe();
          if (overlayNow === "dashboard") {
            window.DashboardNavigation?.noteInput("navigation");
            if (e.key === "Tab" && !window.__dashboardContextMenuOpen && !document.querySelector("#dashboardPanel select[data-sel-open='1']")) {
              if (window.DashboardNavigation?.tab(e.shiftKey)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
            }
          }
          const activeAchievementMenu = byId("achievementManualContextMenu");
          if (
            overlayNow === "main" &&
            e.key === "Escape" &&
            activeAchievementMenu &&
            !activeAchievementMenu.classList.contains("hidden")
          ) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return route(A.BACK);
          }
          const isSettingsTextEntry =
            overlayNow === "settings" &&
            (e.target?.isContentEditable ||
              e.target?.tagName === "TEXTAREA" ||
              (e.target?.tagName === "INPUT" &&
                ["text", "search", "password", "email", "url", "tel"].includes(
                  e.target.type,
                )));
          const allowSettingsNavKey =
            overlayNow === "settings" &&
            // Text fields keep Space and caret navigation; other controls
            // continue to use the Settings keyboard/controller navigation.
            !isSettingsTextEntry &&
            [
              "ArrowUp",
              "ArrowDown",
              "ArrowLeft",
              "ArrowRight",
              "Home",
              "End",
              "Enter",
              " ",
              "PageUp",
              "PageDown",
            ].includes(e.key);
          const allowArrowsOnClosedSelectInMain =
            overlayNow === "main" &&
            e.target?.tagName === "SELECT" &&
            !isSelectOpen(e.target) &&
            (e.key === "ArrowUp" || e.key === "ArrowDown");
          const allowMainSearchArrows =
            overlayNow === "main" &&
            e.target?.id === "achievementsSearchInput" &&
            (e.key === "ArrowUp" || e.key === "ArrowDown");
          const allowDashboardOpenSelectKey =
            overlayNow === "dashboard" &&
            e.target?.tagName === "SELECT" &&
            isSelectOpen(e.target) &&
            ["ArrowUp", "ArrowDown", "Enter", "Escape", "Backspace"].includes(
              e.key,
            );
          const allowDashboardSelectKey =
            overlayNow === "dashboard" &&
            e.target?.tagName === "SELECT" &&
            [
              "ArrowUp",
              "ArrowDown",
              "ArrowLeft",
              "ArrowRight",
              "Home",
              "End",
              "Enter",
              " ",
            ].includes(e.key);
          const allowModalFormArrowKeys =
            ["config", "collection-create", "collections", "confirm"].includes(
              overlayNow,
            ) &&
            ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key);

          if (
            isTypingTarget(e.target) &&
            !special &&
            !allowSettingsNavKey &&
            !allowArrowsOnClosedSelectInMain &&
            !allowDashboardOpenSelectKey &&
            !allowDashboardSelectKey &&
            !allowModalFormArrowKeys &&
            !allowMainSearchArrows
          ) {
            return;
          }
          if (recording && !special) return;

          if (overlayNow === "dashboard" && window.__dashboardContextMenuOpen) {
            if (["ArrowUp", "ArrowLeft"].includes(e.key)) {
              e.preventDefault();
              return route(A.UP);
            }
            if (["ArrowDown", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              return route(A.DOWN);
            }
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              return route(A.CONFIRM);
            }
            if (e.key === "Escape" || e.key === "Backspace") {
              e.preventDefault();
              return route(A.BACK);
            }
          }

          // --- Select dropdown open/close (Main) ---
          try {
            const overlayCtx = getActiveOverlaySafe && getActiveOverlaySafe();
            //const mode = (window.__settingsMode ?? __settingsMode) || null;
            const t = e.target;
            const inMain = overlayCtx === "main";
            const inSettings = overlayCtx === "settings";
            const inDashboard = overlayCtx === "dashboard";
            //const inSettingsSection = overlayCtx === "settings" && mode === "section";
            if (
              (inMain || inSettings || inDashboard) &&
              isSelectEl &&
              isSelectEl(t)
            ) {
              if (isSelectOpen && isSelectOpen(t)) {
                handleOpenSelectKey(e, t);
                return;
              }
              if (
                (e.key === "Enter" || (inDashboard && e.key === " ")) &&
                (!inDashboard || t.closest("#dashboardHeader"))
              ) {
                e.preventDefault();
                e.stopPropagation();
                openSelectList(t);
                return;
              }
            }
          } catch {}

          // Global first
          if (overlayNow === "dashboard" && !isTypingTarget(e.target) && !e.ctrlKey && !e.altKey && !e.metaKey &&
              (e.key.toLowerCase() === "v" || (e.key === " " && e.target.matches(".dash-card") && window.DashboardExperience?.readPreferences().dashboardPreviewEnabled))) {
            e.preventDefault();
            if (!e.repeat) route(A.PREVIEW);
            return;
          }
          if (e.key === "Escape") {
            if (byId("mainSaveCheckpointsDialog")?.open) return;
            e.preventDefault();
            return route(A.BACK);
          }
          if (e.key === "Backspace") {
            if (isTypingTarget(e.target)) return;
            e.preventDefault();
            return route(A.BACK);
          }
          if (e.key === "F1" || (e.ctrlKey && ["o", "O"].includes(e.key))) {
            e.preventDefault();
            return route(A.SETTINGS);
          }
          if (e.key === "F2" || (e.ctrlKey && ["d", "D"].includes(e.key))) {
            e.preventDefault();
            return route(A.DASHBOARD);
          }
          if (e.key === "F3") {
            e.preventDefault();
            return route(A.OPTIONS);
          }
          if (
            (overlayNow === "dashboard" || overlayNow === "main") &&
            (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
          ) {
            e.preventDefault();
            return route(A.MENU);
          }
          if (
            !isTypingTarget(e.target) &&
            (e.key.toLowerCase() === "p" ||
              (e.key === "Enter" && (e.ctrlKey || e.shiftKey)))
          ) {
            e.preventDefault();
            return route(A.PLAY);
          }
          if (e.ctrlKey && (e.key === "f" || e.key === "F")) {
            e.preventDefault();
            return route(A.SEARCH);
          }
          if (e.key === "PageUp" || e.key === "PageDown") {
            e.preventDefault();
            scrollByPage(e.key === "PageDown" ? "down" : "up");
            return;
          }

          if (
            overlayNow === "dashboard" &&
            e.altKey &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.shiftKey
          ) {
            if (e.key === "1") {
              e.preventDefault();
              window.__dashboardCycleSort?.("name");
              return;
            }
            if (e.key === "2") {
              e.preventDefault();
              window.__dashboardCycleSort?.("progress");
              return;
            }
            if (e.key === "3") {
              e.preventDefault();
              window.__dashboardCycleSort?.("updated");
              return;
            }
          }
          // Navigation
          const navKeys = {
            ArrowUp: A.UP,
            ArrowDown: A.DOWN,
            ArrowLeft: A.LEFT,
            ArrowRight: A.RIGHT,
            Home: A.HOME,
            End: A.END,
            Enter: A.CONFIRM,
            " ": A.CONFIRM,
          };
          if (e.key in navKeys) {
            e.preventDefault();
            route(navKeys[e.key]);
          }
          const overlay = getActiveOverlaySafe();
          if (
            overlay === "settings" &&
            [
              "ArrowUp",
              "ArrowDown",
              "ArrowLeft",
              "ArrowRight",
              "Home",
              "End",
            ].includes(e.key)
          ) {
            e.preventDefault();
            return;
          }
        }

        // ---- Gamepad
        let last = { ts: 0, buttons: {} };
        function resetMainControllerActions() {
          window.AchievementsDashboard3D?.resetController();
          last = { ts: -Infinity, buttons: {} };
          rsSelection = { element: null, direction: 0, nextAt: 0 };
          rsRemainder = { target: null, axis: "", value: 0 };
          overlayControllerPendingMainActions.clear();
        }
        function noteMainManualInput(event) {
          if (event.isTrusted === false) return;
          controllerSession.noteManualInput();
          resetMainControllerActions();
        }
        function suspendMainController() {
          controllerSession.suspend();
          resetMainControllerActions();
        }
        function edge(name, pressed) {
          const prev = !!last.buttons[name];
          last.buttons[name] = !!pressed;
          return !!pressed && !prev;
        }
        function canRepeat() {
          return performance.now() - last.ts > REPEAT_MS;
        }
        function tickRepeat() {
          last.ts = performance.now();
        }

        function isOverlayControllerMainControlModeReservedButton(
          buttonName,
          runtimeState,
        ) {
          if (runtimeState?.supportEnabled !== true) return false;
          if (runtimeState?.controlModeActive !== true) return false;
          return (
            buttonName === "Y" ||
            buttonName === "LEFT_SHOULDER" ||
            buttonName === "RIGHT_SHOULDER" ||
            overlayControllerBindingIncludesButton(
              runtimeState.controlModeBinding,
              buttonName,
            )
          );
        }

        function handleOverlayReservedMainButtonAction({
          buttonName,
          edgePressed,
          currentButtons,
          runtimeState,
          execute,
        }) {
          if (!edgePressed || typeof execute !== "function") return false;
          if (runtimeState?.supportEnabled !== true) {
            execute();
            return true;
          }

          if (
            isOverlayControllerMainControlModeReservedButton(
              buttonName,
              runtimeState,
            )
          ) {
            cancelOverlayControllerPendingMainAction(buttonName);
            return true;
          }

          const bindings = [
            runtimeState.toggleBinding,
            runtimeState.controlModeBinding,
          ];
          for (const binding of bindings) {
            if (!overlayControllerBindingIncludesButton(binding, buttonName)) {
              continue;
            }
            if (binding.length === 1) {
              cancelOverlayControllerPendingMainAction(buttonName);
              return true;
            }
            if (overlayControllerBindingPressed(binding, currentButtons)) {
              cancelOverlayControllerPendingActionsForBinding(binding);
              return true;
            }
            queueOverlayControllerPendingMainAction(buttonName, execute);
            return true;
          }

          execute();
          return true;
        }

        function hasConnectedGamepad() {
          if (typeof navigator.getGamepads !== "function") return false;
          try {
            const pads = navigator.getGamepads();
            if (!pads) return false;
            for (let i = 0; i < pads.length; i += 1) {
              if (pads[i] && pads[i].connected !== false) return true;
            }
          } catch {}
          return false;
        }

        function stopGpLoop() {
          if (gamepadFrame) {
            cancelAnimationFrame(gamepadFrame);
            gamepadFrame = 0;
          }
        }

        function syncGpLoopState() {
          if (navigationDestroyed) {
            stopGpLoop();
            return;
          }
          const windowActive =
            typeof document.hasFocus === "function"
              ? document.hasFocus()
              : document.visibilityState !== "hidden";
          const isVisible = document.visibilityState !== "hidden";
          if (!windowActive || !isVisible || !hasConnectedGamepad()) {
            suspendMainController();
            stopGpLoop();
            return;
          }
          if (!gamepadFrame) {
            gamepadFrame = requestAnimationFrame(gpLoop);
          }
        }

        function gpLoop() {
          gamepadFrame = 0;
          if (navigationDestroyed) return;
          const windowActive =
            typeof document.hasFocus === "function"
              ? document.hasFocus()
              : document.visibilityState !== "hidden";
          const isVisible = document.visibilityState !== "hidden";
          if (!windowActive || !isVisible || !hasConnectedGamepad()) {
            suspendMainController();
            return;
          }
          if (window.OnScreenKeyboard?.isOpen() || window.AchievementMediaViewer?.isOpen() || window.AchievementEnablerPanel?.isOpen()) {
            suspendMainController();
            gamepadFrame = requestAnimationFrame(gpLoop);
            return;
          }
          const pads = navigator.getGamepads
            ? Array.from(navigator.getGamepads())
            : [];
          const recording = ["overlay-shortcut-btn", "overlay-interact-shortcut-btn",
            "overlay-controller-shortcut-btn", "overlay-controller-control-mode-shortcut-btn"]
            .some((id) => byId(id)?.classList?.contains("listening"));

          if (recording) {
            suspendMainController();
            gamepadFrame = requestAnimationFrame(gpLoop);
            return;
          }

          const now = performance.now();
          const input = controllerSession.sample(pads, now);
          const pad = input.pad;
          if (input.ready && pad && (pad.buttons?.some(button => button.pressed) || pad.axes?.some(axis => Math.abs(axis) > 0.4))) {
            window.DashboardExperience?.noteGamepad(pad);
          }
          if (!input.ready) {
            resetMainControllerActions();
            gamepadFrame = requestAnimationFrame(gpLoop);
            return;
          }

          flushOverlayControllerPendingMainActions(performance.now());

          if (pad && !recording) {
            const Abtn = !!pad.buttons?.[0]?.pressed; // A / Cross
            const Bbtn = !!pad.buttons?.[1]?.pressed; // B / Circle
            const Xbtn = !!pad.buttons?.[2]?.pressed; // X / Square
            const Ybtn = !!pad.buttons?.[3]?.pressed; // Y / Triangle
            const LB = !!pad.buttons?.[4]?.pressed; // L1 / LB
            const RB = !!pad.buttons?.[5]?.pressed; // R1 / RB
            const SEL = !!pad.buttons?.[8]?.pressed; // Select / Back
            const START = !!pad.buttons?.[9]?.pressed; // Start / Options
            const U = !!pad.buttons?.[12]?.pressed; // D-pad
            const D = !!pad.buttons?.[13]?.pressed;
            const L = !!pad.buttons?.[14]?.pressed;
            const R = !!pad.buttons?.[15]?.pressed;
            const TPbtn = !!pad.buttons?.[17]?.pressed; //Touchopad button
            const XBbtn = !!pad.buttons?.[16]?.pressed; //Guide/Xbox button
            const LSbtn = !!pad.buttons?.[10]?.pressed; // L3
            const RSbtn = !!pad.buttons?.[11]?.pressed; // R3
            const lx = pad.axes?.[0] || 0;
            const ly = pad.axes?.[1] || 0;
            const rx = pad.axes?.[2] || 0; // Right Stick X
            const ry = pad.axes?.[3] || 0; // Right Stick Y
            const prefs = getCachedPreferences() || {};
            const runtimeState =
              getOverlayControllerRuntimeStateSnapshot(prefs);
            const overlay = getActiveOverlaySafe?.() || "main";
            const currentButtons = {
              A: Abtn,
              B: Bbtn,
              X: Xbtn,
              Y: Ybtn,
              LEFT_SHOULDER: LB,
              RIGHT_SHOULDER: RB,
              BACK: SEL,
              START,
              GUIDE: XBbtn,
              LEFT_THUMB: LSbtn,
              RIGHT_THUMB: RSbtn,
              DPAD_UP: U,
              DPAD_DOWN: D,
              DPAD_LEFT: L,
              DPAD_RIGHT: R,
              TOUCHPAD: TPbtn,
            };
            const buttonEdges = {
              A: edge("A", Abtn),
              B: edge("B", Bbtn),
              X: edge("X", Xbtn),
              Y: edge("Y", Ybtn),
              LEFT_SHOULDER: edge("LEFT_SHOULDER", LB),
              RIGHT_SHOULDER: edge("RIGHT_SHOULDER", RB),
              BACK: edge("BACK", SEL),
              START: edge("START", START),
              GUIDE: edge("GUIDE", XBbtn),
              TOUCHPAD: edge("TOUCHPAD", TPbtn),
              LEFT_THUMB: edge("LEFT_THUMB", LSbtn),
              RIGHT_THUMB: edge("RIGHT_THUMB", RSbtn),
            };
            const suppressMainControlModeNavigation =
              runtimeState.supportEnabled === true &&
              runtimeState.controlModeActive === true;

            if (
              runtimeState.supportEnabled === true &&
              overlayControllerBindingPressed(
                runtimeState.toggleBinding,
                currentButtons,
              )
            ) {
              cancelOverlayControllerPendingActionsForBinding(
                runtimeState.toggleBinding,
              );
            }
            if (
              runtimeState.supportEnabled === true &&
              overlayControllerBindingPressed(
                runtimeState.controlModeBinding,
                currentButtons,
              )
            ) {
              cancelOverlayControllerPendingActionsForBinding(
                runtimeState.controlModeBinding,
              );
            }

            flushOverlayControllerPendingMainActions(performance.now());

            const manipulating3D = window.AchievementsDashboard3D?.setControllerInput({
              triggerPressed: pad.buttons?.[7]?.pressed === true,
              triggerValue: pad.buttons?.[7]?.value || 0,
              x: lx, y: ly, up: U, down: D, left: L, right: R,
            }, overlay === "dashboard" && !suppressMainControlModeNavigation &&
              !(runtimeState.supportEnabled === true &&
                (overlayControllerBindingPressed(runtimeState.toggleBinding, currentButtons) ||
                 overlayControllerBindingPressed(runtimeState.controlModeBinding, currentButtons)))) === true;

            if (!suppressMainControlModeNavigation) {
              handleMainRightStick(rx, ry, input.elapsedSeconds, now);
            } else {
              rsSelection = { element: null, direction: 0, nextAt: 0 };
              rsRemainder = { target: null, axis: "", value: 0 };
            }
            // Global shortcuts
            handleOverlayReservedMainButtonAction({
              buttonName: "BACK",
              edgePressed: buttonEdges.BACK,
              currentButtons,
              runtimeState,
              execute: () => route(A.SETTINGS),
            });
            if (buttonEdges.TOUCHPAD) route(A.DASHBOARD);
            handleOverlayReservedMainButtonAction({
              buttonName: "GUIDE",
              edgePressed: buttonEdges.GUIDE,
              currentButtons,
              runtimeState,
              execute: () => route(A.DASHBOARD),
            });
            handleOverlayReservedMainButtonAction({
              buttonName: "B",
              edgePressed: buttonEdges.B,
              currentButtons,
              runtimeState,
              execute: () => route(A.BACK),
            });
            handleOverlayReservedMainButtonAction({
              buttonName: "X",
              edgePressed: buttonEdges.X,
              currentButtons,
              runtimeState,
              execute: () => {
                if (overlay === "main") {
                  route(A.OPTIONS);
                } else if (overlay === "dashboard") {
                  route(A.SEARCH);
                }
              },
            });
            handleOverlayReservedMainButtonAction({
              buttonName: "Y",
              edgePressed: buttonEdges.Y,
              currentButtons,
              runtimeState,
              execute: () => {
                if (overlay === "dashboard" || overlay === "main") {
                  route(A.MENU);
                }
              },
            });
            handleOverlayReservedMainButtonAction({
              buttonName: "START",
              edgePressed: buttonEdges.START,
              currentButtons,
              runtimeState,
              execute: () => route(A.PLAY),
            });
            if (overlay === "dashboard") {
              handleOverlayReservedMainButtonAction({
                buttonName: "RIGHT_THUMB", edgePressed: buttonEdges.RIGHT_THUMB, currentButtons, runtimeState,
                execute: () => route(A.PREVIEW),
              });
              handleOverlayReservedMainButtonAction({
                buttonName: "LEFT_SHOULDER",
                edgePressed: buttonEdges.LEFT_SHOULDER,
                currentButtons,
                runtimeState,
                execute: () => window.__dashboardCycleSort?.("updated"),
              });
              handleOverlayReservedMainButtonAction({
                buttonName: "RIGHT_SHOULDER",
                edgePressed: buttonEdges.RIGHT_SHOULDER,
                currentButtons,
                runtimeState,
                execute: () => window.__dashboardCycleSort?.("progress"),
              });
              handleOverlayReservedMainButtonAction({
                buttonName: "LEFT_THUMB",
                edgePressed: buttonEdges.LEFT_THUMB,
                currentButtons,
                runtimeState,
                execute: () => window.__dashboardCycleSort?.("name"),
              });
            } else {
              handleOverlayReservedMainButtonAction({
                buttonName: "LEFT_SHOULDER",
                edgePressed: buttonEdges.LEFT_SHOULDER,
                currentButtons,
                runtimeState,
                execute: () => settingsTabCycle(-1),
              });
              handleOverlayReservedMainButtonAction({
                buttonName: "RIGHT_SHOULDER",
                edgePressed: buttonEdges.RIGHT_SHOULDER,
                currentButtons,
                runtimeState,
                execute: () => settingsTabCycle(+1),
              });
            }

            // D-pad + stick repeat
            const newDashboardDirection = [
              edge("NAV_UP", U || ly < -DEADZONE),
              edge("NAV_DOWN", D || ly > DEADZONE),
              edge("NAV_LEFT", L || lx < -DEADZONE),
              edge("NAV_RIGHT", R || lx > DEADZONE),
            ].some(Boolean);
            if (!manipulating3D && !suppressMainControlModeNavigation && ((overlay === "dashboard" && newDashboardDirection) || canRepeat())) {
              if (U || ly < -DEADZONE) {
                route(A.UP);
                tickRepeat();
              } else if (D || ly > DEADZONE) {
                route(A.DOWN);
                tickRepeat();
              } else if (L || lx < -DEADZONE) {
                route(A.LEFT);
                tickRepeat();
              } else if (R || lx > DEADZONE) {
                route(A.RIGHT);
                tickRepeat();
              }
            }
            handleOverlayReservedMainButtonAction({
              buttonName: "A",
              edgePressed: buttonEdges.A,
              currentButtons,
              runtimeState,
              execute: () => route(A.CONFIRM),
            });
          }

          gamepadFrame = requestAnimationFrame(gpLoop);
        }

        // ---- Init / Destroy
        function init() {
          if (window.__globalKeyHandler) {
            document.removeEventListener(
              "keydown",
              window.__globalKeyHandler,
              true,
            );
          }
          document.addEventListener("keydown", onKeyDown, {
            capture: false,
            passive: false,
          });
          window.__globalKeyHandler = onKeyDown;
          window.__getMainNavigationGamepad = getMainNavigationGamepad;
          for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) {
            document.addEventListener(type, noteMainManualInput, { capture: true, passive: true });
          }
          window.addEventListener("blur", syncGpLoopState);
          window.addEventListener("focus", syncGpLoopState);
          document.addEventListener("visibilitychange", syncGpLoopState);
          window.addEventListener("gamepadconnected", syncGpLoopState);
          window.addEventListener("gamepaddisconnected", syncGpLoopState);
          syncGpLoopState();
        }

        function destroy() {
          navigationDestroyed = true;
          stopGpLoop();
          suspendMainController();
          for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) {
            document.removeEventListener(type, noteMainManualInput, true);
          }
          window.removeEventListener("blur", syncGpLoopState);
          window.removeEventListener("focus", syncGpLoopState);
          document.removeEventListener("visibilitychange", syncGpLoopState);
          window.removeEventListener("gamepadconnected", syncGpLoopState);
          window.removeEventListener("gamepaddisconnected", syncGpLoopState);
          if (window.__getMainNavigationGamepad === getMainNavigationGamepad) {
            window.__getMainNavigationGamepad = null;
          }
          document.removeEventListener("keydown", onKeyDown, {
            capture: false,
          });
          window.__unifiedNavActive = false;
          window.__unifiedGpActive = false;
        }
        window.UnifiedNav = { destroy };
        init();
      })();
