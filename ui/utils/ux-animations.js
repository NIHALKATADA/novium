"use strict";

(() => {
  if (window.__dsUxAnimationsInstalled) return;
  window.__dsUxAnimationsInstalled = true;

  const ac = new AbortController();
  const { signal } = ac;
  const observers = [];
  let sidebarResizeObserver = null;
  const timers = new Set();
  const rafIds = new Set();
  const resyncOpenHandlers = [];
  let lastPointerDownTs = 0;
  let lastKeyboardNavTs = 0;
  const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const prefersReducedMotion = () => reducedMotionQuery?.matches === true;

  document.addEventListener(
    "pointerdown",
    () => {
      lastPointerDownTs = Date.now();
    },
    { capture: true, passive: true, signal },
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (
        e.key === "Tab" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "Enter" ||
        e.key === " "
      ) {
        lastKeyboardNavTs = Date.now();
      }
    },
    { capture: true, passive: true, signal },
  );

  const isRecentPointerInteraction = () =>
    lastPointerDownTs > lastKeyboardNavTs && Date.now() - lastPointerDownTs < 600;

  const isCompactModeEnabled = () => {
    const cb = document.getElementById("settings-compactModeCheckbox");
    return cb ? cb.checked : true;
  };

  const t = (key, fallback) => window.i18nUi?.getString?.(key, fallback) || fallback;

  const addTimer = (fn, ms) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  };

  const addRaf = (fn) => {
    const id = requestAnimationFrame((ts) => {
      rafIds.delete(id);
      fn(ts);
    });
    rafIds.add(id);
    return id;
  };

  window.addEventListener(
    "pagehide",
    () => {
      ac.abort();
      for (const id of timers) clearTimeout(id);
      timers.clear();
      for (const id of rafIds) cancelAnimationFrame(id);
      rafIds.clear();
      for (const obs of observers) obs.disconnect();
      observers.length = 0;
      sidebarResizeObserver?.disconnect();
      sidebarResizeObserver = null;
    },
    { once: true },
  );

  const clearAnimClass = (el, cls, fallbackMs = 450) => {
    if (!el) return;
    const done = () => el.classList.remove(cls);
    el.addEventListener("animationend", done, { once: true, signal });
    addTimer(done, fallbackMs);
  };

  function makeGroupHeading(label, className = "settings-group-heading", i18nKey = "") {
    const el = document.createElement("div");
    el.className = className;
    if (i18nKey) el.dataset.i18n = i18nKey;
    el.textContent = i18nKey ? t(i18nKey, label) : label;
    return el;
  }

  function decorateSidebar() {
    const tabsRail = document.getElementById("settingsTabs");
    if (!tabsRail || tabsRail.dataset.dsEnhanced === "1") return;
    tabsRail.dataset.dsEnhanced = "1";

    // Move tablist semantics strictly onto a wrapper containing only role="tab" controls
    if (tabsRail.getAttribute("role") === "tablist") {
      tabsRail.removeAttribute("role");
    }

    const searchWrap = tabsRail.querySelector(".settings-search-wrap");
    if (searchWrap && !searchWrap.querySelector(".ds-search-kbd")) {
      const kbd = document.createElement("kbd");
      kbd.className = "ds-search-kbd";
      kbd.textContent = "/";
      kbd.title = t("settings.search.shortcutTitle", "Press / or Ctrl+K to search");
      searchWrap.appendChild(kbd);
    }

    const tabGeneral = document.getElementById("tab-general");
    const navTabIds = [
      "tab-general",
      "tab-notification",
      "tab-folders",
      "tab-advanced",
      "tab-customisation",
      "tab-backupRestore",
      "tab-platformGuide",
      "tab-stats",
      "tab-logs",
    ];
    const tabIcons = {
      "tab-general": `<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>`,
      "tab-notification": `<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>`,
      "tab-folders": `<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>`,
      "tab-advanced": `<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="15" x2="23" y2="15"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="15" x2="4" y2="15"/>`,
      "tab-customisation": `<path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5Z"/>`,
      "tab-backupRestore": `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>`,
      "tab-platformGuide": `<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>`,
      "tab-stats": `<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>`,
      "tab-logs": `<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>`,
    };
    const injectCrispTabSvg = (el, id) => {
      const inner = tabIcons[id];
      if (!inner) return;
      if (!el.querySelector(":scope > .ds-tab-label")) {
        const textNodes = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE);
        const labelText = textNodes.map((n) => n.textContent).join(" ").trim() || el.textContent.trim();
        const span = document.createElement("span");
        span.className = "ds-tab-label";
        span.textContent = labelText;
        for (const n of textNodes) n.remove();
        el.append(span);
      }
      if (el.querySelector(":scope > svg.ds-tab-svg")) return;
      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("class", "ds-tab-svg");
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("shape-rendering", "geometricPrecision");
      svg.setAttribute("aria-hidden", "true");
      svg.innerHTML = inner;
      el.prepend(svg);
    };

    if (tabGeneral && !tabsRail.querySelector(".ds-sidebar-tablist")) {
      const tablist = document.createElement("div");
      tablist.className = "ds-sidebar-tablist";
      tablist.setAttribute("role", "tablist");
      tablist.setAttribute("aria-orientation", "vertical");
      tablist.setAttribute("aria-label", tabsRail.getAttribute("aria-label") || t("settings.tabsLabel", "Settings tabs"));
      tabGeneral.before(tablist);

      const prefLabel = makeGroupHeading("Preferences", "ds-sidebar-group-label", "settings.navGroup.preferences");
      prefLabel.setAttribute("role", "presentation");
      prefLabel.dataset.dsNavGroup = "preferences";
      tablist.append(prefLabel);

      for (const id of navTabIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (id === "tab-backupRestore") {
          const dataLabel = makeGroupHeading("Data & Insights", "ds-sidebar-group-label", "settings.navGroup.dataInsights");
          dataLabel.setAttribute("role", "presentation");
          dataLabel.dataset.dsNavGroup = "system";
          tablist.append(dataLabel);
        }
        injectCrispTabSvg(el, id);
        tablist.append(el);
      }
    }

    const activePill = document.createElement("div");
    activePill.id = "dsSidebarActiveIndicator";
    activePill.setAttribute("aria-hidden", "true");
    tabsRail.prepend(activePill);

    let indicatorRaf = 0;
    const syncActiveIndicator = () => {
      if (indicatorRaf) {
        cancelAnimationFrame(indicatorRaf);
        rafIds.delete(indicatorRaf);
      }
      indicatorRaf = addRaf(() => {
        indicatorRaf = 0;
        const activeTab = tabsRail.querySelector(".settings-tab.active");
        const searching = document
          .querySelector(".settings-tabs-content")
          ?.classList.contains("settings-search-active");
        if (!activeTab || searching || !activeTab.offsetHeight) {
          activePill.style.opacity = "0";
          return;
        }
        let top = 0;
        let node = activeTab;
        let measured = false;
        while (node && node !== tabsRail) {
          top += node.offsetTop;
          node = node.offsetParent;
          if (node === tabsRail) {
            measured = true;
            break;
          }
        }
        if (!measured) {
          const railRect = tabsRail.getBoundingClientRect();
          const tabRect = activeTab.getBoundingClientRect();
          top = Math.round(tabRect.top - railRect.top + tabsRail.scrollTop);
        }
        const height = activeTab.offsetHeight || Math.round(activeTab.getBoundingClientRect().height);
        activePill.style.opacity = "1";
        activePill.style.height = `${height}px`;
        activePill.style.transform = `translate3d(0, ${Math.round(top)}px, 0)`;
      });
    };

    const obs = new MutationObserver(syncActiveIndicator);
    obs.observe(tabsRail, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    const tabsContent = document.querySelector(".settings-tabs-content");
    if (tabsContent) {
      obs.observe(tabsContent, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    observers.push(obs);

    if (typeof ResizeObserver === "function") {
      sidebarResizeObserver = new ResizeObserver(syncActiveIndicator);
      sidebarResizeObserver.observe(tabsRail);
    }

    tabsRail.addEventListener("click", () => addTimer(syncActiveIndicator, 0), { signal });
    window.__dsSyncSettingsIndicator = syncActiveIndicator;
    syncActiveIndicator();
  }

  function enhanceSettingsHeader() {
    const paneHeader = document.querySelector(".settings-pane-header");
    const closeBtn = document.getElementById("closeSettingsBtn");
    const paneTitle = document.getElementById("settingsPaneTitle");
    if (!paneHeader || !closeBtn || !paneTitle) return;

    if (!document.getElementById("dsSearchMatchBadge")) {
      const badge = document.createElement("span");
      badge.id = "dsSearchMatchBadge";
      badge.className = "ds-header-pill";
      badge.hidden = true;
      paneTitle.after(badge);
    }

    let toggleAllBtn = document.getElementById("dsToggleAllDisclosuresBtn");
    if (!toggleAllBtn) {
      toggleAllBtn = document.createElement("button");
      toggleAllBtn.type = "button";
      toggleAllBtn.id = "dsToggleAllDisclosuresBtn";
      toggleAllBtn.className = "ds-pane-action-btn";
      toggleAllBtn.textContent = t("settings.actions.expandAll", "Expand all");
      closeBtn.before(toggleAllBtn);
    }

    const getActiveDisclosures = () => {
      const tabsContent = document.querySelector(".settings-tabs-content");
      if (!tabsContent || tabsContent.classList.contains("settings-search-active")) return [];
      const activePanel = tabsContent.querySelector(":scope > .tab-content.active");
      if (!activePanel) return [];
      return [...activePanel.querySelectorAll("details.settings-disclosure")].filter(
        (d) =>
          !d.hidden &&
          !d.classList.contains("settings-search-hidden") &&
          !d.classList.contains("ds-seg-hidden") &&
          !d.classList.contains("ds-flat-panel"),
      );
    };

    const syncHeaderState = () => {
      const tabsContent = document.querySelector(".settings-tabs-content");
      const searching = tabsContent?.classList.contains("settings-search-active");
      const badge = document.getElementById("dsSearchMatchBadge");
      if (badge) {
        if (searching) {
          const matches = tabsContent.querySelectorAll(
            ".settings-section[data-search-source]:not(.settings-search-hidden)",
          ).length;
          badge.hidden = false;
          badge.textContent = `${matches} ${matches === 1 ? t("settings.search.matchSingular", "match") : t("settings.search.matchPlural", "matches")}`;
        } else {
          badge.hidden = true;
        }
      }

      const list = getActiveDisclosures();
      if (list.length < 2 || searching) {
        toggleAllBtn.hidden = true;
        return;
      }
      toggleAllBtn.hidden = false;
      const anyClosed = list.some((d) => !d.open);
      toggleAllBtn.dataset.mode = anyClosed ? "expand" : "collapse";
      toggleAllBtn.textContent = anyClosed
        ? t("settings.actions.expandAll", "Expand all")
        : t("settings.actions.collapseAll", "Collapse all");
    };

    toggleAllBtn.addEventListener(
      "click",
      () => {
        const list = getActiveDisclosures();
        if (!list.length) return;
        const shouldOpen = list.some((d) => !d.open);
        for (const item of list) item.open = shouldOpen;
        syncHeaderState();
      },
      { signal },
    );

    const tabsContent = document.querySelector(".settings-tabs-content");
    if (tabsContent) {
      const obs = new MutationObserver((records) => {
        let needsSync = false;
        for (const record of records) {
          if (record.type === "childList") {
            for (const node of record.addedNodes) {
              if (node.nodeType === 1 && node.parentElement === tabsContent && node.classList.contains("tab-content")) {
                obs.observe(node, { attributes: true, attributeFilter: ["class"] });
                needsSync = true;
              }
            }
            if (record.removedNodes.length) needsSync = true;
          } else if (record.type === "attributes") {
            needsSync = true;
          }
        }
        if (needsSync) syncHeaderState();
      });
      obs.observe(tabsContent, {
        attributes: true,
        attributeFilter: ["class"],
        childList: true,
      });
      for (const panel of tabsContent.querySelectorAll(":scope > .tab-content")) {
        obs.observe(panel, { attributes: true, attributeFilter: ["class"] });
      }
      observers.push(obs);
      tabsContent.addEventListener("toggle", syncHeaderState, { capture: true, signal });
    }
    window.addEventListener("ds-settings-search-updated", syncHeaderState, { signal });
    window.addEventListener("ds-settings-layout-changed", syncHeaderState, { signal });
    window.__dsSyncSettingsHeader = syncHeaderState;
    syncHeaderState();

    // Global Settings Search shortcut (/ or Ctrl+K) only when Settings itself is frontmost
    document.addEventListener(
      "keydown",
      (event) => {
        const menu = document.getElementById("settingsMenu");
        if (!menu || menu.classList.contains("hidden")) return;
        if (
          document.querySelector(
            "#appConfirmModal:not(.hidden), #bootOnboardingModal:not(.hidden), #profileRestoreOnboardingModal:not(.hidden), #achievementEnablerModal:not(.hidden), #achievementMediaModal:not(.hidden), #onScreenKeyboardModal:not([hidden]), #gameArtworkModal[open], .listening",
          )
        ) {
          return;
        }
        const searchInput = document.getElementById("settingsSearchInput");
        if (!searchInput) return;
        const activeEl = document.activeElement;
        const activeTag = activeEl?.tagName;
        const isTyping =
          activeTag === "INPUT" ||
          activeTag === "TEXTAREA" ||
          activeTag === "SELECT" ||
          activeEl?.isContentEditable;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          searchInput.focus();
          searchInput.select();
        } else if (event.key === "/" && !isTyping && !event.ctrlKey && !event.altKey) {
          event.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
      },
      { signal },
    );
  }

  function buildSegmentedBar(host, segments, defaultId, onSelect, ariaLabel = "") {
    const bar = document.createElement("div");
    bar.className = "ds-segmented-bar";
    bar.setAttribute("role", "tablist");
    if (ariaLabel) bar.setAttribute("aria-label", ariaLabel);

    const pill = document.createElement("div");
    pill.className = "ds-seg-indicator";
    pill.setAttribute("aria-hidden", "true");
    pill.setAttribute("role", "presentation");
    bar.append(pill);

    let activeId = defaultId;
    const buttons = new Map();

    const syncPill = () => {
      const btn = buttons.get(activeId);
      if (!btn) return;
      const { offsetWidth, offsetLeft } = btn;
      if (!offsetWidth) return;
      pill.style.width = `${offsetWidth}px`;
      pill.style.transform = `translate3d(${offsetLeft}px, 0, 0)`;
    };

    const activate = (id, animate = true) => {
      activeId = id;
      for (const [segId, btn] of buttons) {
        const isOn = segId === id;
        btn.classList.toggle("is-active", isOn);
        btn.setAttribute("aria-selected", String(isOn));
        btn.tabIndex = isOn ? 0 : -1;
      }
      addRaf(syncPill);
      onSelect(id, animate);
      window.dispatchEvent(new Event("ds-settings-layout-changed"));
    };

    const orderedIds = segments.map((s) => s.id);
    for (const seg of segments) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ds-seg-btn";
      btn.setAttribute("role", "tab");
      btn.dataset.seg = seg.id;
      btn.dataset.label = seg.label;
      btn.textContent = seg.label;
      btn.addEventListener(
        "click",
        () => {
          activate(seg.id, true);
        },
        { signal },
      );
      btn.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          const idx = orderedIds.indexOf(seg.id);
          let nextIdx = idx;
          if (event.key === "ArrowLeft") nextIdx = (idx - 1 + orderedIds.length) % orderedIds.length;
          else if (event.key === "ArrowRight") nextIdx = (idx + 1) % orderedIds.length;
          else if (event.key === "Home") nextIdx = 0;
          else if (event.key === "End") nextIdx = orderedIds.length - 1;
          const nextId = orderedIds[nextIdx];
          activate(nextId, true);
          buttons.get(nextId)?.focus({ preventScroll: true });
        },
        { signal },
      );
      buttons.set(seg.id, btn);
      bar.append(btn);
    }

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(syncPill);
      ro.observe(bar);
      observers.push(ro);
    }

    host.prepend(bar);
    activate(defaultId, false);
    return { bar, activate, syncPill, getActive: () => activeId };
  }

  function markFlatPanel(el) {
    if (!el) return;
    const wasFlat = el.classList.contains("ds-flat-panel");
    el.classList.add("ds-flat-panel");
    el.open = true;
    if (!wasFlat) window.dispatchEvent(new Event("ds-settings-layout-changed"));
    const summary = el.querySelector(":scope > summary");
    if (summary && el.dataset.dsFlatBound !== "1") {
      el.dataset.dsFlatBound = "1";
      summary.tabIndex = -1;
      el.addEventListener(
        "toggle",
        () => {
          if (el.classList.contains("ds-flat-panel") && !el.open && !el.classList.contains("settings-search-hidden")) {
            el.open = true;
          }
        },
        { signal },
      );
    }
  }

  function groupSwitchesIntoTwoColumns(container) {
    if (!container || container.dataset.dsSwitchGrouped === "1") return;
    container.dataset.dsSwitchGrouped = "1";
    const children = [...container.children];
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const grid = document.createElement("div");
        grid.className = "ds-switch-grid";
        run[0].before(grid);
        grid.append(...run);
      }
      run = [];
    };
    for (const child of children) {
      if (child.tagName === "SUMMARY") continue;
      if (child.classList.contains("checkbox-control")) {
        run.push(child);
      } else {
        flush();
      }
    }
    flush();
  }

  function declutterGeneralTab() {
    const tab = document.getElementById("generalTab");
    const stack = tab?.querySelector(":scope > .settings-tab-stack") || tab;
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

    const appLang = document.getElementById("settings-appLanguageControls");
    const achLang = document.getElementById("settings-globalAchievementsLanguageControls");
    const flatIds = [
      "settings-appLanguageControls",
      "settings-globalAchievementsLanguageControls",
      "settings-overlayShortcutControls",
      "settings-startupControls",
    ];
    for (const id of flatIds) {
      markFlatPanel(document.getElementById(id));
    }

    if (appLang && achLang && !stack.querySelector(".ds-settings-two-up")) {
      const heading = makeGroupHeading("Language & Region", "settings-group-heading", "settings.group.languageRegion");
      const pair = document.createElement("div");
      pair.className = "ds-settings-two-up ds-flat-pair";
      appLang.before(heading, pair);
      pair.append(appLang, achLang);
    }

    const shortcuts = document.getElementById("settings-overlayShortcutControls");
    if (shortcuts) {
      shortcuts.classList.add("ds-two-col-controls");
      if (!stack.querySelector("[data-ds-group='general-controls']")) {
        const h = makeGroupHeading("Shortcuts & Behavior", "settings-group-heading", "settings.group.shortcutsBehavior");
        h.dataset.dsGroup = "general-controls";
        shortcuts.before(h);
      }
    }

    const startup = document.getElementById("settings-startupControls");
    if (startup) {
      groupSwitchesIntoTwoColumns(startup);
    }

    const shots = document.getElementById("settings-screenshotsControls");
    if (shots && !stack.querySelector("[data-ds-group='general-captures']")) {
      const h = makeGroupHeading("Captures & Replay", "settings-group-heading", "settings.group.capturesReplay");
      h.dataset.dsGroup = "general-captures";
      shots.before(h);
    }

    const applyDefaultOpenGeneral = () => {
      if (!isCompactModeEnabled()) return;
      for (const id of flatIds) {
        const d = document.getElementById(id);
        if (d) d.open = true;
      }
    };
    applyDefaultOpenGeneral();
    resyncOpenHandlers.push(applyDefaultOpenGeneral);
  }

  function declutterNotificationTab() {
    const stack = document.querySelector("#notificationTab > .settings-tab-stack");
    const notifTab = document.getElementById("notificationTab");
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

    // Unify notifications: move Notification Style Studio directly into the Notification tab
    const studioSection = document.getElementById("notificationCustomisationSection");
    if (studioSection) {
      stack.append(studioSection);
    }

    // Hide duplicate Classic vs SAN Preset pickers depending on whether SAN presets are active
    if (notifTab) {
      for (const sel of notifTab.querySelectorAll("select[id*='SanPreset'], select[id*='sanPreset']")) {
        sel.closest(".settings-control")?.classList.add("ds-notif-san-row");
      }
      for (const sel of notifTab.querySelectorAll("select[id*='Preset']:not([id*='SanPreset']):not([id*='sanPreset']), select[id*='presetDropdown']")) {
        sel.closest(".settings-control")?.classList.add("ds-notif-classic-row");
      }
      const sanCheckbox = document.getElementById("settings-useSanPresetCheckbox");
      const syncPresetEngineMode = () => {
        notifTab.classList.toggle("ds-san-mode", sanCheckbox?.checked === true);
      };
      syncPresetEngineMode();
      sanCheckbox?.addEventListener("change", syncPresetEngineMode, { signal });
      resyncOpenHandlers.push(syncPresetEngineMode);
    }

    const emulatorMeta = [
      ["settings-xeniaNotificationControls", "Xenia"],
      ["settings-x360recompNotificationControls", "X360 Recomp"],
      ["settings-ps3recompNotificationControls", "PS3 Recomp"],
      ["settings-ps4recompNotificationControls", "PS4 Recomp"],
      ["settings-rpcs3NotificationControls", "RPCS3"],
      ["settings-shadps4NotificationControls", "ShadPS4"],
      ["settings-kytyps5NotificationControls", "KytyPS5"],
    ];
    const emuCards = emulatorMeta.map(([id]) => document.getElementById(id)).filter(Boolean);

    // Strip static group headings inside notificationTab; the segmented bar replaces vertical clutter
    stack.querySelectorAll(":scope > .settings-group-heading").forEach((el) => el.remove());

    const segmentDefs = [
      {
        id: "behavior",
        label: t("settings.notifSeg.behavior", "Behavior & Sound"),
        ids: ["settings-notificationTogglesControls", "settings-notificationClickActionControls"],
      },
      {
        id: "studio",
        label: t("settings.notifSeg.studio", "Style Studio"),
        ids: [
          "settings-mainNotificationControls",
          "settings-rareNotificationControls",
          ...(studioSection ? ["notificationCustomisationSection"] : []),
        ],
      },
      {
        id: "milestones",
        label: t("settings.notifSeg.milestones", "Milestones"),
        ids: [
          "settings-platinumNotificationControls",
          "settings-progressNotificationControls",
          "settings-playtimeNotificationControls",
        ],
      },
      {
        id: "emulators",
        label: t("settings.notifSeg.emulators", "Emulators"),
        ids: emulatorMeta.map(([id]) => id),
      },
    ];

    const mainCard = document.getElementById("settings-mainNotificationControls");
    const rareCard = document.getElementById("settings-rareNotificationControls");
    let studioProfileBar = null;
    let activeStudioProfile = studioSection ? "designer" : "main";
    let syncingStudioProfile = false;
    let previewStateObserverBound = false;

    const getPreviewStateSelect = () =>
      document.getElementById("notificationCustomisationPreviewState");

    const syncStudioProfile = (syncPreview = false) => {
      if (studioProfileBar) {
        for (const pill of studioProfileBar.querySelectorAll(".ds-studio-profile-pill")) {
          const active = pill.dataset.profile === activeStudioProfile;
          pill.classList.toggle("is-active", active);
          pill.setAttribute("aria-pressed", String(active));
        }
      }
      if (studioSection) {
        const showDesigner = activeStudioProfile === "designer";
        studioSection.classList.toggle("ds-seg-hidden", !showDesigner);
        if (showDesigner) {
          studioSection.open = true;
          addTimer(() => {
            studioSection.dispatchEvent(new Event("toggle"));
            bindPreviewStateSync();
          }, 25);
        }
      }
      if (mainCard) {
        const showMain = activeStudioProfile === "main";
        mainCard.classList.toggle("ds-seg-hidden", !showMain);
        if (showMain) mainCard.open = true;
      }
      if (rareCard) {
        const showRare = activeStudioProfile === "rare";
        rareCard.classList.toggle("ds-seg-hidden", !showRare);
        if (showRare) rareCard.open = true;
      }
      if (syncPreview && !syncingStudioProfile && activeStudioProfile !== "designer") {
        const previewSel = getPreviewStateSelect();
        if (previewSel) {
          const nextState = activeStudioProfile === "rare" ? "rare" : "normal";
          if (
            (activeStudioProfile === "rare" && previewSel.value !== "rare") ||
            (activeStudioProfile === "main" && previewSel.value === "rare")
          ) {
            syncingStudioProfile = true;
            previewSel.value = nextState;
            previewSel.dispatchEvent(new Event("change", { bubbles: true }));
            syncingStudioProfile = false;
          }
        }
      }
    };

    const bindPreviewStateSync = () => {
      if (previewStateObserverBound) return;
      const previewSel = getPreviewStateSelect();
      if (!previewSel) return;
      previewStateObserverBound = true;
      previewSel.addEventListener(
        "change",
        () => {
          if (syncingStudioProfile || activeStudioProfile === "designer") return;
          if (previewSel.value === "rare" && activeStudioProfile !== "rare") {
            activeStudioProfile = "rare";
            if (seg.getActive() === "studio") syncStudioProfile(false);
          } else if (previewSel.value === "normal" && activeStudioProfile !== "main") {
            activeStudioProfile = "main";
            if (seg.getActive() === "studio") syncStudioProfile(false);
          }
        },
        { signal },
      );
    };

    if (mainCard || rareCard || studioSection) {
      studioProfileBar = document.createElement("div");
      studioProfileBar.className = "ds-studio-profile-bar ds-seg-hidden";
      const profileLabel = document.createElement("span");
      profileLabel.className = "ds-studio-profile-label";
      profileLabel.textContent = t("settings.studioProfile.label", "Studio View");
      const pillGroup = document.createElement("div");
      pillGroup.className = "ds-studio-profile-pills";
      const profileOptions = [
        ...(studioSection ? [["designer", t("settings.studioProfile.designer", "Preset Designer")]] : []),
        ["main", t("settings.studioProfile.main", "Standard Settings")],
        ["rare", t("settings.studioProfile.rare", "Rare Settings")],
      ];
      for (const [profileKey, label] of profileOptions) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "ds-studio-profile-pill";
        pill.dataset.profile = profileKey;
        pill.textContent = label;
        pill.addEventListener(
          "click",
          () => {
            activeStudioProfile = profileKey;
            syncStudioProfile(true);
            bindPreviewStateSync();
          },
          { signal },
        );
        pillGroup.append(pill);
      }
      studioProfileBar.append(profileLabel, pillGroup);
      (mainCard || rareCard || studioSection).before(studioProfileBar);
    }

    let emuChipRow = null;
    let activeEmuId = emulatorMeta[0][0];
    if (emuCards.length) {
      emuChipRow = document.createElement("div");
      emuChipRow.className = "ds-emulator-chips ds-seg-hidden";
      emuCards[0].before(emuChipRow);
      for (const [id, shortName] of emulatorMeta) {
        const card = document.getElementById(id);
        if (!card) continue;
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "ds-emu-chip";
        chip.textContent = shortName;
        chip.dataset.targetId = id;
        chip.addEventListener(
          "click",
          () => {
            activeEmuId = id;
            syncEmuSelection();
          },
          { signal },
        );
        emuChipRow.append(chip);
      }
    }

    // Flatten notification cards inside segmented panels (tabs already act as sections)
    for (const s of segmentDefs) {
      for (const id of s.ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        markFlatPanel(el);
        if (id === "settings-notificationTogglesControls") {
          groupSwitchesIntoTwoColumns(el);
        }
      }
    }

    const syncEmuSelection = () => {
      if (!emuChipRow) return;
      for (const chip of emuChipRow.querySelectorAll(".ds-emu-chip")) {
        const active = chip.dataset.targetId === activeEmuId;
        chip.classList.toggle("is-active", active);
        chip.setAttribute("aria-pressed", String(active));
      }
      for (const card of emuCards) {
        const match = card.id === activeEmuId;
        card.classList.toggle("ds-seg-hidden", !match);
        if (match) card.open = true;
      }
    };

    const applySegState = (segId, animate) => {
      if (emuChipRow) emuChipRow.classList.toggle("ds-seg-hidden", segId !== "emulators");
      if (studioProfileBar) studioProfileBar.classList.toggle("ds-seg-hidden", segId !== "studio");
      for (const s of segmentDefs) {
        const isCurrent = s.id === segId;
        if (s.id === "emulators") {
          if (isCurrent) syncEmuSelection();
          else emuCards.forEach((c) => c.classList.add("ds-seg-hidden"));
          continue;
        }
        if (s.id === "studio") {
          if (isCurrent) {
            syncStudioProfile(false);
            bindPreviewStateSync();
            const activeEl =
              activeStudioProfile === "designer"
                ? studioSection
                : activeStudioProfile === "rare"
                ? rareCard
                : mainCard;
            if (activeEl && animate && !prefersReducedMotion()) {
              activeEl.classList.remove("ds-seg-enter");
              clearAnimClass(activeEl, "ds-seg-enter", 450);
              addRaf(() => activeEl.classList.add("ds-seg-enter"));
            }
          } else {
            for (const id of s.ids) {
              const el = document.getElementById(id);
              if (el) el.classList.add("ds-seg-hidden");
            }
          }
          continue;
        }
        for (const id of s.ids) {
          const el = document.getElementById(id);
          if (!el) continue;
          el.classList.toggle("ds-seg-hidden", !isCurrent);
          if (isCurrent) {
            el.open = true;
            if (animate && !prefersReducedMotion()) {
              el.classList.remove("ds-seg-enter");
              clearAnimClass(el, "ds-seg-enter", 450);
              addRaf(() => el.classList.add("ds-seg-enter"));
            }
          }
        }
      }
    };

    const seg = buildSegmentedBar(
      stack,
      segmentDefs,
      "behavior",
      applySegState,
      t("settings.notifSeg.label", "Notification categories"),
    );
    resyncOpenHandlers.push(() => {
      if (!isCompactModeEnabled()) return;
      applySegState(seg.getActive(), false);
      addRaf(seg.syncPill);
    });

    document.getElementById("tab-notification")?.addEventListener(
      "click",
      () => {
        applySegState(seg.getActive(), false);
        addRaf(seg.syncPill);
        addTimer(() => seg.syncPill(), 30);
      },
      { signal },
    );
  }

  function declutterAdvancedTab() {
    const tab = document.getElementById("advancedTab");
    const container = tab?.querySelector(":scope > .settings-tab-stack > .settings-section") || tab;
    if (!container || container.dataset.dsDecluttered === "1") return;
    container.dataset.dsDecluttered = "1";

    const segmentDefs = [
      {
        id: "accounts",
        label: t("settings.advSeg.accounts", "Accounts & APIs"),
        ids: [
          "settings-steamApiControls",
          "settings-steamOfficialAccountControls",
          "settings-epicOfficialAccountControls",
          "settings-xboxPcControls",
          "settings-retroAchievementsControls",
        ],
      },
      {
        id: "tweaks",
        label: t("settings.advSeg.tweaks", "Engine & Tweaks"),
        ids: ["settings-advancedRenderingControls"],
      },
      {
        id: "library",
        label: t("settings.advSeg.library", "Blacklist & Schema"),
        ids: ["settings-blacklistControls", "settings-schemaLanguagesControls"],
      },
    ];

    // Flatten Tweaks & Library segments into clean open sections
    for (const id of [
      "settings-steamApiControls",
      "settings-advancedRenderingControls",
      "settings-blacklistControls",
      "settings-schemaLanguagesControls",
    ]) {
      const el = document.getElementById(id);
      if (!el) continue;
      markFlatPanel(el);
      if (id === "settings-advancedRenderingControls") {
        groupSwitchesIntoTwoColumns(el);
      }
    }

    const applyAdvSegState = (segId, animate) => {
      for (const s of segmentDefs) {
        const isCurrent = s.id === segId;
        for (const id of s.ids) {
          const el = document.getElementById(id);
          if (!el) continue;
          el.classList.toggle("ds-seg-hidden", !isCurrent);
          if (isCurrent) {
            const connected =
              (id === "settings-epicOfficialAccountControls" &&
                document.getElementById("settings-epicOfficialAccountStatus")?.dataset.dsConnected === "1") ||
              (id === "settings-xboxPcControls" &&
                document.getElementById("settings-xboxPcStatus")?.dataset.dsConnected === "1") ||
              (id === "settings-retroAchievementsControls" &&
                document.getElementById("settings-retroAchievementsStatus")?.dataset.dsConnected === "1");
            if (segId !== "accounts" || id === "settings-steamApiControls" || connected) {
              el.open = true;
            }
            if (animate && !prefersReducedMotion()) {
              el.classList.remove("ds-seg-enter");
              clearAnimClass(el, "ds-seg-enter", 450);
              addRaf(() => el.classList.add("ds-seg-enter"));
            }
          }
        }
      }
    };

    const seg = buildSegmentedBar(
      container,
      segmentDefs,
      "accounts",
      applyAdvSegState,
      t("settings.advSeg.label", "Advanced categories"),
    );
    resyncOpenHandlers.push(() => {
      if (!isCompactModeEnabled()) return;
      applyAdvSegState(seg.getActive(), false);
      addRaf(seg.syncPill);
    });

    document.getElementById("tab-advanced")?.addEventListener(
      "click",
      () => {
        applyAdvSegState(seg.getActive(), false);
        addRaf(seg.syncPill);
        addTimer(() => seg.syncPill(), 30);
      },
      { signal },
    );

    // Live connection badges using structured attributes (immune to i18n text & error strings)
    const attachBadge = (summaryId, evaluate) => {
      const summary = document.getElementById(summaryId);
      if (!summary) return null;
      const sync = () => {
        const res = evaluate();
        summary.dataset.dsBadge = res.label;
        summary.dataset.dsBadgeState = res.state;
      };
      sync();
      return sync;
    };

    const syncs = [
      attachBadge("settings-steamApiTitle", () => {
        const inputEl = document.getElementById("settings-steamApiKeyInput");
        const saved = inputEl?.dataset.dsSaved === "1";
        return saved
          ? { label: t("settings.badge.keySaved", "Key saved"), state: "ok" }
          : { label: t("settings.badge.noKey", "No key"), state: "muted" };
      }),
      attachBadge("settings-epicOfficialAccountTitle", () => {
        const connected =
          document.getElementById("settings-epicOfficialAccountStatus")?.dataset.dsConnected === "1";
        return connected
          ? { label: t("settings.badge.connected", "Connected"), state: "ok" }
          : { label: t("settings.badge.offline", "Offline"), state: "muted" };
      }),
      attachBadge("settings-xboxPcTitle", () => {
        const connected =
          document.getElementById("settings-xboxPcStatus")?.dataset.dsConnected === "1";
        return connected
          ? { label: t("settings.badge.connected", "Connected"), state: "ok" }
          : { label: t("settings.badge.offline", "Offline"), state: "muted" };
      }),
      attachBadge("settings-retroAchievementsTitle", () => {
        const connected =
          document.getElementById("settings-retroAchievementsStatus")?.dataset.dsConnected === "1";
        return connected
          ? { label: t("settings.badge.connected", "Connected"), state: "ok" }
          : { label: t("settings.badge.offline", "Offline"), state: "muted" };
      }),
    ].filter(Boolean);

    const attrNodes = [
      "settings-steamApiKeyInput",
      "settings-epicOfficialAccountStatus",
      "settings-xboxPcStatus",
      "settings-retroAchievementsStatus",
    ]
      .map((id) => document.getElementById(id))
      .filter(Boolean);

    if (attrNodes.length) {
      const obs = new MutationObserver(() => syncs.forEach((fn) => fn()));
      for (const n of attrNodes) {
        obs.observe(n, { attributes: true, attributeFilter: ["data-ds-connected", "data-ds-saved"] });
      }
      observers.push(obs);
    }
    const settingsMenu = document.getElementById("settingsMenu");
    if (settingsMenu) {
      const openObs = new MutationObserver(() => {
        if (!settingsMenu.classList.contains("hidden")) syncs.forEach((fn) => fn());
      });
      openObs.observe(settingsMenu, { attributes: true, attributeFilter: ["class"] });
      observers.push(openObs);
    }
  }

  function declutterCustomisationTab() {
    const stack = document.querySelector(
      "#customisationTab > .settings-customisation-layout, #customisationTab > .settings-tab-stack",
    );
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

    const segmentDefs = [
      {
        id: "appearance",
        label: t("settings.custSeg.appearance", "Theme & Library"),
        ids: [
          "settings-appearanceDisplayControls",
          "settings-renderingSection",
          "settings-dashboardDisplaySection",
          "dashboardAppearanceSection",
        ],
      },
      {
        id: "themeStudio",
        label: t("settings.custSeg.themeStudio", "Theme Studio"),
        ids: ["themeCustomisationSection"],
      },
    ];

    const applyCustSegState = (segId, animate) => {
      for (const s of segmentDefs) {
        const isCurrent = s.id === segId;
        for (const id of s.ids) {
          const el = document.getElementById(id);
          if (!el) continue;
          if (el.tagName === "DETAILS") markFlatPanel(el);
          el.classList.toggle("ds-seg-hidden", !isCurrent);
          if (isCurrent) {
            if (el.tagName === "DETAILS") el.open = true;
            if (animate && !prefersReducedMotion()) {
              el.classList.remove("ds-seg-enter");
              clearAnimClass(el, "ds-seg-enter", 450);
              addRaf(() => el.classList.add("ds-seg-enter"));
            }
          }
        }
      }
    };

    const seg = buildSegmentedBar(
      stack,
      segmentDefs,
      "appearance",
      applyCustSegState,
      t("settings.custSeg.label", "Customisation categories"),
    );
    resyncOpenHandlers.push(() => {
      if (!isCompactModeEnabled()) return;
      applyCustSegState(seg.getActive(), false);
      addRaf(seg.syncPill);
    });

    const root = document.getElementById("themeCustomisationEditor");
    let themeStudioRaf = 0;
    const enhanceThemeStudio = () => {
      themeStudioRaf = 0;
      if (!root) return;
      if (!root.querySelector(".ds-theme-studio-intro") && root.children.length > 0) {
        const intro = document.createElement("p");
        intro.className = "ds-setting-hint ds-theme-studio-intro";
        intro.textContent = "Pick a base theme, edit the main colors or corner roundness below to preview live, and save your own custom theme.";
        root.prepend(intro);
      }
      // Collapse dense internal CSS token groups ("Controls & states" / corner radii) under one optional disclosure so key colors stay clear
      for (const grp of root.querySelectorAll(".customisation-editor-group:not([data-dsCollapsible])")) {
        for (const h of grp.querySelectorAll("legend, h5, h4, .customisation-editor-group-title")) {
          if (h.closest(".customisation-editor-group") !== grp) continue;
          const txt = String(h.textContent || "").trim().toLowerCase();
          if (!(txt.includes("controls") || txt.includes("radius") || txt.includes("corner"))) continue;
          grp.dataset.dsCollapsible = "1";
          const children = [...grp.children].filter((c) => c !== h);
          const d = document.createElement("details");
          d.className = "ds-token-advanced";
          const s = document.createElement("summary");
          s.textContent = `${h.textContent.trim()} (Advanced)`;
          d.append(s, ...children);
          h.replaceWith(d);
          break;
        }
      }
    };
    if (root) {
      enhanceThemeStudio();
      const tObs = new MutationObserver(() => {
        if (themeStudioRaf) return;
        themeStudioRaf = addRaf(enhanceThemeStudio);
      });
      tObs.observe(root, { childList: true });
      observers.push(tObs);
    }

    document.getElementById("tab-customisation")?.addEventListener(
      "click",
      () => {
        applyCustSegState(seg.getActive(), false);
        addRaf(seg.syncPill);
        addTimer(() => seg.syncPill(), 30);
      },
      { signal },
    );
  }

  function addSettingExplanations() {
    const hints = [
      ["overlay-shortcut-btn", "settings.help.overlayShortcut", "Keyboard hotkey to show or hide the in-game achievement overlay while playing."],
      ["overlay-controller-shortcut-btn", "settings.help.overlayControllerShortcut", "Gamepad button combo to toggle the in-game achievement overlay."],
      ["overlay-controller-control-mode-shortcut-btn", "settings.help.overlayControlMode", "Switches controller input between playing the game and scrolling the open overlay."],
      ["overlay-interact-shortcut-btn", "settings.help.overlayInteract", "Toggles mouse drag/scroll interaction versus click-through transparency in the overlay."],
      ["settings-startWindowsCheckbox", "settings.help.startWindows", "Launches Novium automatically when signing into Windows."],
      ["settings-launchOnGameStartCheckbox", "settings.help.launchOnGameStart", "Runs a tiny background watcher (~1-2 MB RAM, no UI) that launches Novium in the tray as soon as a tracked game starts."],
      ["settings-startMaximizedCheckbox", "settings.help.startMaximized", "Opens the main window maximized to fill the screen."],
      ["settings-startInTrayCheckbox", "settings.help.startInTray", "Starts hidden in the Windows system tray without popping up a window."],
      ["settings-closeToTrayCheckbox", "settings.help.closeToTray", "Minimizes to the system tray on close so unlock notifications keep running."],
      ["settings-minimizeToTrayOnPlayCheckbox", "settings.help.minimizeToTrayOnPlay", "Hides the main window to tray automatically when launching a game."],
      ["settings-showDashboardOnStartCheckbox", "settings.help.showDashboardOnStart", "Opens the Game Library grid first instead of a single game detail view."],
      ["settings-disableUpdateCheckbox", "settings.help.disableUpdate", "Disables automatic startup checks for new app updates."],
      ["settings-disableScreenshotCheckbox", "settings.help.disableScreenshot", "Turns off automatic unlock screenshots for achievements."],
      ["settings-recordBackendSelect", "settings.help.recordBackend", "Choose built-in video capture or trim clips from NVIDIA/AMD GPU Instant Replay."],
      ["settings-disableRecordCheckbox", "settings.help.disableRecord", "Turns off automatic unlock video clip recording."],
      ["settings-notificationMonitorSelect", "settings.help.notificationMonitor", "Display used to show popups and capture achievement screenshots or clips."],
      ["settings-disableProgressCheckbox", "settings.help.disableProgress", "Hides mid-game toast reminders showing partial achievement progress (e.g. 12/50)."],
      ["settings-disablePlaytimeCheckbox", "settings.help.disablePlaytime", "Disables playtime reminder popups shown when starting or playing a game."],
      ["settings-autoSaveBackupCheckbox", "settings.saveBackup.autoOnExitHint", "Runs Ludusavi save backup and cloud sync right after a tracked game closes (no periodic background saves)."],
      ["settings-disablePlatinumCheckbox", "settings.help.disablePlatinum", "Disables the celebratory 100% completion popup when all achievements unlock."],
      ["settings-showNotificationRarityPercentageCheckbox", "settings.help.showRarityPct", "Shows global unlock rarity percentages inside achievement notifications."],
      ["settings-enableTrophyModeCheckbox", "settings.help.enableTrophyMode", "Groups unlocks into Bronze/Silver/Gold tiers using the Rare profile instead of Main."],
      ["settings-useSanPresetCheckbox", "settings.help.useSanPreset", "Switches popups from Classic presets to SAN themes (edit them under the Style Studio tab above)."],
      ["settings-notificationClickRedirectCheckbox", "settings.help.notificationClickRedirect", "Clicking an on-screen popup opens the unlocked game or achievement inside Novium."],
      ["settings-soundVolumeSlider", "settings.help.soundVolume", "Master playback level for unlock chimes (values above 100% boost quiet files)."],
      ["settings-presetDropdown", "settings.help.mainPreset", "Standard HTML/CSS popup layout used when SAN presets are turned off."],
      ["settings-sanPresetDropdown", "settings.help.mainSanPreset", "SAN theme used for standard unlocks when 'Use SAN notification presets' is active."],
      ["settings-rarePresetDropdown", "settings.help.rarePreset", "Popup layout used when an achievement's global rarity falls below the rare threshold."],
      ["settings-rareSanPresetDropdown", "settings.help.rareSanPreset", "SAN theme used for rare unlocks (and Trophy Mode tiers) when SAN presets are enabled."],
      ["settings-platinumPresetDropdown", "settings.help.platinumPreset", "Popup layout shown when reaching 100% achievement completion in a game."],
      ["settings-platinumSanPresetDropdown", "settings.help.platinumSanPreset", "SAN theme used for 100% completion celebrations when SAN presets are enabled."],
      ["settings-progressNotificationMethodDropdown", "settings.help.progressMethod", "Chooses between the dedicated compact progress pill or the active HTML/SAN preset."],
      ["settings-enableLumaPlayWatcherCheckbox", "settings.help.lumaplay", "Detects LumaPlay save folders alongside standard Steam, Epic, GOG, and emulator paths."],
      ["settings-compactModeCheckbox", "settings.help.compactMode", "Keeps secondary sections collapsed until opened; uncheck to expand every section."],
      ["settings-showCreateManualConfigCheckbox", "settings.help.createManualConfig", "Shows the manual config creation shortcut on the main dashboard toolbar."],
      ["settings-disableHardwareAccelerationCheckbox", "settings.help.disableHwAccel", "Switches to software rendering to fix GPU driver flicker or crashes (requires restart)."],
      ["settings-enableHdrScreenshotsCheckbox", "settings.help.hdrScreenshots", "Applies HDR-to-SDR tone mapping so captures on HDR monitors keep natural colors."],
      ["settings-enableHdrRecordsCheckbox", "settings.help.hdrRecords", "Converts HDR video capture streams to SDR for standard media players."],
      ["settings-disableProcessNameWatcherCheckbox", "settings.help.disableProcessWatcher", "Replaces native game-process hooks with lightweight polling if detection conflicts occur."],
      ["settings-forceGlobalOverlayShortcutsCheckbox", "settings.help.forceGlobalShortcuts", "Registers OS global hotkeys instead of keyboard hooks (fixes hotkey issues; disables hook drag)."],
      ["settings-overlayControllerSupportCheckbox", "settings.help.overlayController", "Enables gamepad navigation and toggle combos for the in-game overlay."],
      ["settings-overlayControllerBackendSelect", "settings.help.overlayControllerBackend", "Controller polling backend; Auto uses Windows GameInput and falls back to XInput."],
      ["settings-showBlacklistedCheckbox", "settings.help.showBlacklisted", "Temporarily displays hidden/blacklisted games in your Dashboard library."],
      ["settings-showHiddenDescription", "settings.help.showHiddenDesc", "Reveals hidden/secret achievement descriptions without needing to hover or unlock them."],
      ["settings-ignoreLeadingArticlesSortCheckbox", "settings.help.ignoreArticles", "Alphabetizes titles ignoring leading 'A', 'An', or 'The' (e.g. 'The Witcher' -> 'Witcher')."],
      ["settings-hideZeroCompletionGamesCheckbox", "settings.help.hideZeroPct", "Hides unstarted 0% games from the Dashboard grid and lists."],
    ];

    for (const [id, key, fallback] of hints) {
      const control = document.getElementById(id);
      if (!control) continue;
      const row = control.closest(".checkbox-control, .settings-control, .settings-slider");
      if (!row || row.dataset.dsHintAttached === "1") continue;
      row.dataset.dsHintAttached = "1";
      const p = document.createElement("p");
      p.className = "ds-setting-hint";
      p.id = `ds-hint-${id}`;
      p.dataset.i18n = key;
      p.textContent = t(key, fallback);
      row.append(p);
      const existingDesc = control.getAttribute("aria-describedby");
      control.setAttribute(
        "aria-describedby",
        existingDesc ? `${existingDesc} ${p.id}` : p.id,
      );
    }
  }

  function declutterPlatformGuideTab() {
    const stack = document.querySelector("#platformGuideTab > .settings-tab-stack");
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

    const intro = document.getElementById("platformGuideIntro");
    if (intro) {
      intro.textContent = "Plain-English guide to adding games, configuring saves & notifications, and checking logs.";
    }

    const categories = [
      {
        id: "basics",
        label: t("settings.guideSeg.basics", "Quick Start"),
        filter: (summaryId) =>
          !summaryId ||
          [
            "platformGuideGenerationSummary",
            "platformGuideRescanSummary",
            "platformGuideOnboardingSummary",
            "platformGuideStateFiltersSummary",
            "platformGuideLibrarySummary",
          ].includes(summaryId),
        includeIntro: true,
        includeShortcuts: false,
      },
      {
        id: "stores",
        label: t("settings.guideSeg.stores", "Storefronts"),
        filter: (summaryId) =>
          [
            "platformGuideEpicOfficialSummary",
            "platformGuideSteamOfficialSummary",
            "platformGuideXboxPcSummary",
            "platformGuideRetroAchievementsSummary",
            "platformGuideUbisoftOfficialSummary",
            "platformGuideEaOfficialSummary",
            "platformGuideGogOfficialSummary",
          ].includes(summaryId),
        includeIntro: false,
        includeShortcuts: false,
      },
      {
        id: "emus",
        label: t("settings.guideSeg.emus", "Emulators"),
        filter: (summaryId) =>
          [
            "platformGuideSteamSummary",
            "platformGuideUplaySummary",
            "platformGuideEpicEmuSummary",
            "platformGuideGogEmuSummary",
            "platformGuideXeniaSummary",
            "platformGuideRpcs3Summary",
            "platformGuideShadps4Summary",
            "platformGuidePs3RecompSummary",
            "platformGuidePs4RecompSummary",
            "platformGuideX360RecompSummary",
            "platformGuidePcPortsSummary",
            "platformGuideKytySummary",
            "platformGuideFf7Summary",
            "platformGuideMarkerPatchSummary",
            "platformGuideMadnessPatchSummary",
            "platformGuideXLiveLessNessSummary",
            "platformGuideLumaSummary",
            "platformGuideEnablerSummary",
            "platformGuideConfigRulesSummary",
          ].includes(summaryId),
        includeIntro: false,
        includeShortcuts: false,
      },
      {
        id: "help",
        label: t("settings.guideSeg.help", "Saves, Popups & Shortcuts"),
        filter: (summaryId) =>
          [
            "platformGuideActionsSummary",
            "platformGuidePlatinumSummary",
            "platformGuideNotificationsSummary",
            "platformGuideRecoverySummary",
            "platformGuideLogsSummary",
            "platformGuideTroubleshootingSummary",
          ].includes(summaryId),
        includeIntro: false,
        includeShortcuts: true,
      },
    ];

    const sections = [...stack.querySelectorAll(":scope > .settings-section")];
    for (const sec of sections) {
      const details = sec.querySelector(":scope > details.platform-guide-item");
      if (details) {
        details.open = true;
      }
    }

    const applyGuideSeg = (segId) => {
      const activeCat = categories.find((c) => c.id === segId) || categories[0];
      for (const sec of sections) {
        if (sec.id === "documentationShortcutsSection") {
          sec.classList.toggle("ds-seg-hidden", !activeCat.includeShortcuts);
          continue;
        }
        const details = sec.querySelector(":scope > details.platform-guide-item");
        if (!details) {
          sec.classList.toggle("ds-seg-hidden", !activeCat.includeIntro);
          continue;
        }
        const sid = details.querySelector(":scope > summary")?.id || "";
        const match = activeCat.filter(sid);
        sec.classList.toggle("ds-seg-hidden", !match);
        if (match) details.open = true;
      }
    };

    const seg = buildSegmentedBar(
      stack,
      categories.map((c) => ({ id: c.id, label: c.label })),
      "basics",
      applyGuideSeg,
      t("settings.guideSeg.label", "Documentation sections"),
    );
    document.getElementById("tab-platformGuide")?.addEventListener(
      "click",
      () => {
        applyGuideSeg(seg.getActive());
        addRaf(seg.syncPill);
        addTimer(() => seg.syncPill(), 30);
      },
      { signal },
    );
  }

  function installNotificationCrossNav() {
    // Notification Studio now lives directly inside Settings -> Notification.
  }

  function installTabAndSectionMotion() {
    const tabsContent = document.querySelector(".settings-tabs-content");
    if (!tabsContent) return;

    const triggerPanelCascade = (panel) => {
      if (!panel) return;
      if (!prefersReducedMotion()) {
        panel.classList.remove("ds-tab-animating");
        // Scope strictly to visible leaf sections for staggered cascade
        const items = [...panel.querySelectorAll("details.settings-disclosure:not(.settings-search-hidden):not(.ds-seg-hidden)")]
          .filter((d) => !d.parentElement?.closest("details.settings-disclosure"))
          .slice(0, 8);
        items.forEach((el, idx) => el.style.setProperty("--ds-stagger", String(idx)));
        clearAnimClass(panel, "ds-tab-animating", 500);
        addRaf(() => panel.classList.add("ds-tab-animating"));
        const titleEl = document.getElementById("settingsPaneTitle");
        if (titleEl) {
          titleEl.classList.remove("ds-title-enter");
          clearAnimClass(titleEl, "ds-title-enter", 400);
          addRaf(() => titleEl.classList.add("ds-title-enter"));
        }
      }
      window.__dsSyncSettingsIndicator?.();
    };

    const runOpenDefaults = () => {
      for (const fn of resyncOpenHandlers) fn();
      window.dispatchEvent(new Event("ds-settings-layout-changed"));
    };

    let lastActive = tabsContent.querySelector(":scope > .tab-content.active")?.id || "";
    const obs = new MutationObserver(() => {
      const cur = tabsContent.querySelector(":scope > .tab-content.active");
      if (cur && cur.id !== lastActive) {
        lastActive = cur.id;
        runOpenDefaults();
        triggerPanelCascade(cur);
      }
    });
    for (const panel of tabsContent.querySelectorAll(":scope > .tab-content")) {
      obs.observe(panel, { attributes: true, attributeFilter: ["class"] });
    }
    observers.push(obs);

    const settingsMenu = document.getElementById("settingsMenu");
    if (settingsMenu) {
      settingsMenu.addEventListener("settings-compact-mode-changed", runOpenDefaults, { signal });
      let wasHidden = settingsMenu.classList.contains("hidden");
      const modalObs = new MutationObserver(() => {
        const isHidden = settingsMenu.classList.contains("hidden");
        if (wasHidden && !isHidden) {
          runOpenDefaults();
          window.__dsSyncSettingsIndicator?.();
        }
        wasHidden = isHidden;
      });
      modalObs.observe(settingsMenu, { attributes: true, attributeFilter: ["class"] });
      observers.push(modalObs);
    }
    if (document.body) {
      const bootObs = new MutationObserver(() => {
        if (!document.body.classList.contains("booting")) {
          window.__dsSyncSettingsIndicator?.();
          bootObs.disconnect();
        }
      });
      bootObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
      observers.push(bootObs);
    }
  }

  function installDashboardAndMainMotion() {
    const grid = document.getElementById("dashboardGrid");
    const dashboard = document.getElementById("dashboardOverlay");
    let staggerTimer = 0;
    let gameEnterTimer = 0;

    const staggerGridCards = () => {
      if (!grid || prefersReducedMotion()) return;
      if (staggerTimer) {
        clearTimeout(staggerTimer);
        timers.delete(staggerTimer);
        staggerTimer = 0;
      }
      const cards = [
        ...document.querySelectorAll(
          "#dashboardBody .dash-card:not([hidden]):not(.hidden)",
        ),
      ].slice(0, 18);
      cards.forEach((card, i) => {
        card.style.setProperty("--ds-i", String(i));
        card.classList.remove("ds-card-enter");
        card.addEventListener(
          "animationend",
          () => card.classList.remove("ds-card-enter"),
          { once: true, signal },
        );
      });
      addRaf(() => {
        cards.forEach((card) => card.classList.add("ds-card-enter"));
        staggerTimer = addTimer(() => {
          staggerTimer = 0;
          cards.forEach((card) => card.classList.remove("ds-card-enter"));
        }, 700);
      });
    };

    if (dashboard) {
      let wasOpen = dashboard.classList.contains("open");
      const obs = new MutationObserver(() => {
        const isOpen = dashboard.classList.contains("open");
        if (!wasOpen && isOpen) staggerGridCards();
        wasOpen = isOpen;
      });
      obs.observe(dashboard, { attributes: true, attributeFilter: ["class"] });
      observers.push(obs);
    }

    document.getElementById("dashboardViewOptions")?.addEventListener(
      "click",
      () => addTimer(staggerGridCards, 40),
      { signal },
    );

    const mainScroll = document.getElementById("mainScroll");
    if (mainScroll) {
      const playGameEnter = () => {
        if (!mainScroll.classList.contains("ms-has-selection") || prefersReducedMotion()) return;
        if (gameEnterTimer) {
          clearTimeout(gameEnterTimer);
          timers.delete(gameEnterTimer);
          gameEnterTimer = 0;
        }
        mainScroll.classList.remove("ds-game-enter");
        const stats = [...mainScroll.querySelectorAll(".ms-stat")];
        stats.forEach((s, i) => s.style.setProperty("--ds-i", String(i)));
        const rows = [...mainScroll.querySelectorAll("#achievementsTableBody tr")].slice(0, 14);
        rows.forEach((row, i) => row.style.setProperty("--ds-i", String(i)));
        addRaf(() => {
          mainScroll.classList.add("ds-game-enter");
          gameEnterTimer = addTimer(() => {
            gameEnterTimer = 0;
            mainScroll.classList.remove("ds-game-enter");
          }, 600);
        });
      };

      let prevSelected = mainScroll.classList.contains("ms-has-selection");
      const obs = new MutationObserver(() => {
        const selected = mainScroll.classList.contains("ms-has-selection");
        if (selected && !prevSelected) playGameEnter();
        prevSelected = selected;
      });
      obs.observe(mainScroll, { attributes: true, attributeFilter: ["class"] });
      observers.push(obs);

      document.getElementById("configList")?.addEventListener(
        "change",
        () => addTimer(playGameEnter, 35),
        { signal },
      );

      if (dashboard) {
        let wasDashOpen = dashboard.classList.contains("open");
        const dashCloseObs = new MutationObserver(() => {
          const isOpen = dashboard.classList.contains("open");
          if (wasDashOpen && !isOpen) addTimer(playGameEnter, 35);
          wasDashOpen = isOpen;
        });
        dashCloseObs.observe(dashboard, { attributes: true, attributeFilter: ["class"] });
        observers.push(dashCloseObs);
      }
    }
  }

  function syncAllRangeTracks(rootEl = document) {
    if (!rootEl) return;
    for (const input of rootEl.querySelectorAll('input[type="range"]')) {
      const min = Number(input.min || 0);
      const max = Number(input.max === "" ? 100 : input.max);
      const val = Number(input.value || min);
      const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
      input.style.setProperty("--ds-range-pct", `${pct.toFixed(2)}%`);
    }
  }

  function installRangeSliderPolish() {
    const rangeRoot = document.getElementById("settingsMenu") || document.getElementById("settingsModal");
    const rangeScope = rangeRoot || document;
    const syncOne = (input) => {
      if (input?.tagName !== "INPUT" || input.type !== "range") return;
      const min = Number(input.min || 0);
      const max = Number(input.max === "" ? 100 : input.max);
      const val = Number(input.value || min);
      const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
      input.style.setProperty("--ds-range-pct", `${pct.toFixed(2)}%`);
    };
    const onRangeUpdate = (e) => syncOne(e.target);
    document.addEventListener("input", onRangeUpdate, { signal, passive: true });
    document.addEventListener("change", onRangeUpdate, { signal, passive: true });
    resyncOpenHandlers.push(() => syncAllRangeTracks(rangeScope));
    addTimer(() => syncAllRangeTracks(rangeScope), 120);
    if (typeof MutationObserver === "function" && rangeRoot) {
      let rangeSyncRaf = 0;
      const pendingRanges = new Set();
      const rObs = new MutationObserver((records) => {
        let added = false;
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches?.('input[type="range"]')) {
              pendingRanges.add(node);
              added = true;
            }
            for (const input of node.querySelectorAll?.('input[type="range"]') || []) {
              pendingRanges.add(input);
              added = true;
            }
          }
        }
        if (!added || rangeSyncRaf) return;
        rangeSyncRaf = addRaf(() => {
          rangeSyncRaf = 0;
          for (const input of pendingRanges) {
            if (input.isConnected) syncOne(input);
          }
          pendingRanges.clear();
        });
      });
      rObs.observe(rangeRoot, { childList: true, subtree: true });
      observers.push(rObs);
    }
  }

  function init() {
    decorateSidebar();
    enhanceSettingsHeader();
    declutterGeneralTab();
    declutterNotificationTab();
    declutterAdvancedTab();
    declutterCustomisationTab();
    declutterPlatformGuideTab();
    installNotificationCrossNav();
    addSettingExplanations();
    installRangeSliderPolish();
    installTabAndSectionMotion();
    installDashboardAndMainMotion();
    window.__dsSyncSettingsHeader?.();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true, signal });
  } else {
    init();
  }
})();
