
      const settingsSearchInput = document.getElementById(
        "settingsSearchInput",
      );
      const settingsTabsContent = document.querySelector(
        ".settings-tabs-content",
      );
      const settingsSearchDisclosureStates = new Map();
      const settingsSearchNoResults = document.createElement("p");
      settingsSearchNoResults.id = "settingsSearchNoResults";
      settingsSearchNoResults.className = "settings-search-no-results hidden";
      settingsSearchNoResults.dataset.i18n = "settings.search.noResults";
      settingsSearchNoResults.textContent = tUi(
        "settings.search.noResults",
        "No settings found.",
      );
      settingsTabsContent?.appendChild(settingsSearchNoResults);

      function clearSettingsSearch() {
        if (settingsSearchInput) settingsSearchInput.value = "";
        settingsTabsContent?.classList.remove("settings-search-active");
        const activeTabEl = document.querySelector(".settings-tab.active");
        const paneTitleEl = document.getElementById("settingsPaneTitle");
        if (paneTitleEl && activeTabEl) {
          paneTitleEl.textContent = String(activeTabEl.textContent || "").trim();
        }
        settingsTabsContent
          ?.querySelectorAll(":scope > .tab-content")
          .forEach((panel) => {
            panel.classList.remove("settings-search-panel-hidden");
            if (!panel.classList.contains("active")) {
              panel.setAttribute("hidden", "");
            } else {
              panel.removeAttribute("hidden");
            }
          });
        settingsTabsContent
          ?.querySelectorAll(".settings-section, .settings-data-tab-inner")
          .forEach((section) => {
            section.classList.remove("settings-search-hidden");
            section.removeAttribute("data-search-source");
          });
        settingsSearchNoResults.classList.add("hidden");
        for (const [disclosure, wasOpen] of settingsSearchDisclosureStates) {
          disclosure.open = getCachedPreferences().settingsCompactMode === false || wasOpen;
        }
        settingsSearchDisclosureStates.clear();
      }

      function openSettingsSearchDisclosure(section) {
        if (!section.matches("details.settings-disclosure")) return;
        if (!settingsSearchDisclosureStates.has(section)) {
          settingsSearchDisclosureStates.set(section, section.open);
        }
        section.open = true;
      }

      document.getElementById("settingsMenu")?.addEventListener("settings-compact-mode-changed", () => {
        // Search may have saved the previous mode's open states. Rebuild that
        // snapshot so clearing the query cannot undo Expand All or Collapse All.
        settingsSearchDisclosureStates.clear();
        if (settingsSearchInput?.value.trim()) filterSettings(settingsSearchInput.value);
      });

      function filterSettings(queryValue) {
        const query = String(queryValue || "")
          .trim()
          .toLocaleLowerCase();
        if (!query) {
          clearSettingsSearch();
          return;
        }

        settingsTabsContent?.classList.add("settings-search-active");
        const paneTitleEl = document.getElementById("settingsPaneTitle");
        if (paneTitleEl) {
          paneTitleEl.textContent = tUi("settings.search.resultsTitle", "Search results");
        }
        const panels = Array.from(
          settingsTabsContent?.querySelectorAll(":scope > .tab-content") || [],
        );
        let totalMatches = 0;
        for (const panel of panels) {
          panel.removeAttribute("hidden");
          const tabName = panel.id.replace(/Tab$/, "");
          const tab = document.querySelector(
            `.settings-tab[data-tab="${tabName}"]`,
          );
          const sourceTitle = String(tab?.textContent || tabName).trim();
          const sourceSearchText = sourceTitle.toLocaleLowerCase();
          let sections = Array.from(
            panel.querySelectorAll(".settings-section"),
          );
          if (!sections.length) {
            sections = Array.from(
              panel.querySelectorAll(":scope > .settings-data-tab-inner"),
            );
          }
          sections.forEach((section) => {
            section.classList.add("settings-search-hidden");
            section.removeAttribute("data-search-source");
          });
          const candidates = sections.filter(
            (section) => !section.querySelector(":scope .settings-section"),
          );
          let panelMatches = 0;
          for (const section of candidates) {
            const searchable = `${sourceSearchText} ${String(
              section.textContent || "",
            ).toLocaleLowerCase()}`;
            if (!searchable.includes(query)) continue;
            panelMatches += 1;
            totalMatches += 1;
            section.classList.remove("settings-search-hidden");
            section.setAttribute("data-search-source", sourceTitle);
            openSettingsSearchDisclosure(section);
            let parent = section.parentElement?.closest(".settings-section");
            while (parent && panel.contains(parent)) {
              parent.classList.remove("settings-search-hidden");
              openSettingsSearchDisclosure(parent);
              parent = parent.parentElement?.closest(".settings-section");
            }
          }
          panel.classList.toggle(
            "settings-search-panel-hidden",
            panelMatches === 0,
          );
        }
        settingsSearchNoResults.classList.toggle("hidden", totalMatches > 0);
      }

      settingsSearchInput?.addEventListener("input", (event) => {
        filterSettings(event.currentTarget.value);
      });

      let customisationControlId = 0;
      function bindCustomisationTranslation(element, update) {
        element.dataset.customisationTranslated = "1";
        element.customisationTranslationUpdates ||= [];
        element.customisationTranslationUpdates.push(update);
        element.refreshCustomisationTranslation = () => {
          element.customisationTranslationUpdates.forEach((callback) =>
            callback(),
          );
        };
        update();
        return element;
      }

      function refreshCustomisationEditorsText() {
        document
          .querySelectorAll(
            "#settingsMenu [data-customisation-translated='1']",
          )
          .forEach((element) => element.refreshCustomisationTranslation?.());
      }

      function customisationControl(label, input, translatedLabel = null) {
        const row = document.createElement("div");
        row.className = "customisation-editor-control";
        if (!input.id)
          input.id = `customisation-control-${++customisationControlId}`;
        const caption = document.createElement("label");
        caption.htmlFor = input.id;
        const updateCaption = () => {
          const value = translatedLabel ? translatedLabel() : label;
          caption.textContent = /[:：]\s*$/.test(value) ? value : `${value}:`;
        };
        if (translatedLabel)
          bindCustomisationTranslation(caption, updateCaption);
        else updateCaption();
        row.append(caption, input);
        return row;
      }

      function customisationTransparencyControl(
        label,
        input,
        output,
        translatedLabel = null,
      ) {
        const row = document.createElement("div");
        row.className =
          "customisation-editor-control customisation-range-control customisation-transparency-control";
        const caption = document.createElement("label");
        caption.htmlFor = input.id;
        const updateCaption = () => {
          const value = translatedLabel ? translatedLabel() : label;
          caption.textContent = /[:：]\s*$/.test(value) ? value : `${value}:`;
        };
        if (translatedLabel)
          bindCustomisationTranslation(caption, updateCaption);
        else updateCaption();
        row.append(caption, input, output);
        return row;
      }

      function parseCustomisationColor(value, fallback = "#ffffff") {
        const raw = String(value || "").trim();
        const hex = raw.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
        if (hex) {
          const compact = hex[1].toLowerCase();
          const expanded =
            compact.length <= 4
              ? [...compact].map((digit) => digit + digit).join("")
              : compact;
          return {
            color: `#${expanded.slice(0, 6)}`,
            valid: true,
            alpha:
              expanded.length === 8
                ? Math.round((parseInt(expanded.slice(6), 16) / 255) * 100)
                : 100,
          };
        }
        const rgb = raw.match(
          /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
        );
        if (rgb) {
          return {
            color: `#${rgb
              .slice(1, 4)
              .map((part) =>
                Math.min(255, Number(part)).toString(16).padStart(2, "0"),
              )
              .join("")}`,
            valid: true,
            alpha:
              rgb[4] === undefined
                ? 100
                : Math.round(Math.min(1, Number(rgb[4])) * 100),
          };
        }
        return { color: fallback, alpha: 100, valid: false };
      }

      function toCustomisationColor(color, alpha) {
        const base = String(color || "#ffffff").slice(0, 7);
        const amount = Math.min(100, Math.max(0, Number(alpha)));
        return amount === 100
          ? base
          : `${base}${Math.round((amount / 100) * 255)
              .toString(16)
              .padStart(2, "0")}`;
      }

      function makeEditorButton(label, className = "") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        if (className) button.className = className;
        return button;
      }

      async function renderThemeCustomisationEditor() {
        const root = document.getElementById("themeCustomisationEditor");
        if (!root || root.dataset.ready === "1" || root.dataset.loading === "1")
          return;
        root.dataset.loading = "1";
        await loadPreferencesCached();
        let payload;
        try {
          payload = await window.api?.listAppThemes?.();
        } catch (error) {
          console.warn("Theme Customisation: could not load themes", error);
        }
        let themes = Array.isArray(payload?.themes)
          ? payload.themes
          : getRegisteredAppThemes();
        const themeEditorText = (key, fallback) =>
          tUi(`settings.themeCustomisation.${key}`, fallback);
        const bindThemeText = (
          element,
          key,
          fallback,
          property = "textContent",
        ) =>
          bindCustomisationTranslation(element, () => {
            element[property] = themeEditorText(key, fallback);
          });
        const groups = [
          {
            title: "Backgrounds & surfaces",
            tokens: [
              ["app-bg", "App background"],
              ["app-surface", "Secondary surface"],
              ["app-panel-bg", "Panels and modal dialogs"],
              ["app-panel-bg-strong", "Raised panels"],
              ["app-card-bg", "Card background"],
              ["app-card-footer-bg", "Card footer"],
              ["app-input-bg", "Input background"],
              ["app-image-bg", "Image fallback"],
              ["app-backdrop", "Window backdrop"],
            ],
          },
          {
            title: "Text & accents",
            tokens: [
              ["app-text", "Primary text"],
              ["app-muted", "Secondary text"],
              ["app-accent", "Primary accent"],
              ["app-accent-2", "Secondary accent"],
              ["app-success", "Success"],
              ["app-warning", "Warning"],
              ["app-danger", "Error / danger"],
              ["app-attention", "Attention"],
              ["app-pink", "Highlight accent"],
            ],
          },
          {
            title: "Controls & states",
            tokens: [
              ["app-border-subtle", "Borders"],
              ["app-hover-bg", "Hover state"],
              ["app-input-bg-focus", "Focused input"],
              ["app-select-bg", "Dropdown background"],
              ["app-select-bg-focus", "Focused dropdown"],
              ["app-select-hover-bg", "Dropdown hover"],
              ["app-select-border", "Dropdown border"],
              ["app-select-border-focus", "Focused dropdown border"],
              ["app-select-text", "Dropdown text"],
              ["app-select-option-bg", "Option background"],
              ["app-select-option-text", "Option text"],
              ["app-select-option-hover-bg", "Option hover"],
              ["app-select-option-selected-bg", "Selected option"],
              ["app-select-option-selected-text", "Selected option text"],
              ["app-select-option-disabled-text", "Disabled option text"],
            ],
          },
        ];
        const radiusTokens = [
          ["app-radius-sm", "Small controls", 0, 24],
          ["app-radius-md", "Buttons and inputs", 0, 32],
          ["app-radius-lg", "Cards", 0, 40],
          ["app-radius-xl", "Large cards", 0, 56],
          ["app-radius-panel", "Panels and modal dialogs", 0, 56],
          ["app-radius-pill", "Rounded controls", 0, 999],
        ];
        const base = document.createElement("select");
        const name = document.createElement("input");
        name.type = "text";
        bindThemeText(name, "namePlaceholder", "Theme name", "placeholder");
        name.maxLength = 80;
        const updateBaseThemes = (nextThemes, selectedId) => {
          themes = Array.isArray(nextThemes) && nextThemes.length
            ? nextThemes
            : getRegisteredAppThemes();
          base.replaceChildren();
          for (const theme of themes) {
            const option = document.createElement("option");
            option.value = theme.id;
            bindCustomisationTranslation(option, () => {
              option.textContent = getAppThemeDisplayName(theme);
            });
            base.appendChild(option);
          }
          if (themes.some((theme) => theme.id === selectedId)) {
            base.value = selectedId;
          }
        };
        updateBaseThemes(themes, getCachedPreferences()?.appTheme);

        const toolbar = document.createElement("div");
        toolbar.className = "customisation-editor-toolbar";
        toolbar.append(
          customisationControl(
            themeEditorText("startFrom", "Start from"),
            base,
            () => themeEditorText("startFrom", "Start from"),
          ),
          customisationControl(
            themeEditorText("name", "Custom theme name"),
            name,
            () => themeEditorText("name", "Custom theme name"),
          ),
        );
        const controls = document.createElement("div");
        controls.className = "theme-editor-controls";
        const preview = document.createElement("div");
        preview.className = "theme-editor-preview";
        preview.innerHTML = `
          <div class="theme-preview-titlebar"><strong>Novium</strong><span>− □ ×</span></div>
          <div class="theme-preview-workspace">
            <nav class="theme-preview-sidebar" aria-hidden="true"><span class="is-active"></span><span></span><span></span></nav>
            <div class="theme-preview-main">
              <strong class="theme-preview-heading"></strong><span class="theme-preview-description"></span>
              <div class="theme-preview-content">
                <article class="theme-preview-card"><div class="theme-preview-art"><span>★</span></div><div class="theme-preview-card-footer"><b></b><small></small></div></article>
                <div class="theme-preview-settings"><strong></strong><div class="theme-preview-actions"><input readonly tabindex="-1"><button type="button" tabindex="-1"></button></div><div class="theme-preview-control-states"><span class="theme-preview-focused-input"></span><span class="theme-preview-hover-select"></span></div><div class="theme-preview-select"><span class="theme-preview-select-current"></span><div class="theme-preview-select-options"><span class="is-selected"></span><span class="is-hovered"></span><span class="is-disabled"></span></div></div></div>
              </div>
              <div class="theme-preview-badges"><i data-token="app-success"></i><i data-token="app-warning"></i><i data-token="app-danger"></i><i data-token="app-attention"></i><i data-token="app-pink"></i></div>
              <div class="theme-preview-modal-stage"><div class="theme-preview-backdrop"></div><div class="theme-preview-modal"><strong></strong><span></span><button type="button"></button></div></div>
            </div>
          </div><em class="theme-preview-live" role="status" aria-live="polite"></em>`;
        const bindPreviewText = (selector, key, fallback) => {
          const element = preview.querySelector(selector);
          if (element) bindThemeText(element, key, fallback);
        };
        const bindPreviewUiText = (selector, key, fallback) => {
          const element = preview.querySelector(selector);
          if (element)
            bindCustomisationTranslation(element, () => {
              element.textContent = tUi(key, fallback);
            });
        };
        bindPreviewUiText(
          ".theme-preview-sidebar .is-active",
          "settings.customisation.tab",
          "Customisation",
        );
        bindPreviewUiText(
          ".theme-preview-sidebar span:nth-child(2)",
          "dashboard.collections.title",
          "Collections",
        );
        bindPreviewUiText(
          ".theme-preview-sidebar span:nth-child(3)",
          "settings-notificationTitle",
          "Notification",
        );
        bindThemeText(
          preview.querySelector(".theme-preview-heading"),
          "previewTitle",
          "Custom theme preview",
        );
        bindThemeText(
          preview.querySelector(".theme-preview-description"),
          "previewDescription",
          "Cards, controls and text use the selected colours.",
        );
        bindThemeText(
          preview.querySelector(".theme-preview-card-footer b"),
          "previewGame",
          "Game title",
        );
        bindCustomisationTranslation(
          preview.querySelector(".theme-preview-card-footer small"),
          () => {
            preview.querySelector(
              ".theme-preview-card-footer small",
            ).textContent =
              `42% ${themeEditorText("previewComplete", "complete")}`;
          },
        );
        bindPreviewUiText(
          ".theme-preview-settings > strong",
          "settings-appThemeTitle",
          "App Theme",
        );
        const themePreviewInput = preview.querySelector(
          ".theme-preview-actions input",
        );
        bindThemeText(
          themePreviewInput,
          "previewInput",
          "Example input",
          "value",
        );
        bindThemeText(
          themePreviewInput,
          "previewInputLabel",
          "Theme preview input",
          "ariaLabel",
        );
        bindThemeText(
          preview.querySelector(".theme-preview-actions button"),
          "previewAction",
          "Primary action",
        );
        bindPreviewText(
          ".theme-preview-focused-input",
          "previewInput",
          "Example input",
        );
        bindPreviewText(
          ".theme-preview-hover-select",
          "startFrom",
          "Start from",
        );
        bindThemeText(
          preview.querySelector(".theme-preview-select-current"),
          "startFrom",
          "Start from",
        );
        bindCustomisationTranslation(preview, () => {
          const selected = getAppThemeDisplayName(
            themes.find((theme) => theme.id === base.value) || themes[0],
          );
          const alternatives = themes.filter(
            (theme) => theme.id !== base.value,
          );
          const options = preview.querySelectorAll(
            ".theme-preview-select-options > span",
          );
          if (options[0]) options[0].textContent = selected;
          if (options[1])
            options[1].textContent = getAppThemeDisplayName(
              alternatives[0] || themes[0],
            );
          if (options[2])
            options[2].textContent = getAppThemeDisplayName(
              alternatives[1] || alternatives[0] || themes[0],
            );
        });
        bindPreviewText(
          ".theme-preview-modal strong",
          "group.cornerShape",
          "Corner shape",
        );
        bindPreviewText(
          ".theme-preview-modal span",
          "previewDescription",
          "Cards, controls and text use the selected colours.",
        );
        bindPreviewText(
          ".theme-preview-modal button",
          "previewAction",
          "Primary action",
        );
        const previewLive = preview.querySelector(".theme-preview-live");
        if (previewLive) bindThemeText(previewLive, "live", "Live");
        preview.querySelectorAll(".theme-preview-badges i").forEach((badge) => {
          bindThemeText(
            badge,
            `token.${badge.dataset.token}`,
            badge.dataset.token,
            "title",
          );
        });
        const status = document.createElement("p");
        status.className = "customisation-editor-status";
        bindCustomisationTranslation(status, () => {
          const key = status.dataset.customisationStatusKey;
          if (key) status.textContent = themeEditorText(key, key);
        });
        const save = makeEditorButton(
          themeEditorText("save", "Save Theme"),
          "settings-action-btn",
        );
        save.classList.add("theme-editor-save");
        bindThemeText(save, "save", "Save Theme");
        const reset = makeEditorButton(themeEditorText("reset", "Reset"));
        reset.classList.add("theme-editor-reset");
        bindThemeText(reset, "reset", "Reset");
        const actions = document.createElement("div");
        actions.className = "customisation-editor-actions";
        actions.append(reset, save);
        root.replaceChildren(toolbar, controls, preview, actions, status);

        const styleResolver = document.createElement("iframe");
        styleResolver.className = "theme-preview-style-resolver";
        styleResolver.tabIndex = -1;
        styleResolver.setAttribute("aria-hidden", "true");
        const styleResolverReady = new Promise((resolve) => {
          styleResolver.addEventListener("load", resolve, { once: true });
          setTimeout(resolve, 2000);
        });
        const stylesheetUrl = new URL("style.css", document.baseURI).href;
        styleResolver.srcdoc = `<!doctype html><html><head><link rel="stylesheet" href="${stylesheetUrl}"></head><body></body></html>`;
        root.appendChild(styleResolver);

        const getTheme = () =>
          themes.find((theme) => theme.id === base.value) || themes[0] || {};
        const getBaseTheme = (theme) =>
          themes.find(
            (candidate) => candidate.id === (theme.base || theme.id),
          ) || theme;
        const colorEditors = new Map();
        const radiusEditors = new Map();
        let draftTokens = {};
        let savePending = false;
        let themeLoading = false;
        let previewVisualTokens = {};
        let previewEffects = {};
        let previewOverlayTokens = {};
        let previewBaseId = "dracula";
        let loadRevision = 0;
        const appliedPreviewProperties = new Set();

        const getBaseStyleValues = async (baseId) => {
          await styleResolverReady;
          let computed = null;
          try {
            const frameRoot = styleResolver.contentDocument?.documentElement;
            if (frameRoot) {
              frameRoot.dataset.theme = baseId;
              frameRoot.dataset.hardwareAcceleration =
                document.documentElement.dataset.hardwareAcceleration || "on";
              computed =
                styleResolver.contentWindow?.getComputedStyle(frameRoot);
            }
          } catch {}
          const values = {};
          for (const token of [
            ...groups.flatMap((group) => group.tokens.map(([name]) => name)),
            ...radiusTokens.map(([name]) => name),
            "app-shadow-control",
            "app-shadow-panel",
            "app-shadow-modal",
          ]) {
            values[token] =
              computed?.getPropertyValue(`--${token}`).trim() || "";
          }
          if (!values["app-radius-md"]) {
            const radius = ["metro", "metro-dark"].includes(baseId)
              ? [0, 0, 0, 0, 0, 0]
              : ["aero", "aero-dark"].includes(baseId)
                ? [4, 6, 8, 10, 12, 999]
                : [4, 6, 10, 12, 14, 999];
            radiusTokens.forEach(([name], index) => {
              values[name] = `${radius[index]}px`;
            });
          }
          return values;
        };

        const applyPreview = () => {
          for (const property of appliedPreviewProperties) {
            preview.style.removeProperty(property);
          }
          appliedPreviewProperties.clear();
          for (const [token, value] of Object.entries({
            ...previewVisualTokens,
            ...draftTokens,
            "app-body-bg":
              previewEffects.bodyBackground || draftTokens["app-bg"],
          })) {
            if (!value) continue;
            const property = `--${token}`;
            preview.style.setProperty(property, value);
            appliedPreviewProperties.add(property);
          }
          preview.dataset.baseTheme = previewBaseId;
          preview.classList.toggle("is-glass", Boolean(previewEffects.glass));
        };

        for (const group of groups) {
          const fieldset = document.createElement("fieldset");
          fieldset.className = "customisation-editor-group";
          const legend = document.createElement("legend");
          bindThemeText(
            legend,
            `group.${group.title.toLowerCase().replace(/[^a-z0-9]+/g, ".")}`,
            group.title,
          );
          fieldset.appendChild(legend);
          const grid = document.createElement("div");
          grid.className = "customisation-color-grid";
          for (const [token, label] of group.tokens) {
            const row = document.createElement("div");
            row.className =
              "customisation-color-control customisation-theme-color-control";
            const picker = document.createElement("input");
            picker.type = "color";
            picker.dataset.token = token;
            picker.id = `theme-color-${token}`;
            const pickerWrap = document.createElement("span");
            pickerWrap.className = "theme-color-picker-wrap";
            const swatch = document.createElement("span");
            swatch.className = "theme-color-current-swatch";
            pickerWrap.append(picker, swatch);
            const labelText = themeEditorText(`token.${token}`, label);
            const caption = document.createElement("label");
            caption.htmlFor = picker.id;
            bindThemeText(caption, `token.${token}`, label);
            const alpha = document.createElement("input");
            alpha.type = "range";
            alpha.min = "0";
            alpha.max = "100";
            alpha.step = "1";
            alpha.id = `theme-alpha-${token}`;
            const alphaOutput = document.createElement("output");
            const alphaControl = customisationTransparencyControl(
              themeEditorText("transparency", "Transparency"),
              alpha,
              alphaOutput,
              () => themeEditorText("transparency", "Transparency"),
            );
            row.append(pickerWrap, caption, alphaControl);
            const updateColor = () => {
              alphaOutput.value = `${alpha.value}%`;
              draftTokens[token] = toCustomisationColor(
                picker.value,
                100 - Number(alpha.value),
              );
              swatch.style.background = draftTokens[token];
              swatch.title = draftTokens[token];
              preview.classList.add("is-live");
              applyPreview();
            };
            picker.addEventListener("input", () => {
              if (alpha.disabled) {
                alpha.disabled = false;
                alpha.value = "0";
              }
              updateColor();
            });
            alpha.addEventListener("input", updateColor);
            colorEditors.set(token, { picker, alpha, alphaOutput, swatch });
            grid.appendChild(row);
          }
          fieldset.appendChild(grid);
          controls.appendChild(fieldset);
        }

        const radiusGroup = document.createElement("fieldset");
        radiusGroup.className = "customisation-editor-group";
        const radiusLegend = document.createElement("legend");
        bindThemeText(radiusLegend, "group.cornerShape", "Corner shape");
        radiusGroup.appendChild(radiusLegend);
        for (const [token, label, min, max] of radiusTokens) {
          const input = document.createElement("input");
          input.type = "range";
          input.min = String(min);
          input.max = String(max);
          input.dataset.defaultMax = String(max);
          input.step = "1";
          const output = document.createElement("output");
          const row = customisationControl(
            themeEditorText(`token.${token}`, label),
            input,
            () => themeEditorText(`token.${token}`, label),
          );
          row.classList.add("customisation-range-control");
          row.appendChild(output);
          input.addEventListener("input", () => {
            draftTokens[token] = `${input.value}px`;
            output.value = `${input.value}px`;
            preview.classList.add("is-live");
            applyPreview();
          });
          radiusEditors.set(token, { input, output });
          radiusGroup.appendChild(row);
        }
        controls.appendChild(radiusGroup);

        const loadTheme = async () => {
          const revision = ++loadRevision;
          themeLoading = true;
          save.disabled = true;
          const theme = getTheme();
          const baseTheme = getBaseTheme(theme);
          const baseId = baseTheme.base || baseTheme.id || "dracula";
          const defaults = await getBaseStyleValues(baseId);
          if (revision !== loadRevision) return;
          draftTokens = {
            ...(baseTheme.tokens || {}),
            ...(theme.tokens || {}),
          };
          for (const [token, editor] of colorEditors) {
            const value = draftTokens[token] || defaults[token] || "#808080";
            const parsed = parseCustomisationColor(value, "#808080");
            editor.picker.value = parsed.color;
            editor.alpha.value = String(100 - parsed.alpha);
            editor.alpha.disabled = !parsed.valid;
            editor.alphaOutput.value = parsed.valid
              ? `${editor.alpha.value}%`
              : "—";
            editor.swatch.style.background = value;
            editor.swatch.title = value;
            draftTokens[token] = value;
          }
          for (const [token, editor] of radiusEditors) {
            const raw = draftTokens[token] || defaults[token] || "0px";
            const value = Math.max(0, Number.parseFloat(raw) || 0);
            if (/^\d+(?:\.\d+)?px$/i.test(raw)) {
              editor.input.max = String(
                Math.max(Number(editor.input.dataset.defaultMax), value),
              );
            } else {
              editor.input.max = editor.input.dataset.defaultMax;
            }
            editor.input.value = String(value);
            editor.output.value = raw;
            draftTokens[token] = /^0(?:\.0+)?$/.test(raw) ? "0px" : raw;
          }
          previewVisualTokens = Object.fromEntries(
            ["app-shadow-control", "app-shadow-panel", "app-shadow-modal"]
              .filter((token) => defaults[token])
              .map((token) => [token, defaults[token]]),
          );
          previewEffects = {
            ...(baseTheme.effects || {}),
            ...(theme.effects || {}),
          };
          previewOverlayTokens = {
            ...(baseTheme.overlayTokens || {}),
            ...(theme.overlayTokens || {}),
          };
          previewBaseId = baseId;
          name.value = `${getAppThemeDisplayName(theme)} ${themeEditorText(
            "customSuffix",
            "Custom",
          )}`;
          name.dataset.autoGeneratedName = name.value;
          preview.classList.remove("is-live");
          preview.refreshCustomisationTranslation?.();
          applyPreview();
          themeLoading = false;
          save.disabled = savePending;
        };
        bindCustomisationTranslation(name, () => {
          if (name.value !== name.dataset.autoGeneratedName) return;
          const generatedName = `${getAppThemeDisplayName(getTheme())} ${themeEditorText("customSuffix", "Custom")}`;
          name.value = generatedName;
          name.dataset.autoGeneratedName = generatedName;
        });
        base.addEventListener("change", () => void loadTheme());
        reset.addEventListener("click", () => void loadTheme());
        void loadTheme();
        save.addEventListener("click", async () => {
          if (savePending || save.disabled) return;
          savePending = true;
          save.disabled = true;
          try {
            const theme = getTheme();
            const result = await window.api?.saveCustomTheme?.({
              name: name.value,
              base: theme.base || theme.id || "dracula",
              tokens: { ...draftTokens },
              overlayTokens: { ...previewOverlayTokens },
              effects: { ...previewEffects },
            });
            if (!result?.ok) {
              status.dataset.customisationStatusKey = result?.error
                ? ""
                : "saveFailed";
              status.textContent = result?.error || "";
              status.refreshCustomisationTranslation?.();
              return;
            }
            registerAppThemePayload(result);
            updateBaseThemes(result.themes, base.value);
            preview.refreshCustomisationTranslation?.();
            await window.api.savePreferences({ appTheme: result.theme.id });
            populateAppThemeSelect(result.theme.id);
            status.dataset.customisationStatusKey = "saved";
            status.refreshCustomisationTranslation?.();
          } catch (error) {
            populateAppThemeSelect(getCachedPreferences()?.appTheme);
            status.dataset.customisationStatusKey = "";
            status.textContent = String(error?.message || error);
          } finally {
            savePending = false;
            save.disabled = themeLoading;
          }
        });
        root.dataset.ready = "1";
        delete root.dataset.loading;
      }
