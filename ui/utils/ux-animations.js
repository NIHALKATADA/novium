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

    const docsLink = document.getElementById("settingsDocsLink");
    const enablerBtn = document.getElementById("settingsAchievementEnabler");
    if (docsLink && enablerBtn && !tabsRail.querySelector(".ds-sidebar-quick-row")) {
      const quickRow = document.createElement("div");
      quickRow.className = "ds-sidebar-quick-row";
      quickRow.setAttribute("role", "presentation");
      docsLink.before(quickRow);
      quickRow.append(docsLink, enablerBtn);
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
    if (tabGeneral && !tabsRail.querySelector(".ds-sidebar-tablist")) {
      const tablist = document.createElement("div");
      tablist.className = "ds-sidebar-tablist";
      tablist.setAttribute("role", "tablist");
      tablist.setAttribute("aria-orientation", "vertical");
      tablist.setAttribute("aria-label", tabsRail.getAttribute("aria-label") || t("settings.tabsLabel", "Settings tabs"));
      tabGeneral.before(tablist);

      const changelogsBtn = document.getElementById("tab-changelogs");
      if (changelogsBtn && changelogsBtn.getAttribute("role") === "tab") {
        changelogsBtn.removeAttribute("role");
        changelogsBtn.removeAttribute("aria-selected");
      }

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
        const activeTab = tabsRail.querySelector(".settings-tab.active:not(.settings-changelogs-link-btn)");
        const searching = document
          .querySelector(".settings-tabs-content")
          ?.classList.contains("settings-search-active");
        if (!activeTab || searching || !activeTab.offsetHeight) {
          activePill.style.opacity = "0";
          return;
        }
        const railRect = tabsRail.getBoundingClientRect();
        const tabRect = activeTab.getBoundingClientRect();
        const top = Math.round(tabRect.top - railRect.top + tabsRail.scrollTop);
        const height = Math.round(tabRect.height);
        activePill.style.opacity = "1";
        activePill.style.height = `${height}px`;
        activePill.style.transform = `translate3d(0, ${top}px, 0)`;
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
      const obs = new MutationObserver(syncHeaderState);
      obs.observe(tabsContent, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "open", "hidden"],
      });
      observers.push(obs);
      tabsContent.addEventListener("toggle", syncHeaderState, { capture: true, signal });
    }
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
    bar.append(pill);

    let activeId = defaultId;
    const buttons = new Map();

    const syncPill = () => {
      const btn = buttons.get(activeId);
      if (!btn || !btn.offsetWidth) return;
      pill.style.width = `${btn.offsetWidth}px`;
      pill.style.transform = `translate3d(${btn.offsetLeft}px, 0, 0)`;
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
        (event) => {
          const prevFocused = document.activeElement;
          activate(seg.id, true);
          // Avoid stale focus outline on sibling segment button after pointer/programmatic click
          if (bar.contains(prevFocused) && prevFocused !== btn) {
            if (event.detail > 0 || isRecentPointerInteraction() || Date.now() - lastKeyboardNavTs > 250) {
              prevFocused.blur();
              btn.blur();
            } else {
              btn.focus({ preventScroll: true });
            }
          } else if (event.detail > 0 || isRecentPointerInteraction()) {
            btn.blur();
          }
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
    el.classList.add("ds-flat-panel");
    el.open = true;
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
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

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
        id: "core",
        label: t("settings.notifSeg.core", "Main & Rare"),
        ids: ["settings-mainNotificationControls", "settings-rareNotificationControls"],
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
      for (const s of segmentDefs) {
        const isCurrent = s.id === segId;
        if (s.id === "emulators") {
          if (isCurrent) syncEmuSelection();
          else emuCards.forEach((c) => c.classList.add("ds-seg-hidden"));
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
      {
        id: "notifStudio",
        label: t("settings.custSeg.notifStudio", "Notification Studio"),
        ids: ["notificationCustomisationSection"],
      },
    ];

    const applyCustSegState = (segId, animate) => {
      for (const s of segmentDefs) {
        const isCurrent = s.id === segId;
        for (const id of s.ids) {
          const el = document.getElementById(id);
          if (!el) continue;
          markFlatPanel(el);
          el.classList.toggle("ds-seg-hidden", !isCurrent);
          if (isCurrent) {
            el.open = true;
            if (animate && !prefersReducedMotion()) {
              el.classList.remove("ds-seg-enter");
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
        addRaf(() => panel.classList.add("ds-tab-animating"));
        const titleEl = document.getElementById("settingsPaneTitle");
        if (titleEl) {
          titleEl.classList.remove("ds-title-enter");
          addRaf(() => titleEl.classList.add("ds-title-enter"));
        }
      }
      window.__dsSyncSettingsIndicator?.();
      // If a pointer click / tab switch focused a segmented tab pill programmatically, blur it unless keyboard-driven
      addTimer(() => {
        if (
          document.activeElement?.classList?.contains("ds-seg-btn") &&
          (isRecentPointerInteraction() || Date.now() - lastKeyboardNavTs > 250)
        ) {
          document.activeElement.blur();
        }
      }, 0);
    };

    const runOpenDefaults = () => {
      for (const fn of resyncOpenHandlers) fn();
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
    obs.observe(tabsContent, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    observers.push(obs);

    const settingsMenu = document.getElementById("settingsMenu");
    if (settingsMenu) {
      settingsMenu.addEventListener("settings-compact-mode-changed", runOpenDefaults, { signal });
      let wasHidden = settingsMenu.classList.contains("hidden");
      const modalObs = new MutationObserver(() => {
        const isHidden = settingsMenu.classList.contains("hidden");
        if (wasHidden && !isHidden) {
          runOpenDefaults();
          // Stagger sidebar navigation links when Settings opens
          if (!prefersReducedMotion()) {
            const navTabs = [...document.querySelectorAll(".ds-sidebar-tablist > .settings-tab")];
            navTabs.forEach((el, idx) => {
              el.style.setProperty("--ds-nav-i", String(idx));
              el.classList.remove("ds-nav-enter");
            });
            addRaf(() => navTabs.forEach((el) => el.classList.add("ds-nav-enter")));
          }
          const active = tabsContent.querySelector(":scope > .tab-content.active");
          if (active) triggerPanelCascade(active);
          window.__dsSyncSettingsIndicator?.();
          addTimer(() => window.__dsSyncSettingsIndicator?.(), 80);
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

  function upgradeToastNotifications() {
    if (typeof window.showNotification !== "function" || window.showNotification.__dsUpgraded) return;
    const orig = window.showNotification;
    const wrapped = function dsShowNotification(message, backgroundColor = "#4CAF50") {
      orig.call(this, message, backgroundColor);
      addRaf(() => {
        const toasts = [...document.body.children].filter(
          (el) =>
            el.tagName === "DIV" &&
            el.style.zIndex === "200002" &&
            el.style.pointerEvents === "none" &&
            !el.dataset.dsToast,
        );
        for (const el of toasts) {
          el.dataset.dsToast = "1";
          el.classList.add("ds-toast-pill");
          el.style.setProperty("--ds-toast-accent", backgroundColor || "var(--app-accent)");
        }
      });
    };
    wrapped.__dsUpgraded = true;
    window.showNotification = wrapped;
  }

  function init() {
    decorateSidebar();
    enhanceSettingsHeader();
    declutterGeneralTab();
    declutterNotificationTab();
    declutterAdvancedTab();
    declutterCustomisationTab();
    installTabAndSectionMotion();
    installDashboardAndMainMotion();
    upgradeToastNotifications();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true, signal });
  } else {
    init();
  }
})();
