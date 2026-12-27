"use strict";

window.DashboardDetailView = {
  create({ panel, getCard, text, openConfig, play, onChange, isPersistent = () => false, getSize = () => ({}), onSizeSave = () => {} }) {
    const view = document.createElement("aside");
    view.id = "dashboardGameDetails"; view.className = "dashboard-game-details"; view.hidden = true;
    view.setAttribute("role", "region"); view.tabIndex = -1; panel.append(view);
    const detailsBackdrop = document.createElement("div"); detailsBackdrop.className = "dashboard-details-backdrop"; detailsBackdrop.setAttribute("aria-hidden", "true"); view.append(detailsBackdrop);
    const surface = document.createElement("div"); surface.className = "dashboard-details-surface"; view.append(surface);
    let revision = 0, name = "", data = null, focusBack = null, expanded = false, tab = "overview", mediaLoaded = false;
    let refreshing = false, artworkPending = false, statusKey = "", aboutOpen = true;
    let artworkTimer = 0, saveSlotsTimer = 0, restoreFrame = 0, restoreTimer = 0, closeTimer = 0, tabFrame = 0, reflowTimer = 0;
    const ac = new AbortController();
    let drawAc = new AbortController();
    const resetDrawAbort = () => {
      drawAc.abort();
      drawAc = new AbortController();
    };
    const withMediaWidth = (src, maxW) =>
      (src && window.api?.withMediaWidth?.(src, maxW)) || src;
    const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const flipAnims = new WeakMap();
    const library = panel.querySelector("#dashboardBody");
    let libraryPosition = null;
    const REFLOW_MS = 230;
    const REFLOW_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
    function animateReflow(mutateFn, durationMs = REFLOW_MS) {
      if (typeof mutateFn !== "function") return;
      if (!library || reducedMotionQuery?.matches || typeof Element.prototype.animate !== "function") {
        mutateFn();
        return;
      }
      const candidates = library.querySelectorAll(".dash-card, .dashboard-collection-card, .dashboard-home-section > summary, .dashboard-home-grid-head");
      // Cancel active animations before reading rects to avoid read/write layout thrashing
      for (const el of candidates) {
        const prev = flipAnims.get(el);
        if (prev) {
          prev.cancel();
          flipAnims.delete(el);
        }
      }
      const libRect = library.getBoundingClientRect();
      if (libRect.width <= 0 || libRect.height <= 0) {
        mutateFn();
        return;
      }
      const minY = libRect.top - 260;
      const maxY = libRect.bottom + 260;
      const minX = libRect.left - 80;
      const maxX = libRect.right + 80;
      const readRect = el => el.getBoundingClientRect();
      const firstRects = new Map();
      for (const el of candidates) {
        const rect = readRect(el);
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (rect.bottom < minY || rect.top > maxY || rect.right < minX || rect.left > maxX) continue;
        firstRects.set(el, rect);
        if (firstRects.size >= 16) break;
      }
      clearTimeout(reflowTimer);
      panel.dataset.dsReflowing = "1";
      mutateFn();
      const postRect = readRect(library);
      const postMinY = postRect.top - 260;
      const postMaxY = postRect.bottom + 260;
      const animations = [];
      for (const [el, first] of firstRects) {
        if (!el.isConnected) continue;
        const last = readRect(el);
        if (last.width <= 0 || last.height <= 0) continue;
        const nearAfter = last.bottom >= postMinY && last.top <= postMaxY;
        const nearBefore = first.bottom >= minY && first.top <= maxY;
        if (!nearAfter && !nearBefore) continue;
        const dx = first.left - last.left;
        const dy = first.top - last.top;
        if (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75) {
          continue;
        }
        animations.push([el, `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`, "translate3d(0, 0, 0)"]);
      }
      for (const [el, fromTransform, toTransform] of animations) {
        const anim = el.animate(
          [
            { transform: fromTransform },
            { transform: toTransform },
          ],
          { duration: durationMs, easing: REFLOW_EASE, fill: "none" },
        );
        flipAnims.set(el, anim);
        const clear = () => {
          if (flipAnims.get(el) === anim) flipAnims.delete(el);
        };
        anim.onfinish = clear;
        anim.oncancel = clear;
      }
      reflowTimer = setTimeout(() => {
        reflowTimer = 0;
        delete panel.dataset.dsReflowing;
      }, durationMs + 30);
    }
    window.DashboardFlipReflow = { run: animateReflow };
    const resize = window.DashboardPreviewResize.create({ panel, view, library, getSize, onSave: onSizeSave,
      isExpanded: () => expanded, isVisible: () => !view.hidden,
      onLayout: () => window.DashboardExperience?.refreshLayout() });
    const element = (tag, cls, value) => { const el = document.createElement(tag); if (cls) el.className = cls; if (value != null) el.textContent = value; return el; };
    const button = (value, handler, cls = "") => { const el = element("button", cls, value); el.type = "button"; el.addEventListener("click", handler, { signal: drawAc.signal }); return el; };
    const label = value => {
      if (typeof value === "string") return value;
      const language = String(data?.config?.language || window.__preferencesCache?.language || "english").toLowerCase();
      const key = Object.keys(value || {}).find(key => key.toLowerCase() === language);
      return value?.[key] || value?.english || Object.values(value || {}).find(value => typeof value === "string") || "";
    };
    const earned = entry => entry?.earned === true || entry?.earned === 1;
    const time = ms => window.PlaytimeDuration?.formatMinutes(ms) || Math.floor(Math.max(0, Number(ms) || 0) / 60000) + "m";
    const date = timestamp => new Date(timestamp).toLocaleDateString(undefined, { year: "2-digit", month: "short", day: "numeric" });
    const notify = () => onChange?.({ open: !view.hidden, name, expanded, tab, artwork: data?.artwork });
    const ensureSaveCheckpointsWidget = () =>
      window.SaveCheckpointsWidget
        ? Promise.resolve()
        : window.loadUiModule("utils/save-checkpoints-widget.js");
    const renderSaveSection = (targetEl, configName, ticket) => {
      if (!window.SaveCheckpointsWidget) {
        void ensureSaveCheckpointsWidget()
          .then(() => {
            if (ticket !== revision || view.hidden || name !== configName || !targetEl.isConnected) return;
            renderSaveSection(targetEl, configName, ticket);
          })
          .catch(error => console.warn("dashboard:save-checkpoints-load-failed", error));
        return;
      }
      window.SaveCheckpointsWidget.render({
        targetEl,
        configName,
        text,
        signal: drawAc.signal,
        onReload: force => void loadSaveSlots(configName, ticket, force),
      });
    };
    async function loadSaveSlots(configName, ticket = revision, force = false) {
      try {
        await ensureSaveCheckpointsWidget();
      } catch (error) {
        console.warn("dashboard:save-checkpoints-load-failed", error);
        return;
      }
      if (ticket !== revision || view.hidden || name !== configName) return;
      await window.SaveCheckpointsWidget?.loadSlots({
        configName,
        force,
        onLoaded: () => {
          if (ticket !== revision || view.hidden || name !== configName) return;
          const host = view.querySelector(".dashboard-details-saves");
          if (host) renderSaveSection(host, configName, ticket);
        },
      });
    }
    const icon = cls => { const el = element("i", cls); el.setAttribute("aria-hidden", "true"); return el; };
    function iconButton(cls, title, handler) {
      const el = button("", handler, "dashboard-detail-icon"); el.append(icon(cls)); el.title = title; el.setAttribute("aria-label", title); return el;
    }
    function imageURL(base, relative) {
      if (!relative) return "";
      if (/^(https?:|data:|blob:|achmedia:)/i.test(relative)) return relative;
      const absolute = /^[A-Za-z]:[\\/]|^[/\\]{2}|^file:/i.test(relative) ? relative : base + "/" + relative;
      if (typeof window.api?.toMediaUrl === "function") return window.api.toMediaUrl(absolute);
      return "";
    }
    function captureLibraryPosition() {
      if (!library) return null;
      const bounds = library.getBoundingClientRect();
      const inViewport = el => el && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" &&
        el.getBoundingClientRect().bottom > bounds.top && el.getBoundingClientRect().top < bounds.bottom;
      const selected = document.activeElement?.closest(".dash-card,.dashboard-collection-card");
      const anchor = library.contains(selected) && inViewport(selected) ? selected :
        [...library.querySelectorAll(".dash-card,.dashboard-collection-card")].find(inViewport);
      return { top: library.scrollTop, anchor, name: anchor?.dataset.name,
        section: anchor?.closest(".dashboard-home-section")?.dataset.section,
        offset: anchor ? anchor.getBoundingClientRect().top - bounds.top : 0 };
    }
    function restoreLibraryPosition(position) {
      if (!library || !position) return;
      const anchor = position.anchor?.isConnected ? position.anchor : [...library.querySelectorAll(".dash-card")]
        .find(el => el.dataset.name === position.name && el.closest(".dashboard-home-section")?.dataset.section === position.section);
      if (anchor?.getClientRects().length) {
        const delta = anchor.getBoundingClientRect().top - library.getBoundingClientRect().top - position.offset;
        library.scrollTop = library.scrollTop + delta;
      } else {
        library.scrollTop = position.top;
      }
    }
    function toggleExpanded(ticket) {
      resize.finish();
      const scroll = view.querySelector(".dashboard-details-scroll")?.scrollTop || 0;
      if (!expanded && !panel.classList.contains("dashboard-narrow-details")) libraryPosition = captureLibraryPosition();
      expanded = !expanded;
      animateReflow(() => {
        panel.classList.toggle("has-game-page", expanded);
        panel.classList.toggle("has-game-preview", !expanded);
        draw(ticket);
        position();
        restoreLibraryPosition(libraryPosition);
        notify();
        window.DashboardExperience?.refreshLayout();
      }, REFLOW_MS);
      view.querySelector(".dashboard-details-scroll").scrollTop = scroll;
      view.querySelector(".dashboard-details-window-actions button")?.focus({ preventScroll: true });
    }
    function position() {
      if (view.hidden || view.dataset.dsClosing === "1") return;
      const p = panel.getBoundingClientRect(), h = panel.querySelector("#dashboardHeader").getBoundingClientRect();
      const scale = p.height / panel.offsetHeight || 1;
      // Persistent compact details keep the library usable even on a narrow
      // window; expanded details retain the existing full-panel navigation.
      panel.classList.toggle("dashboard-narrow-details", p.width / scale < 760 && !(isPersistent() && !expanded));
      panel.style.setProperty("--dashboard-details-top", expanded ? "12px" : Math.round((h.bottom - p.top) / scale + 10) + "px");
      resize.apply();
    }
    function focusLibrary() {
      const targets = window.DashboardNavigation?.targets() || [];
      const target = targets.find(el => el.matches(".dash-card") && el.dataset.name === name) || targets.find(el => el.matches(".dash-card"));
      if (!window.DashboardNavigation?.focus(target, { scroll: false })) document.getElementById("closeDashboard")?.focus({ preventScroll: true });
    }
    function focusPreview() {
      if (view.hidden) return false;
      const target = view.querySelector(".dashboard-details-play:not(:disabled)") ||
        view.querySelector(".dashboard-details-achievements:not(:disabled)") ||
        view.querySelector(".dashboard-details-window-actions button:not([hidden]):not(:disabled)") || view;
      // The region itself receives focus while loading. Once actions exist,
      // open() transfers that focus, unless the user has already moved away.
      return window.DashboardNavigation?.focus(target) || false;
    }
    function close(options = {}) {
      resize.finish(false);
      cancelAnimationFrame(tabFrame);
      tabFrame = 0;
      clearTimeout(artworkTimer);
      clearTimeout(saveSlotsTimer);
      saveSlotsTimer = 0;
      clearTimeout(closeTimer);
      closeTimer = 0;
      if (view.hidden) return;
      if (!options.force && isPersistent() && window.__dashboardOpen) {
        if (expanded) toggleExpanded(revision);
        focusLibrary(); return;
      }
      const finishClose = () => {
        delete view.dataset.dsClosing;
        delete view.dataset.dsClosingMode;
        delete view.dataset.dsSwitching;
        view.style.removeProperty("--ds-closing-top");
        view.style.removeProperty("--ds-closing-right");
        view.style.removeProperty("--ds-closing-width");
        view.style.removeProperty("--ds-closing-height");
        const position = expanded || panel.classList.contains("dashboard-narrow-details") ? libraryPosition : captureLibraryPosition();
        const card = getCard(name), previous = focusBack, previousName = name, ticket = ++revision;
        view.hidden = true; name = ""; data = null; mediaLoaded = false;
        refreshing = artworkPending = false; statusKey = "";
        panel.classList.remove("has-game-preview", "has-game-page", "dashboard-narrow-details"); panel.style.removeProperty("--dashboard-preview-width");
        delete detailsBackdrop.dataset.backdropSrc;
        detailsBackdrop.classList.remove("is-visible");
        detailsBackdrop.style.removeProperty("background-image");
        delete detailsBackdrop.dataset.lowRes;
        resetDrawAbort();
        surface.querySelectorAll("img").forEach(im => { im.removeAttribute("src"); });
        surface.replaceChildren(); notify(); window.DashboardExperience?.refreshLayout(); restoreLibraryPosition(position);
        window.setActiveCard?.("");
        if (options.clearSelection) {
          if (document.activeElement?.closest?.(".dash-card")) document.activeElement.blur();
          focusBack = null;
          return;
        }
        const restore = () => {
          if (previous?.isConnected && panel.contains(previous) && !previous.closest("[inert]") && previous.getClientRects().length) previous.focus({ preventScroll: true });
          else if (window.__dashboardOpen) {
            const target = window.DashboardNavigation?.targets().find(el => el.matches(".dash-card") && el.dataset.name === previousName) || card;
            if (!window.DashboardNavigation?.focus(target, { scroll: false })) document.getElementById("closeDashboard")?.focus({ preventScroll: true });
          }
        };
        cancelAnimationFrame(restoreFrame);
        clearTimeout(restoreTimer);
        restore(); restoreFrame = requestAnimationFrame(() => {
          restoreFrame = 0;
          restoreTimer = setTimeout(() => {
            restoreTimer = 0;
            if (ticket === revision && view.hidden && window.__dashboardOpen && document.activeElement === document.body && !panel.closest("[inert]")) restore();
          }, 0);
        }); focusBack = null;
      };
      if (options.force || options.instant || reducedMotionQuery?.matches) {
        finishClose();
        return;
      }
      const vRect = view.getBoundingClientRect(), pRect = panel.getBoundingClientRect();
      const scale = pRect.height / panel.offsetHeight || 1;
      const closingTop = Math.round((vRect.top - pRect.top) / scale);
      const closingRight = Math.max(0, Math.round((pRect.right - vRect.right) / scale));
      const closingWidth = Math.round(vRect.width / scale);
      const closingHeight = Math.round(vRect.height / scale);
      const closingModal = expanded || panel.classList.contains("dashboard-narrow-details");
      view.style.setProperty("--ds-closing-top", `${closingTop}px`);
      view.style.setProperty("--ds-closing-right", `${closingRight}px`);
      if (closingWidth > 0) view.style.setProperty("--ds-closing-width", `${closingWidth}px`);
      if (closingHeight > 0) view.style.setProperty("--ds-closing-height", `${closingHeight}px`);
      view.dataset.dsClosingMode = closingModal ? "modal" : "drawer";
      if (!closingModal) {
        const positionSnapshot = captureLibraryPosition();
        animateReflow(() => {
          panel.classList.remove("has-game-preview", "has-game-page", "dashboard-narrow-details");
          panel.style.removeProperty("--dashboard-preview-width");
          window.DashboardExperience?.refreshLayout();
          restoreLibraryPosition(positionSnapshot);
        }, REFLOW_MS);
      }
      view.dataset.dsClosing = "1";
      closeTimer = setTimeout(() => {
        closeTimer = 0;
        finishClose();
      }, REFLOW_MS);
    }
    async function showGallery(ticket) {
      const host = view.querySelector(".dashboard-details-media");
      if (!host || !data || ticket !== revision || mediaLoaded) return;
      mediaLoaded = true;
      host.replaceChildren(element("p", "hint", text("achievementMedia.checking", "Checking saved captures…")));
      try {
        const media = await window.api.getGameMediaGallery(name);
        if (ticket !== revision || view.hidden) return;
        const fragment = document.createDocumentFragment(); let count = 0;
        for (const kind of ["screenshot", "record"]) for (const file of media[kind] || []) {
          count++;
          const achievement = data.schema.find(entry => String(entry.name) === String(file.achievementId));
          const title = label(achievement?.displayName) || file.achievementId;
          const el = button("", async () => {
            const result = await window.api.openAchievementMedia({ configName: name, achievementId: file.achievementId, kind, filename: file.filename });
            if (!result?.success) el.title = text("achievementMedia.unavailable", "Saved file unavailable.");
          }, "dashboard-gallery-item");
          el.title = title; el.dataset.filename = file.filename; el.dataset.kind = kind;
          if (kind === "screenshot") { const img = element("img"); img.loading = "lazy"; img.decoding = "async"; img.src = withMediaWidth(file.url, 400); img.alt = ""; el.append(img); }
          else el.append(element("span", "dashboard-gallery-video", "▶"));
          el.append(element("strong", "", title), element("small", "", date(file.modifiedAt))); fragment.append(el);
        }
        host.replaceChildren(count ? fragment : element("p", "hint", media.error ? text("achievementMedia.unavailable", "Saved captures unavailable.") : text("dashboard.ui.noCaptures", "No saved captures for this game.")));
      } catch (error) {
        if (ticket === revision) { mediaLoaded = false; host.replaceChildren(element("p", "hint", text("achievementMedia.unavailable", "Saved captures unavailable."))); }
        console.warn("dashboard:gallery-failed", error);
      }
    }
    function switchTab(value, ticket, { silent = false } = {}) {
      tab = value;
      const ov = view.querySelector(".dashboard-details-overview");
      const md = view.querySelector(".dashboard-details-media");
      ov.hidden = tab !== "overview";
      md.hidden = tab !== "captures";
      const activePane = tab === "overview" ? ov : md;
      if (!silent && activePane && !reducedMotionQuery?.matches) {
        cancelAnimationFrame(tabFrame);
        activePane.classList.remove("ds-drawer-tab-enter");
        activePane.addEventListener("animationend", () => {
          activePane.classList.remove("ds-drawer-tab-enter");
        }, { once: true, signal: drawAc.signal });
        tabFrame = requestAnimationFrame(() => {
          tabFrame = 0;
          activePane.classList.add("ds-drawer-tab-enter");
        });
      }
      view.querySelectorAll("[data-detail-tab]").forEach(el => {
        const isCurrent = el.dataset.detailTab === tab;
        el.setAttribute("aria-selected", String(isCurrent));
        el.tabIndex = isCurrent ? 0 : -1;
      });
      if (tab === "captures") void showGallery(ticket);
      if (!silent) notify();
    }
    function draw(ticket, { silent = false } = {}) {
      if (!data || ticket !== revision) return;
      clearTimeout(saveSlotsTimer);
      saveSlotsTimer = 0;
      resetDrawAbort();
      const { config, schema, saved, playtime, metadata, artwork } = data;
      mediaLoaded = false;
      view.setAttribute("aria-label", text("dashboard.ui.details", "Game details"));
      const head = element("header", "dashboard-details-header"), heading = element("div");
      heading.className = "dashboard-details-heading";
      heading.append(element("h3", "", config.displayName || config.name || name),
        element("small", "dashboard-details-platform", [...document.querySelectorAll("#dashboardPlatformFilter option")].find(option => option.value === config.platform)?.textContent || config.platform || ""));
      const controls = element("div", "dashboard-details-window-actions");
      const closeButton = iconButton("fa-solid fa-xmark", text("achievementMedia.close", "Close"), close);
      closeButton.hidden = isPersistent() && !expanded;
      controls.append(iconButton(expanded ? "fa-solid fa-compress" : "fa-solid fa-expand", text(expanded ? "dashboard.ui.collapse" : "dashboard.ui.expand", expanded ? "Compact view" : "Expand details"), () => toggleExpanded(ticket)),
      iconButton("fa-solid fa-rotate", text("dashboard.ui.refreshDetails", "Refresh game details"), () => void refreshPresentation(ticket)),
      closeButton);
      const refreshButton = controls.children[1]; refreshButton.dataset.detailAction = "refresh"; refreshButton.disabled = refreshing;
      refreshButton.setAttribute("aria-busy", String(refreshing));
      controls.lastChild.classList.add("settings-close-button"); head.append(controls);
      const scroll = element("div", "dashboard-details-scroll"), hero = element("div", "dashboard-details-hero");
      const backdropAsset = artwork?.hero?.url ? artwork.hero : artwork?.header?.url ? artwork.header : null;
      const backdropUrl = backdropAsset?.url ? withMediaWidth(backdropAsset.url, 1280) : "";
      if (backdropUrl) {
        if (detailsBackdrop.dataset.backdropSrc !== backdropUrl) {
          detailsBackdrop.dataset.backdropSrc = backdropUrl;
          const isLowRes = (backdropAsset?.width > 0 && backdropAsset.width < 960) ? "true" : "false";
          const pre = new Image();
          pre.decoding = "async";
          pre.src = backdropUrl;
          pre.decode().catch(() => {}).finally(() => {
            if (ticket !== revision || view.hidden || detailsBackdrop.dataset.backdropSrc !== backdropUrl) return;
            detailsBackdrop.style.backgroundImage = `url(${JSON.stringify(backdropUrl)})`;
            detailsBackdrop.dataset.lowRes = isLowRes;
            detailsBackdrop.classList.add("is-visible");
          });
        } else {
          detailsBackdrop.classList.add("is-visible");
        }
      } else {
        delete detailsBackdrop.dataset.backdropSrc;
        detailsBackdrop.classList.remove("is-visible");
        detailsBackdrop.style.removeProperty("background-image");
        delete detailsBackdrop.dataset.lowRes;
      }
      if (artwork?.hero) { const img = element("img", "dashboard-details-hero-art"); img.decoding = "async"; img.src = withMediaWidth(artwork.hero.url, 1280); img.alt = ""; hero.append(img); }
      else hero.classList.add("without-hero");
      const configNameForArtwork = name;
      const change = iconButton("fa-solid fa-download", text("artwork.redownloadHero", "Redownload background"),
        event => void window.GameArtworkControls?.open(configNameForArtwork, "hero", event.currentTarget));
      change.classList.add("dashboard-artwork-action", "dashboard-artwork-hero");
      change.dataset.artworkType = "hero"; change.dataset.artworkConfig = configNameForArtwork;
      hero.append(change);
      if (artworkPending && !artwork?.hero && !artwork?.cover) hero.append(element("p", "dashboard-artwork-loading", text("dashboard.ui.loadingArtwork", "Loading artwork…")));
      if (artwork?.cover) { const img = element("img", "dashboard-details-cover"); img.decoding = "async"; if (artwork.cover.width / artwork.cover.height > 1.3) img.classList.add("is-landscape"); img.src = withMediaWidth(artwork.cover.url, 400); img.alt = ""; hero.append(img); }
      const content = element("div", "dashboard-details-content"), actions = element("div", "dashboard-details-actions");
      const playButton = button("", () => play(name), "dashboard-details-play"); playButton.append(icon("fa-solid fa-play"), element("span", "label", text("dashboard.play", "Play")));
      playButton.disabled = !getCard(name)?.querySelector(".dash-play:not(.is-disabled)");
      const configName = data.configName;
      const achievementsButton = button("", () => { close(); openConfig(configName); }, "dashboard-details-achievements");
      achievementsButton.append(icon("fa-solid fa-trophy"), element("span", "label", text("dashboard.ui.achievements", "Achievements")));
      const finishButton = button("", () => {
        void Promise.resolve(window.toggleDashboardGameFinished?.(configName)).then(syncFinishButton);
      }, "dashboard-details-finish");
      const finishIcon = icon("fa-regular fa-circle-check");
      const finishLabel = element("span", "label", "");
      finishButton.append(finishIcon, finishLabel);
      function syncFinishButton(overrideState) {
        const finished = typeof overrideState === "boolean"
          ? overrideState
          : window.isDashboardGameFinished?.(configName) === true;
        finishButton.classList.toggle("is-finished", finished);
        finishButton.setAttribute("aria-pressed", String(finished));
        finishIcon.className = finished ? "fa-solid fa-check-double" : "fa-regular fa-circle-check";
        finishLabel.textContent = finished
          ? text("dashboard.ui.finished", "Finished")
          : text("dashboard.ui.markFinished", "Mark as Finished");
      }
      syncFinishButton();
      finishButton.addEventListener("sync-finished-state", () => syncFinishButton(), { signal: drawAc.signal });
      actions.append(playButton, achievementsButton, finishButton);
      const links = element("nav", "dashboard-details-links"); links.setAttribute("aria-label", text("dashboard.ui.links", "Game links"));
      for (const item of window.DashboardGameLinks?.list(name, config) || []) {
        const el = button("", () => void window.DashboardGameLinks.run(configName, item.id, config), "dashboard-detail-link");
        el.append(icon(item.icon), element("span", "", item.label)); el.title = item.label; el.disabled = item.disabled; el.dataset.linkAction = item.id; links.append(el);
      }
      if (typeof window.backupGameSavesForConfig === "function") {
        const bkp = button("", () => void window.backupGameSavesForConfig(configName), "dashboard-detail-link");
        bkp.append(icon("fa-solid fa-cloud-arrow-up"), element("span", "", text("saveBackup.menuBackup", "Back Up Saves")));
        bkp.title = text("saveBackup.menuBackup", "Back Up Saves");
        bkp.dataset.linkAction = "backup-saves";
        links.append(bkp);
      }
      if (typeof window.restoreGameSavesForConfig === "function") {
        const rst = button("", () => void window.restoreGameSavesForConfig(configName), "dashboard-detail-link");
        rst.append(icon("fa-solid fa-clock-rotate-left"), element("span", "", text("saveBackup.menuRestore", "Restore Saves")));
        rst.title = text("saveBackup.menuRestore", "Restore Saves");
        rst.dataset.linkAction = "restore-saves";
        links.append(rst);
      }
      if (typeof window.toggleDashboardGameBlacklist === "function") {
        const ignored = Boolean(config?.appid && window.isAppIdInBlacklist?.(config.appid, config.platform || null));
        const igLabel = ignored
          ? text("dashboardMenuRemoveBlacklist", "Remove from Blacklist")
          : text("dashboardMenuIgnore", "Ignore Game");
        const ig = button("", () => void window.toggleDashboardGameBlacklist(configName), "dashboard-detail-link" + (ignored ? " is-blacklisted" : ""));
        ig.append(icon(ignored ? "fa-solid fa-eye" : "fa-solid fa-eye-slash"), element("span", "", igLabel));
        ig.title = igLabel;
        ig.disabled = !config?.appid;
        ig.dataset.linkAction = "ignore-game";
        links.append(ig);
      }
      const navigation = element("div", "dashboard-details-tabs"); navigation.setAttribute("role", "tablist");
      navigation.setAttribute("aria-label", text("dashboard.ui.detailTabs", "Details sections"));
      navigation.addEventListener("keydown", event => {
        const detailTabs = [...navigation.querySelectorAll('[role="tab"]:not([hidden])')];
        if (detailTabs.length < 2) return;
        const curIdx = detailTabs.indexOf(document.activeElement);
        if (curIdx < 0) return;
        let nextIdx = -1;
        if (event.key === "ArrowRight") nextIdx = (curIdx + 1) % detailTabs.length;
        else if (event.key === "ArrowLeft") nextIdx = (curIdx - 1 + detailTabs.length) % detailTabs.length;
        else if (event.key === "Home") nextIdx = 0;
        else if (event.key === "End") nextIdx = detailTabs.length - 1;
        if (nextIdx >= 0) {
          event.preventDefault();
          event.stopPropagation();
          const nextTab = detailTabs[nextIdx];
          switchTab(nextTab.dataset.detailTab, ticket);
          nextTab.focus({ preventScroll: true });
        }
      }, { signal: drawAc.signal });
      const overview = element("section", "dashboard-details-overview"), media = element("section", "dashboard-details-media");
      overview.id = "dashboardDetailsOverview"; media.id = "dashboardDetailsCaptures";
      overview.setAttribute("role", "tabpanel"); media.setAttribute("role", "tabpanel");
      for (const [id, key, fallback] of [["overview", "overview", "Overview"], ["captures", "captures", "Captures"]]) {
        const el = button(text("dashboard.ui." + key, fallback), () => switchTab(id, ticket)); el.dataset.detailTab = id; el.id = "dashboardDetailTab-" + id;
        el.setAttribute("role", "tab"); el.setAttribute("aria-controls", id === "overview" ? overview.id : media.id); navigation.append(el);
      }
      overview.setAttribute("aria-labelledby", "dashboardDetailTab-overview"); media.setAttribute("aria-labelledby", "dashboardDetailTab-captures");
      const real = schema.filter(entry => entry.synthetic_platinum !== true), unlocked = real.filter(entry => earned(saved[entry.name])).length;
      const progress = real.length ? Math.round(unlocked / real.length * 100) : 0, facts = element("dl", "dashboard-details-facts");
      for (const [key, fallback, value, cls] of [["progress", "Progress", unlocked + "/" + real.length + " · " + progress + "%", ""],
        ["playtime", "Playtime", time(playtime.totalMs), "dashboard-details-playtime"], ["lastSession", "Last played", playtime.updatedAt ? date(playtime.updatedAt) : "—", "dashboard-details-last-played"]]) {
        const group = element("div"); group.append(element("dt", "", text("dashboard.ui." + key, fallback)), element("dd", cls, value)); facts.append(group);
      }
      const bar = element("div", "dashboard-details-progress"); bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", text("dashboard.ui.progress", "Progress"));
      bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.setAttribute("aria-valuenow", progress);
      const fill = element("span"); fill.style.width = progress + "%"; bar.append(fill); overview.append(facts, bar);
      if (metadata?.description) {
        const about = element("details", "dashboard-details-about"); about.open = aboutOpen;
        about.append(element("summary", "", text("dashboard.ui.about", "About the game")), element("p", "", metadata.description));
        about.addEventListener("toggle", () => { if (about.isConnected) aboutOpen = about.open; }, { signal: drawAc.signal }); overview.append(about);
      }
      const properties = element("dl", "dashboard-details-properties");
      for (const [key, fallback, value] of [["developer", "Developer", metadata?.developers?.join(", ")], ["publisher", "Publisher", metadata?.publishers?.join(", ")],
        ["genres", "Genres", metadata?.genres?.join(" · ")], ["released", "Release date", metadata?.releaseDate]]) if (value) {
        properties.append(element("dt", "", text("dashboard.ui." + key, fallback)), element("dd", "", value));
      }
      if (properties.children.length) overview.append(properties);
      const latest = element("section", "dashboard-details-recent"); latest.append(element("h4", "", text("dashboard.ui.recentUnlocks", "Recent unlocks")));
      const rows = real.filter(entry => earned(saved[entry.name])).sort((a, b) => Number(saved[b.name]?.earned_time || 0) - Number(saved[a.name]?.earned_time || 0)).slice(0, 5);
      if (!rows.length) latest.append(element("p", "hint", text("dashboard.ui.noUnlocks", "No unlocked achievements yet.")));
      for (const entry of rows) {
        const row = element("article", "dashboard-details-achievement");
        if (entry.icon) { const img = element("img"); img.loading = "lazy"; img.decoding = "async"; img.src = imageURL(data.schemaRoot, entry.icon); img.alt = ""; img.addEventListener("error", () => { img.hidden = true; }, { once: true, signal: drawAc.signal }); row.append(img); }
        const body = element("div"); body.append(element("strong", "", label(entry.displayName) || entry.name), element("p", "", label(entry.description)));
        if (window.AchievementOrder?.isPlatinum(entry)) body.append(element("span", "trophy-tier-label trophy-tier-platinum", text("settings.notificationCustomisation.state.platinum", "Platinum")));
        row.append(body); latest.append(row);
      }
      const savesHost = element("section", "dashboard-details-saves");
      renderSaveSection(savesHost, configName, ticket);
      const intro = element("section", "dashboard-details-intro"); intro.append(heading, actions);
      overview.append(savesHost, latest); content.append(intro); if (links.children.length) content.append(links); content.append(navigation, overview, media);
      if (statusKey) { const status = element("p", "dashboard-details-status", text("dashboard.ui." + statusKey, statusKey === "detailsUpdated" ? "Game details updated." : statusKey === "detailsUnchanged" ? "Game details are up to date." : "Additional game details are unavailable. Existing information was kept.")); status.setAttribute("role", "status"); content.prepend(status); }
      scroll.append(hero, content); surface.replaceChildren(head, scroll); switchTab(tab, ticket, { silent });
      if (window.SaveCheckpointsWidget?.getCached?.(configName)) {
        void loadSaveSlots(configName, ticket, false);
      } else {
        saveSlotsTimer = setTimeout(() => {
          saveSlotsTimer = 0;
          if (ticket === revision && !view.hidden && name === configName) {
            void loadSaveSlots(configName, ticket, false);
          }
        }, 180);
      }
    }
    function applyPresentation(presentation, ticket) {
      if (ticket !== revision || view.hidden || !data) return;
      const scroll = view.querySelector(".dashboard-details-scroll")?.scrollTop || 0;
      const focused = view.contains(document.activeElement) ? [...view.querySelectorAll("button,summary")].indexOf(document.activeElement) : -1;
      if (presentation) { data.artwork = presentation.artwork || data.artwork; data.metadata = presentation.metadata || data.metadata; }
      draw(ticket, { silent: true }); position(); notify();
      view.querySelector(".dashboard-details-scroll").scrollTop = scroll;
      if (focused >= 0) view.querySelectorAll("button,summary")[focused]?.focus({ preventScroll: true });
    }
    async function refreshPresentation(ticket) {
      if (refreshing || !data) return;
      const configName = name; refreshing = true; statusKey = ""; applyPresentation(null, ticket);
      try {
        const presentation = await window.api.refreshDashboardGameDetails(configName);
        if (ticket !== revision || view.hidden) return;
        refreshing = false;
        statusKey = presentation?.result?.ok ? presentation.result.code === "unchanged" ? "detailsUnchanged" : "detailsUpdated" : "detailsUnavailable";
        applyPresentation(presentation, ticket);
      } catch (error) {
        if (ticket === revision && !view.hidden) { refreshing = false; statusKey = "detailsUnavailable"; applyPresentation(null, ticket); }
        console.warn("dashboard:details-refresh-failed", error);
      }
    }
    async function ensureArtwork(ticket) {
      if (!data || (data.artwork?.hero && data.artwork?.cover && data.metadata?.description && data.metadata?.genres?.length &&
        data.metadata?.releaseDate && data.metadata?.developers?.length && data.metadata?.publishers?.length)) return;
      const configName = name; artworkPending = true;
      try {
        const presentation = await window.api.ensureDashboardArtwork(configName);
        if (ticket !== revision || view.hidden) return;
        artworkPending = false;
        const hasNewArtwork = Boolean(
          (presentation?.artwork?.hero?.url && presentation.artwork.hero.url !== data.artwork?.hero?.url) ||
          (presentation?.artwork?.cover?.url && presentation.artwork.cover.url !== data.artwork?.cover?.url) ||
          (presentation?.metadata?.description && !data.metadata?.description) ||
          (presentation?.metadata?.releaseDate && !data.metadata?.releaseDate)
        );
        if (hasNewArtwork) applyPresentation(presentation, ticket);
      } catch (error) {
        if (ticket === revision && !view.hidden) artworkPending = false;
        console.warn("dashboard:artwork-failed", error);
      }
    }
    async function open(configName, full = false, captures = false, refresh = false, { keepFocus = false, localOnly = false, artworkDelay = 0, origin = null } = {}) {
      clearTimeout(artworkTimer);
      clearTimeout(saveSlotsTimer);
      saveSlotsTimer = 0;
      clearTimeout(closeTimer);
      closeTimer = 0;
      const wasClosing = view.dataset.dsClosing === "1";
      delete view.dataset.dsClosing;
      delete view.dataset.dsClosingMode;
      view.style.removeProperty("--ds-closing-top");
      view.style.removeProperty("--ds-closing-right");
      view.style.removeProperty("--ds-closing-width");
      view.style.removeProperty("--ds-closing-height");
      cancelAnimationFrame(tabFrame);
      tabFrame = 0;
      cancelAnimationFrame(restoreFrame);
      clearTimeout(restoreTimer);
      const ticket = ++revision, previousScroll = view.querySelector(".dashboard-details-scroll")?.scrollTop || 0;
      const wasHidden = view.hidden || wasClosing;
      const preserveLibrary = wasHidden || (!expanded && !panel.classList.contains("dashboard-narrow-details"));
      if (preserveLibrary) libraryPosition = captureLibraryPosition();
      if (wasHidden) focusBack = document.activeElement;
      if (origin) focusBack = origin;
      if (name !== configName) aboutOpen = true;
      name = configName; expanded = full; if (!refresh) tab = captures ? "captures" : "overview";
      refreshing = artworkPending = false; statusKey = "";
      if (!window.__dashboardOpen) await window.openDashboard?.();
      if (!window.__dashboardOpen || ticket !== revision) return;
      try {
        const context = await window.api.getDashboardGameDetails(configName);
        if (ticket !== revision || !window.__dashboardOpen) return;
        if (!context?.config) { close({ force: true }); return; }
        data = { ...context, configName, schema: Array.isArray(context.schema) ? context.schema : [], saved: context.snapshot || {}, playtime: context.playtime || {} };
        const liveFocused = refresh && view.contains(document.activeElement) ? [...view.querySelectorAll("button,summary")].indexOf(document.activeElement) : -1;
        const applyOpenLayout = () => {
          view.hidden = false;
          if (!wasHidden && !refresh) view.dataset.dsSwitching = "1";
          else delete view.dataset.dsSwitching;
          panel.classList.toggle("has-game-page", expanded); panel.classList.toggle("has-game-preview", !expanded);
          draw(ticket, { silent: true }); position(); notify(); window.DashboardExperience?.refreshLayout();
          if (preserveLibrary) restoreLibraryPosition(libraryPosition);
        };
        if (wasHidden) {
          animateReflow(applyOpenLayout, REFLOW_MS);
        } else {
          applyOpenLayout();
        }
        if (document.activeElement === view) focusPreview();
        else if (refresh) { view.querySelector(".dashboard-details-scroll").scrollTop = previousScroll; if (liveFocused >= 0) view.querySelectorAll("button,summary")[liveFocused]?.focus({ preventScroll: true }); }
        else if (!keepFocus) [...view.querySelectorAll(".dashboard-details-window-actions button:not([hidden])")].at(-1)?.focus({ preventScroll: true });
        else if (panel.classList.contains("dashboard-narrow-details")) view.querySelector(".dashboard-details-achievements")?.focus({ preventScroll: true });
        if (!refresh && !localOnly) {
          if (artworkDelay > 0) artworkTimer = setTimeout(() => {
            if (ticket === revision && !view.hidden && window.__dashboardOpen) void ensureArtwork(ticket);
          }, artworkDelay);
          else void ensureArtwork(ticket);
        }
      } catch (error) {
        if (ticket === revision) {
          view.hidden = false;
          surface.replaceChildren(button(text("achievementMedia.close", "Close"), close), element("p", "hint", text("achievementMedia.unavailable", "Unavailable")));
        }
        console.warn("dashboard:details-failed", error);
      }
    }
    function action(command) {
      if (view.hidden || window.AchievementMediaViewer?.isOpen() || window.__dashboardContextMenuOpen || panel.querySelector("#dashboardViewMode[open],#dashboardSortMenu[open],#dashboardPlatformMenu[open],select[data-sel-open='1']")) return false;
      if (command === "BACK") {
        if (tab === "captures") switchTab("overview", revision);
        else if (isPersistent() && !expanded && !view.contains(document.activeElement)) return false;
        else close();
        return true;
      }
      const hasFocus = view.contains(document.activeElement);
      if (!hasFocus && !expanded && !panel.classList.contains("dashboard-narrow-details")) return false;
      if (command === "PLAY") { if (data && !view.querySelector(".dashboard-details-play")?.disabled) play(name); return true; }
      if (command === "CONFIRM") {
        if (view.contains(document.activeElement)) document.activeElement.click();
        else window.DashboardNavigation?.focus(window.DashboardNavigation.initial());
        return true;
      }
      if (command === "MENU") { view.querySelector(".dashboard-details-links button:not(:disabled)")?.focus(); return true; }
      if (["UP", "DOWN", "LEFT", "RIGHT", "HOME", "END"].includes(command)) {
        window.DashboardNavigation?.move(command); return true;
      }
      return false;
    }
    document.addEventListener("keydown", event => {
      if (view.hidden || !window.__dashboardOpen || document.documentElement.classList.contains("settings-open") || window.GameArtworkControls?.isOpen() || window.AchievementMediaViewer?.isOpen() || window.__dashboardContextMenuOpen || panel.querySelector("#dashboardViewMode[open],#dashboardSortMenu[open],#dashboardPlatformMenu[open],select[data-sel-open='1']") || view.closest("[inert]")) return;
      if (event.key === "Escape") {
        const activeRename = view.querySelector(".dashboard-save-rename-form");
        if (activeRename) {
          event.preventDefault();
          event.stopImmediatePropagation();
          const slotLi = activeRename.closest(".dashboard-save-slot");
          activeRename.remove();
          slotLi?.querySelector(".dashboard-save-mini-btn")?.focus({ preventScroll: true });
          return;
        }
        if (action("BACK")) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }
      else if (event.key === "Tab" && window.DashboardNavigation?.tab(event.shiftKey)) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, { capture: true, signal: ac.signal });
    const layoutObserver = new ResizeObserver(position); layoutObserver.observe(panel); layoutObserver.observe(panel.querySelector("#dashboardHeader"));
    const visibilityObserver = new MutationObserver(() => { if (!window.__dashboardOpen && !view.hidden) close(); });
    visibilityObserver.observe(panel.parentElement, { attributes: true, attributeFilter: ["class", "aria-hidden"] });
    window.addEventListener("pagehide", () => {
      ac.abort();
      drawAc.abort();
      cancelAnimationFrame(tabFrame);
      cancelAnimationFrame(restoreFrame);
      clearTimeout(restoreTimer);
      clearTimeout(artworkTimer);
      clearTimeout(saveSlotsTimer);
      saveSlotsTimer = 0;
      clearTimeout(closeTimer);
      clearTimeout(reflowTimer);
      resize.destroy?.();
      layoutObserver.disconnect();
      visibilityObserver.disconnect();
    }, { once: true });
    return { open, close, action, focus: focusPreview, isOpen: () => !view.hidden, current: () => name,
      isReady: () => !view.hidden && data?.configName === name,
      refreshAppearance() { if (data && !view.hidden) applyPresentation(null, revision); },
      updateLayout: position,
      follow: (configName, origin) => open(configName, expanded, tab === "captures", false, { keepFocus: true, artworkDelay: 250, origin }),
      async refreshArtwork(payload) {
        if (!data || view.hidden || (payload?.appid && String(payload.appid) !== String(data.config.appid)) ||
          (payload?.platform && data.config.platform && payload.platform !== data.config.platform)) return;
        const ticket = revision, updated = await window.api.getDashboardArtwork(name);
        if (ticket === revision && !view.hidden) applyPresentation({ artwork: updated }, ticket);
      },
      updatePlaytime(payload) { if (data && payload?.configName === name) { data.playtime = { ...data.playtime, ...payload }; const label = view.querySelector(".dashboard-details-playtime"); if (label) label.textContent = time(payload.totalMs); const lpLabel = view.querySelector(".dashboard-details-last-played"); if (lpLabel && Number(payload.updatedAt) > 0) lpLabel.textContent = date(payload.updatedAt); } },
      localize() { if (data) applyPresentation(null, revision); },
      refresh: () => { if (name) void open(name, expanded, tab === "captures", true); },
      refreshSaves: () => { if (name) return loadSaveSlots(name, revision, true); } };
  },
};
