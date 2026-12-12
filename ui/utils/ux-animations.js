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
  const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const prefersReducedMotion = () => reducedMotionQuery?.matches === true;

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
        (d) => !d.hidden && !d.classList.contains("settings-search-hidden"),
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

  function declutterGeneralTab() {
    const tab = document.getElementById("generalTab");
    const stack = tab?.querySelector(":scope > .settings-tab-stack") || tab;
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

    const appLang = document.getElementById("settings-appLanguageControls");
    const achLang = document.getElementById("settings-globalAchievementsLanguageControls");
    if (appLang && achLang && !stack.querySelector(".ds-settings-two-up")) {
      const heading = makeGroupHeading("Language & Region", "settings-group-heading", "settings.group.languageRegion");
      const pair = document.createElement("div");
      pair.className = "ds-settings-two-up";
      appLang.before(heading, pair);
      pair.append(appLang, achLang);
    }

    const shortcuts = document.getElementById("settings-overlayShortcutControls");
    if (shortcuts && !stack.querySelector("[data-ds-group='general-controls']")) {
      const h = makeGroupHeading("Shortcuts & Behavior", "settings-group-heading", "settings.group.shortcutsBehavior");
      h.dataset.dsGroup = "general-controls";
      shortcuts.before(h);
    }

    const shots = document.getElementById("settings-screenshotsControls");
    if (shots && !stack.querySelector("[data-ds-group='general-captures']")) {
      const h = makeGroupHeading("Captures & Replay", "settings-group-heading", "settings.group.capturesReplay");
      h.dataset.dsGroup = "general-captures";
      shots.before(h);
    }
  }

  function declutterNotificationTab() {
    const stack = document.querySelector("#notificationTab > .settings-tab-stack");
    if (!stack || stack.dataset.dsDecluttered === "1") return;
    stack.dataset.dsDecluttered = "1";

    const emulatorIds = [
      "settings-xeniaNotificationControls",
      "settings-x360recompNotificationControls",
      "settings-ps3recompNotificationControls",
      "settings-ps4recompNotificationControls",
      "settings-rpcs3NotificationControls",
      "settings-shadps4NotificationControls",
      "settings-kytyps5NotificationControls",
    ];
    const cards = emulatorIds.map((id) => document.getElementById(id)).filter(Boolean);
    if (!cards.length || document.getElementById("settings-emulatorProfilesBundle")) return;

    const bundle = document.createElement("details");
    bundle.id = "settings-emulatorProfilesBundle";
    // Keep .settings-disclosure (without .settings-section) so parent search never masks child cards
    bundle.className = "settings-disclosure settings-notification-disclosure ds-emulator-bundle";
    bundle.setAttribute("aria-labelledby", "settings-emulatorProfilesTitle");

    const summary = document.createElement("summary");
    summary.id = "settings-emulatorProfilesTitle";
    summary.textContent = t("settings.notification.emulatorProfiles", "Emulator Profiles");
    summary.dataset.dsBadge = `${cards.length} ${t("settings.notification.platformsUnit", "platforms")}`;
    summary.dataset.dsBadgeState = "muted";

    const innerList = document.createElement("div");
    innerList.className = "ds-nested-cards";
    bundle.append(summary, innerList);

    const prevHeading = cards[0].previousElementSibling;
    if (prevHeading?.classList.contains("settings-group-heading")) {
      prevHeading.remove();
    }
    cards[0].before(bundle);
    for (const card of cards) innerList.append(card);

    // Ensure searching "emulator" or "profile" opens & surfaces the bundle + its emulator cards
    const searchInput = document.getElementById("settingsSearchInput");
    const notifTab = document.getElementById("notificationTab");
    const syncBundleSearch = () => {
      const q = String(searchInput?.value || "").trim().toLowerCase();
      if (!q) {
        bundle.classList.remove("settings-search-hidden");
        return;
      }
      const matchesBundleTitle =
        "emulator profiles".includes(q) || summary.textContent.toLowerCase().includes(q);
      if (matchesBundleTitle) {
        bundle.open = true;
        bundle.classList.remove("settings-search-hidden");
        notifTab?.classList.remove("settings-search-panel-hidden");
        document.getElementById("settingsSearchNoResults")?.classList.add("hidden");
        for (const card of cards) {
          card.classList.remove("settings-search-hidden");
          card.setAttribute("data-search-source", t("settings.notification.emulatorProfiles", "Emulator Profiles"));
        }
      } else {
        const anyChildVisible = cards.some((c) => !c.classList.contains("settings-search-hidden"));
        bundle.classList.toggle("settings-search-hidden", !anyChildVisible);
        if (anyChildVisible) bundle.open = true;
      }
    };
    searchInput?.addEventListener("input", () => addTimer(syncBundleSearch, 0), { signal });
  }

  function declutterAdvancedTab() {
    const tab = document.getElementById("advancedTab");
    const container = tab?.querySelector(":scope > .settings-tab-stack > .settings-section") || tab;
    if (!container || container.dataset.dsDecluttered === "1") return;
    container.dataset.dsDecluttered = "1";

    const firstAccount = document.getElementById("settings-steamApiControls");
    if (firstAccount && !container.querySelector("[data-ds-group='adv-accounts']")) {
      const h = makeGroupHeading("Accounts & API Integrations", "settings-group-heading", "settings.group.accountsApis");
      h.dataset.dsGroup = "adv-accounts";
      firstAccount.before(h);
    }

    const blacklist = document.getElementById("settings-blacklistControls");
    if (blacklist && !container.querySelector("[data-ds-group='adv-library']")) {
      const h = makeGroupHeading("Library & Filtering", "settings-group-heading", "settings.group.libraryFiltering");
      h.dataset.dsGroup = "adv-library";
      blacklist.before(h);
    }

    const tweaks = document.getElementById("settings-advancedRenderingControls");
    if (tweaks && !container.querySelector("[data-ds-group='adv-tweaks']")) {
      const h = makeGroupHeading("Engine & Overlay Tweaks", "settings-group-heading", "settings.group.engineTweaks");
      h.dataset.dsGroup = "adv-tweaks";
      tweaks.before(h);
    }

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

  function installTabAndSectionMotion() {
    const tabsContent = document.querySelector(".settings-tabs-content");
    if (!tabsContent) return;

    const triggerPanelCascade = (panel) => {
      if (!panel || prefersReducedMotion()) return;
      panel.classList.remove("ds-tab-animating");
      // Scope strictly to leaf disclosure cards to avoid double-animating wrapper sections
      const items = [...panel.querySelectorAll("details.settings-disclosure:not(.settings-search-hidden)")]
        .filter((d) => !d.parentElement?.closest("details.settings-disclosure"))
        .slice(0, 8);
      items.forEach((el, idx) => el.style.setProperty("--ds-stagger", String(idx)));
      addRaf(() => panel.classList.add("ds-tab-animating"));
      window.__dsSyncSettingsIndicator?.();
    };

    let lastActive = tabsContent.querySelector(":scope > .tab-content.active")?.id || "";
    const obs = new MutationObserver(() => {
      const cur = tabsContent.querySelector(":scope > .tab-content.active");
      if (cur && cur.id !== lastActive) {
        lastActive = cur.id;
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
      let wasHidden = settingsMenu.classList.contains("hidden");
      const modalObs = new MutationObserver(() => {
        const isHidden = settingsMenu.classList.contains("hidden");
        if (wasHidden && !isHidden) {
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

    const staggerGridCards = () => {
      if (!grid || prefersReducedMotion()) return;
      const cards = [...grid.querySelectorAll(".dash-card:not([hidden]):not(.hidden)")].slice(0, 16);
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
        addTimer(() => {
          cards.forEach((card) => card.classList.remove("ds-card-enter"));
        }, 520);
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
      let prevSelected = mainScroll.classList.contains("ms-has-selection");
      const obs = new MutationObserver(() => {
        const selected = mainScroll.classList.contains("ms-has-selection");
        if (selected && !prevSelected && !prefersReducedMotion()) {
          mainScroll.classList.remove("ds-game-enter");
          const rows = [...mainScroll.querySelectorAll("#achievementsTableBody tr")].slice(0, 12);
          rows.forEach((row, i) => row.style.setProperty("--ds-i", String(i)));
          addRaf(() => mainScroll.classList.add("ds-game-enter"));
        }
        prevSelected = selected;
      });
      obs.observe(mainScroll, { attributes: true, attributeFilter: ["class"] });
      observers.push(obs);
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
