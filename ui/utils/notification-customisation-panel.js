      async function renderNotificationCustomisationEditor() {
        const root = document.getElementById("notificationCustomisationEditor");
        if (
          !root ||
          root.dataset.exactReady === "1" ||
          root.dataset.exactLoading === "1"
        ) return;
        root.dataset.exactLoading = "1";
        const text = (key, fallback) =>
          tUi(`settings.notificationCustomisation.${key}`, fallback);
        const bindText = (element, key, fallback, property = "textContent") =>
          bindCustomisationTranslation(element, () => {
            element[property] = text(key, fallback);
          });
        const localizedOption = (key, fallback, value) => {
          const option = new Option(text(key, fallback), value);
          return bindText(option, key, fallback);
        };
        let nativeCatalog;
        let sanCatalog;
        let nativeLogos;
        let sanTemplates;
        try {
          [nativeCatalog, sanCatalog, nativeLogos, sanTemplates] =
            await Promise.all([
              window.api?.loadPresets?.(),
              window.api?.loadSanPresets?.(),
              window.api?.loadNativePresetLogos?.(),
              window.api?.loadSanDesignerTemplates?.(),
            ]);
          if (
            !nativeCatalog ||
            !sanCatalog ||
            nativeCatalog?.ok === false ||
            sanCatalog?.ok === false ||
            (Array.isArray(nativeCatalog) && nativeCatalog.length === 0) ||
            !Array.isArray(sanCatalog?.presets)
          ) {
            throw new Error(
              nativeCatalog?.error ||
              sanCatalog?.error ||
              "Preset catalogue is unavailable.",
            );
          }
        } catch (error) {
          delete root.dataset.exactLoading;
          root.textContent = tUi("log.presetsLoadError", "Error loading presets");
          console.error(
            "Notification Customisation catalogue load failed:",
            error,
          );
          return;
        }
        delete root.dataset.exactLoading;
        root.dataset.exactReady = "1";
        const localLogos = Array.isArray(nativeLogos) ? nativeLogos : [];
        const nativeDefaults = Array.isArray(nativeCatalog?.defaultPresets)
          ? nativeCatalog.defaultPresets
          : Array.isArray(nativeCatalog)
            ? nativeCatalog
            : [];
        const nativeUsers = Array.isArray(nativeCatalog?.userPresets)
          ? nativeCatalog.userPresets
          : [];
        const excluded = new Set(["native windows", "game bar notifications"]);
        const sources = [
          ...nativeDefaults.map((name) => ({
            type: "native",
            category: "default",
            name,
          })),
          ...nativeUsers.map((name) => ({
            type: "native",
            category: "users",
            name,
          })),
          ...(Array.isArray(sanCatalog?.presets) ? sanCatalog.presets : []).map(
            (item) => ({
              type: "san",
              id: item.id,
              fileName: item.fileName,
              name: item.displayLabel || item.label || item.fileName,
            }),
          ),
          ...(Array.isArray(sanTemplates) ? sanTemplates : []).map((item) => ({
            type: "san",
            id: item.id,
            name: item.label,
            template: true,
          })),
        ].filter(
          (item) =>
            item.type === "san" ||
            !excluded.has(String(item.name).toLowerCase()),
        );

        const mode = document.createElement("select");
        mode.id = "notificationCustomisationMode";
        [
          ["existing", "Existing preset"],
          ["scratch", "New"],
          ["random", "Random"],
        ].forEach(([value, label]) =>
          mode.add(localizedOption(`mode.${value}`, label, value)),
        );
        const format = document.createElement("select");
        format.id = "notificationCustomisationFormat";
        format.add(
          localizedOption("format.native", "Achievements presets", "native"),
        );
        if (sources.some((source) => source.type === "san")) {
          format.add(localizedOption("format.san", "SAN presets", "san"));
        }
        const base = document.createElement("select");
        base.id = "notificationCustomisationBase";
        const populateSourceOptions = (preferredIndex = -1) => {
          base.replaceChildren();
          sources.forEach((source, index) => {
            if (source.type !== format.value) return;
            if (
              source.type === "san" &&
              Boolean(source.template) !== (mode.value !== "existing")
            )
              return;
            const option = new Option(
              source.type === "native"
                ? `${source.name} · ${text(`category.${source.category}`, source.category === "default" ? "Default" : "User")}`
                : source.name,
              source.type === "san"
                ? `san::${source.id}`
                : `native::${source.category}::${source.name}`,
            );
            if (source.type === "native") {
              bindCustomisationTranslation(option, () => {
                option.textContent = `${source.name} · ${text(`category.${source.category}`, source.category === "default" ? "Default" : "User")}`;
              });
            }
            option.dataset.sourceIndex = String(index);
            base.appendChild(option);
          });
          const preferred = Array.from(base.options).findIndex(
            (option) => Number(option.dataset.sourceIndex) === preferredIndex,
          );
          if (preferred >= 0) base.selectedIndex = preferred;
        };
        populateSourceOptions();
        const name = document.createElement("input");
        name.id = "notificationCustomisationName";
        name.type = "text";
        name.maxLength = 80;
        bindText(name, "namePlaceholder", "Custom preset name", "placeholder");
        const sourceKind = document.createElement("span");
        sourceKind.className = "customisation-source-kind";
        const sourceKindFallbacks = {
          "source.sanTemplate": "SAN-style template · exact preview and test",
          "source.san": "SAN renderer · exact preview",
          "source.native": "Native renderer · exact preview",
          "source.nativeDesigner":
            "Achievements designer preset · exact preview",
          "source.nativeScratch": "New Achievements preset · exact preview",
          "source.nativeOriginal":
            "Original local preset · unchanged until you edit a control",
        };
        bindCustomisationTranslation(sourceKind, () => {
          const key = sourceKind.dataset.translationKey;
          if (key) sourceKind.textContent = text(key, sourceKindFallbacks[key]);
        });
        const toolbar = document.createElement("div");
        toolbar.className = "customisation-editor-toolbar";
        toolbar.append(
          customisationControl(text("format", "Preset format"), format, () =>
            text("format", "Preset format"),
          ),
          customisationControl(text("startMode", "Start mode"), mode, () =>
            text("startMode", "Start mode"),
          ),
          customisationControl(
            text("startFrom", "Start from local preset"),
            base,
            () => text("startFrom", "Start from local preset"),
          ),
          customisationControl(text("name", "Preset name"), name, () =>
            text("name", "Preset name"),
          ),
        );

        const nativeDefaultsDraft = {
          background: "#171a21",
          backgroundMode: "colors",
          backgroundCoverTransparency: 0,
          backgroundBlur: 0,
          background2: "#252b36",
          text: "#ffffff",
          mutedText: "#c8d0dc",
          accent: "#66c0f4",
          width: 450,
          height: 116,
          scale: 100,
          padding: 16,
          gap: 14,
          iconSize: 76,
          iconRadius: 8,
          iconPosition: "left",
          iconOffsetX: 0,
          iconOffsetY: 0,
          imageSource: "original",
          borderWidth: 2,
          radius: 18,
          opacity: 100,
          titleSize: 18,
          detailSize: 13,
          fontWeight: 700,
          textAlign: "left",
          titleCase: "normal",
          descriptionLines: 1,
          shadow: 24,
          gradient: false,
          gradientAngle: 135,
          fontFamily: "Segoe UI",
          displayTime: 8,
          animationSpeed: 100,
          logoMode: "original",
          logoSize: 32,
          logoPosition: "topright",
          logoOffsetX: 0,
          logoOffsetY: 0,
          logoLibrary: "",
          decorationMode: "original",
          decorationSize: 32,
          decorationPosition: "bottomleft",
          decorationOffsetX: 0,
          decorationOffsetY: 0,
          rarityMode: "inherit",
          rarityPosition: "inherit",
          rarityOffsetX: 0,
          rarityOffsetY: 0,
          rarityColor: "#0a0d12",
          rarityTextColor: "#ffffff",
          rarityOpacity: 82,
          showDescription: true,
        };
        const nativeDefinitions = [
          ["colours", "background", "Primary colour", "color"],
          ["colours", "background2", "Secondary colour", "color"],
          ["text", "text", "Title colour", "color"],
          ["text", "mutedText", "Description colour", "color"],
          ["effects", "accent", "Border colour", "color"],
          ["colours", "backgroundImage", "Background image", "asset"],
          [
            "colours",
            "backgroundMode",
            "Background style",
            "select",
            [
              ["Original", "inherit"],
              ["Solid", "colors"],
              ["Gradient", "gradient"],
              ["Local image", "image"],
              ["Game artwork", "gamecover"],
            ],
          ],
          [
            "colours",
            "backgroundCoverTransparency",
            "Cover transparency",
            "range",
            [0, 100, 1, "%"],
          ],
          [
            "colours",
            "backgroundBlur",
            "Background blur",
            "range",
            [0, 200, 1, ""],
          ],
          ["layout", "width", "Width", "range", [280, 900, 5, " px"]],
          ["layout", "height", "Height", "range", [80, 640, 2, " px"]],
          ["layout", "scale", "Preset scale", "range", [10, 300, 1, "%"]],
          ["layout", "padding", "Padding", "range", [0, 48, 1, " px"]],
          ["layout", "gap", "Content gap", "range", [0, 40, 1, " px"]],
          ["layout", "radius", "Corner shape", "range", [0, 80, 1, " px"]],
          ["layout", "borderWidth", "Border width", "range", [0, 12, 1, " px"]],
          ["layout", "opacity", "Opacity", "range", [20, 100, 1, "%"]],
          [
            "layout",
            "animationSpeed",
            "Animation speed",
            "range",
            [50, 200, 5, "%"],
          ],
          ["layout", "displayTime", "Display time", "range", [1, 60, 1, " s"]],
          [
            "image",
            "iconSize",
            "Achievement image size",
            "range",
            [36, 150, 2, " px"],
          ],
          [
            "image",
            "iconRadius",
            "Achievement image corners",
            "range",
            [0, 75, 1, " px"],
          ],
          [
            "image",
            "iconPosition",
            "Achievement image position",
            "select",
            [
              ["Preset default", "inherit"],
              ["Left", "left"],
              ["Right", "right"],
              ["Top centre", "top"],
              ["Hidden", "hidden"],
            ],
          ],
          ["image", "iconOffsetX", "Icon offset X", "range", [-160, 160, 1, " px"]],
          ["image", "iconOffsetY", "Icon offset Y", "range", [-160, 160, 1, " px"]],
          [
            "image",
            "imageSource",
            "Image source",
            "select",
            [
              ["Achievement image", "original"],
              ["Game portrait", "game"],
              ["Custom image", "custom"],
            ],
          ],
          ["image", "achievementImage", "Custom achievement image", "asset"],
          ["image", "logoImage", "Custom logo image", "asset"],
          [
            "image",
            "logoLibrary",
            "Logo from local presets",
            "select",
            [
              ["Keep existing / none", ""],
              ...localLogos.map((logo) => [logo.label, logo.id]),
            ],
          ],
          ["image", "decorationImage", "Decoration image", "asset"],
          [
            "image",
            "logoMode",
            "Logo",
            "select",
            [
              ["Original", "original"],
              ["Custom image", "custom"],
              ["Hidden", "none"],
            ],
          ],
          ["image", "logoSize", "Logo size", "range", [12, 96, 1, " px"]],
          [
            "image",
            "logoPosition",
            "Logo position",
            "select",
            [
              ["Top left", "topleft"],
              ["Top right", "topright"],
              ["Middle left", "middleleft"],
              ["Middle right", "middleright"],
              ["Bottom left", "bottomleft"],
              ["Bottom right", "bottomright"],
            ],
          ],
          [
            "image",
            "logoOffsetX",
            "Logo offset X",
            "range",
            [-160, 160, 1, " px"],
          ],
          [
            "image",
            "logoOffsetY",
            "Logo offset Y",
            "range",
            [-160, 160, 1, " px"],
          ],
          [
            "image",
            "decorationMode",
            "Decoration",
            "select",
            [
              ["Preset default", "original"],
              ["Custom image", "custom"],
              ["Hidden", "off"],
            ],
          ],
          [
            "image",
            "decorationSize",
            "Decoration size",
            "range",
            [12, 96, 1, " px"],
          ],
          [
            "image",
            "decorationPosition",
            "Decoration position",
            "select",
            [
              ["Top left", "topleft"],
              ["Top right", "topright"],
              ["Center up", "topcenter"],
              ["Center down", "bottomcenter"],
              ["Bottom left", "bottomleft"],
              ["Bottom right", "bottomright"],
            ],
          ],
          [
            "image",
            "decorationOffsetX",
            "Decoration offset X",
            "range",
            [-160, 160, 1, " px"],
          ],
          [
            "image",
            "decorationOffsetY",
            "Decoration offset Y",
            "range",
            [-160, 160, 1, " px"],
          ],
          ["text", "titleSize", "Title size", "range", [10, 38, 1, " px"]],
          [
            "text",
            "detailSize",
            "Description size",
            "range",
            [9, 28, 1, " px"],
          ],
          [
            "text",
            "fontWeight",
            "Title weight",
            "select",
            [
              ["Preset default", "inherit"],
              ["Regular", "400"],
              ["Medium", "500"],
              ["Bold", "700"],
              ["Extra bold", "800"],
            ],
          ],
          [
            "text",
            "textAlign",
            "Text alignment",
            "select",
            [
              ["Preset default", "inherit"],
              ["Left", "left"],
              ["Centre", "center"],
              ["Right", "right"],
            ],
          ],
          [
            "text",
            "titleCase",
            "Title casing",
            "select",
            [
              ["Preset default", "inherit"],
              ["Original", "normal"],
              ["Uppercase", "uppercase"],
              ["Lowercase", "lowercase"],
              ["Capitalize", "capitalize"],
            ],
          ],
          [
            "text",
            "descriptionLines",
            "Description lines",
            "range",
            [1, 4, 1, " lines"],
          ],
          ["effects", "shadow", "Shadow strength", "range", [0, 60, 1, " px"]],
          [
            "colours",
            "gradientAngle",
            "Gradient angle",
            "range",
            [0, 360, 5, "°"],
          ],
          [
            "text",
            "fontFamily",
            "Font family",
            "select",
            [
              ["Preset default", "inherit"],
              ["Segoe UI", "Segoe UI"],
              ["Arial", "Arial"],
              ["Georgia", "Georgia"],
              ["Trebuchet MS", "Trebuchet MS"],
              ["Consolas", "Consolas"],
            ],
          ],
          ["text", "showDescription", "Show description", "boolean"],
          ["text", "customFont", "Custom font file", "asset"],
          [
            "rarity",
            "rarityMode",
            "Rarity badge",
            "select",
            [
              ["Preset default", "inherit"],
              ["Off", "off"],
              ["Rare unlocks", "rare"],
              ["When rarity is available", "all"],
            ],
          ],
          [
            "rarity",
            "rarityPosition",
            "Rarity badge position",
            "select",
            [
              ["Original", "inherit"],
              ["Top left", "topleft"],
              ["Top centre", "topcenter"],
              ["Top right", "topright"],
              ["Bottom left", "bottomleft"],
              ["Bottom centre", "bottomcenter"],
              ["Bottom right", "bottomright"],
            ],
          ],
          [
            "rarity",
            "rarityOffsetX",
            "Rarity badge offset X",
            "range",
            [-160, 160, 1, " px"],
          ],
          [
            "rarity",
            "rarityOffsetY",
            "Rarity badge offset Y",
            "range",
            [-160, 160, 1, " px"],
          ],
          ["rarity", "rarityColor", "Rarity badge colour", "coloralpha"],
          ["rarity", "rarityTextColor", "Rarity text colour", "coloralpha"],
        ];
        const sanDefinitions = [
          [
            "background",
            "bgstyle",
            "Background style",
            "select",
            [
              ["Solid", "solid"],
              ["Gradient", "gradient"],
              ["Local Image", "bgimg"],
              ["Game artwork", "gameart"],
            ],
          ],
          ["background", "backgroundImage", "Background image", "asset"],
          ["background", "primarycolor", "Primary colour", "color"],
          ["background", "secondarycolor", "Secondary colour", "color"],
          ["background", "tertiarycolor", "Tertiary colour", "color"],
          [
            "background",
            "gradientangle",
            "Gradient angle",
            "range",
            [0, 360, 1, "°"],
          ],
          ["background", "opacity", "Opacity", "range", [1, 100, 1, "%"]],
          ["background", "brightness", "Brightness", "range", [0, 200, 1, "%"]],
          [
            "background",
            "bgimgbrightness",
            "Image brightness",
            "range",
            [0, 200, 1, "%"],
          ],
          ["background", "blur", "Background blur", "range", [0, 200, 1, ""]],
          [
            "background",
            "bgachicon",
            "Use achievement image as background",
            "boolean",
          ],
          ["background", "mask", "Use image mask", "boolean"],
          ["background", "maskImage", "Mask image", "asset"],
          ["layout", "scale", "Preset scale", "range", [10, 300, 1, "%"]],
          ["layout", "roundness", "Corner shape", "range", [0, 100, 1, "%"]],
          [
            "layout",
            "transition",
            "Animation transition time",
            "range",
            [50, 5000, 25, " ms"],
          ],
          ["layout", "displaytime", "Display time", "range", [1, 60, 1, " s"]],
          [
            "image",
            "iconscale",
            "Achievement image scale",
            "range",
            [1, 300, 1, "%"],
          ],
          [
            "image",
            "iconroundness",
            "Achievement image corners",
            "range",
            [0, 100, 1, "%"],
          ],
          ["image", "logoscale", "Logo scale", "range", [1, 300, 1, "%"]],
          ["image", "iconanim", "Rare icon animation", "boolean"],
          ["image", "iconshadowcolor", "Rare icon shadow colour", "coloralpha"],
          ["image", "iconanimcolor", "Rare icon animation colour", "color"],
          ["image", "platinumImage", "Platinum achievement image", "asset"],
          ["image", "showdecoration", "Show decoration", "boolean"],
          ["image", "decorationshadow", "Decoration shadow", "boolean"],
          [
            "image",
            "decorationscale",
            "Decoration scale",
            "range",
            [1, 300, 1, "%"],
          ],
          [
            "image",
            "decorationpos",
            "Decoration position",
            "range",
            [0, 3, 1, ""],
          ],
          ["image", "showiconborder", "Show image border", "boolean"],
          [
            "image",
            "iconborderpos",
            "Image border layer",
            "select",
            [
              ["Front", "front"],
              ["Back", "back"],
            ],
          ],
          [
            "image",
            "iconborderscale",
            "Image border scale",
            "range",
            [1, 300, 1, "%"],
          ],
          [
            "image",
            "iconborderx",
            "Image border X",
            "range",
            [-5, 5, 0.5, " px"],
          ],
          [
            "image",
            "iconbordery",
            "Image border Y",
            "range",
            [-5, 5, 0.5, " px"],
          ],
          ["image", "usegameicon", "Use game image", "boolean"],
          ["image", "gameIconImage", "Custom game icon", "asset"],
          [
            "image",
            "usecustomimgicon",
            "Use custom achievement image",
            "boolean",
          ],
          ["image", "replacelogo", "Replace logo with decoration", "boolean"],
          ["image", "logoImage", "Logo image", "asset"],
          ["image", "decorationImage", "Decoration image", "asset"],
          ["image", "iconBorderImage", "Image border artwork", "asset"],
          ["image", "iconborderrarity", "Use rarity for image border", "boolean"],
          ["image", "iconBorderBronzeImage", "Bronze image border", "asset"],
          ["image", "iconBorderSilverImage", "Silver image border", "asset"],
          ["image", "achievementImage", "Custom achievement image", "asset"],
          [
            "text",
            "elementsLayout",
            "Text rows",
            "select",
            [
              ["Unlock · Title · Description", "unlockmsg,title,desc"],
              ["Title · Description", "title,desc"],
              ["Unlock · Title", "unlockmsg,title"],
              ["Unlock · Description", "unlockmsg,desc"],
              ["Title only", "title"],
              ["Title · Unlock · Description", "title,unlockmsg,desc"],
            ],
          ],
          ["text", "customtext", "Unlock message", "text"],
          ["text", "usegametitle", "Use game title as unlock text", "boolean"],
          ["text", "usecustomtext", "Use custom notification text", "boolean"],
          ["text", "customtextunlockmsg", "Custom unlock message", "text"],
          ["text", "customtexttitle", "Custom title", "text"],
          ["text", "customtextdesc", "Custom description", "text"],
          [
            "text",
            "usegametitleunlockmsg",
            "Game title in unlock message",
            "boolean",
          ],
          ["text", "usegametitletitle", "Game title in title", "boolean"],
          ["text", "usegametitledesc", "Game title in description", "boolean"],
          [
            "text",
            "fontfamily",
            "Font family",
            "select",
            [
              ["Preset default", "Preset default"],
              ["Titillium Web", "Titillium Web"],
              ["Roboto", "Roboto"],
              ["Noto Sans", "Noto Sans"],
              ["Open Sans", "Open Sans"],
              ["JetBrains Mono", "JetBrains Mono"],
              ["VT323", "VT323"],
            ],
          ],
          ["text", "fontcolor", "Text colour", "color"],
          ["text", "customFont", "Custom font file", "asset"],
          ["text", "fontsize", "Text size", "range", [25, 300, 1, "%"]],
          ["text", "usecustomfontsizes", "Separate text sizes", "boolean"],
          [
            "text",
            "unlockmsgfontsize",
            "Unlock text size",
            "range",
            [25, 300, 1, "%"],
          ],
          ["text", "titlefontsize", "Title size", "range", [25, 300, 1, "%"]],
          [
            "text",
            "descfontsize",
            "Description size",
            "range",
            [25, 300, 1, "%"],
          ],
          ["text", "usecustomfontcolors", "Separate text colours", "boolean"],
          ["text", "unlockmsgfontcolor", "Unlock text colour", "color"],
          ["text", "titlefontcolor", "Title colour", "color"],
          ["text", "descfontcolor", "Description colour", "color"],
          [
            "text",
            "textvspace",
            "Text vertical spacing",
            "range",
            [-100, 100, 1, ""],
          ],
          ["effects", "useoutline", "Enable border", "boolean"],
          ["effects", "outlinecolor", "Border colour", "color"],
          ["effects", "outlinewidth", "Border width", "range", [0, 100, 1, ""]],
          ["effects", "glow", "Enable glow", "boolean"],
          ["effects", "glowcolor", "Glow colour", "color"],
          ["effects", "glowsize", "Glow size", "range", [0, 300, 1, ""]],
          [
            "effects",
            "glowanim",
            "Glow animation",
            "select",
            [
              ["Off", "off"],
              ["Pulse", "pulse"],
              ["Double", "double"],
              ["Focus", "focus"],
              ["Orbit", "orbit"],
              ["Fluorescent", "fluorescent"],
              ["Rainbow", "rainbow"],
            ],
          ],
          ["effects", "fontshadow", "Text shadow", "boolean"],
          ["effects", "fontshadowcolor", "Text shadow colour", "color"],
          [
            "effects",
            "fontshadowx",
            "Text shadow X",
            "range",
            [-100, 100, 1, ""],
          ],
          [
            "effects",
            "fontshadowy",
            "Text shadow Y",
            "range",
            [-100, 100, 1, ""],
          ],
          [
            "rarity",
            "showpercent",
            "Rarity percentage in text",
            "select",
            [
              ["Off", "off"],
              ["Rare unlocks", "rare"],
              ["When rarity is available", "all"],
            ],
          ],
          [
            "rarity",
            "usepercent",
            "Use percentage instead of XP / G",
            "boolean",
          ],
          ["rarity", "glowrarity", "Use rarity for glow colour", "boolean"],
          ["rarity", "glowcolorbronze", "Bronze glow colour", "color"],
          ["rarity", "glowcolorsilver", "Silver glow colour", "color"],
          ["rarity", "glowcolorgold", "Gold glow colour", "color"],
          ["rarity", "percentbadge", "Show rarity badge", "boolean"],
          ["rarity", "percentbadgeimg", "Use rarity badge artwork", "boolean"],
          ["rarity", "rarityBronzeImage", "Bronze badge image", "asset"],
          ["rarity", "raritySilverImage", "Silver badge image", "asset"],
          ["rarity", "rarityGoldImage", "Gold badge image", "asset"],
          ["rarity", "percentbadgecolor", "Badge colour", "color"],
          ["rarity", "percentbadgefontcolor", "Badge text colour", "color"],
          [
            "rarity",
            "percentbadgefontsize",
            "Badge size",
            "range",
            [25, 300, 1, "%"],
          ],
          [
            "rarity",
            "percentbadgepos",
            "Badge position",
            "select",
            [
              ["Top left", "topleft"],
              ["Top centre", "topcenter"],
              ["Top right", "topright"],
              ["Bottom left", "bottomleft"],
              ["Bottom centre", "bottomcenter"],
              ["Bottom right", "bottomright"],
              ["Left", "left"],
              ["Centre", "center"],
              ["Right", "right"],
            ],
          ],
          ["rarity", "percentpos", "Rarity text row", "range", [0, 3, 1, ""]],
          [
            "rarity",
            "hiddeniconpos",
            "Hidden icon row",
            "range",
            [0, 4, 1, ""],
          ],
          [
            "rarity",
            "percentbadgeroundness",
            "Badge corners",
            "range",
            [0, 100, 1, "%"],
          ],
          ["rarity", "percentbadgex", "Badge X", "range", [-50, 50, 1, " px"]],
          ["rarity", "percentbadgey", "Badge Y", "range", [-50, 50, 1, " px"]],
        ];
        const sanControlDefaults = {
          bgstyle: "solid",
          primarycolor: "#203e7a",
          secondarycolor: "#0c2a66",
          tertiarycolor: "#ffffff",
          gradientangle: 90,
          opacity: 100,
          brightness: 100,
          bgimgbrightness: 100,
          blur: 0,
          bgachicon: false,
          bgonly: false,
          mask: false,
          scale: 100,
          roundness: 0,
          transition: 150,
          displaytime: 8,
          iconscale: 100,
          iconroundness: 0,
          logoscale: 100,
          decorationscale: 100,
          decorationpos: 0,
          showdecoration: false,
          decorationshadow: true,
          iconanim: true,
          iconshadowcolor: "#ffb84e99",
          iconanimcolor: "#ffb84e",
          iconanimrarity: false,
          iconanimcolorbronze: "#cd7f32",
          iconanimcolorsilver: "#c0c0c0",
          iconanimcolorgold: "#ffd700",
          iconshadowcolorbronze: "#cd7f3299",
          iconshadowcolorsilver: "#c0c0c099",
          iconshadowcolorgold: "#ffd70099",
          iconborderrarity: false,
          glowrarity: false,
          glowcolorbronze: "#cd7f32",
          glowcolorsilver: "#c0c0c0",
          glowcolorgold: "#ffd700",
          showiconborder: false,
          iconborderpos: "front",
          iconborderscale: 100,
          iconborderx: 0,
          iconbordery: 0,
          usegameicon: false,
          usecustomimgicon: false,
          replacelogo: false,
          customtext: "",
          usegametitle: false,
          usecustomtext: false,
          customtextunlockmsg: "",
          customtexttitle: "",
          customtextdesc: "",
          usegametitleunlockmsg: false,
          usegametitletitle: false,
          usegametitledesc: false,
          fontfamily: "Preset default",
          fontcolor: "#ffffff",
          fontsize: 100,
          usecustomfontsizes: false,
          unlockmsgfontsize: 100,
          titlefontsize: 100,
          descfontsize: 100,
          usecustomfontcolors: false,
          textvspace: 0,
          useoutline: false,
          outline: "solid",
          outlinecolor: "#8a2be2",
          outlinewidth: 50,
          glow: false,
          glowcolor: "#8a2be2",
          glowsize: 50,
          glowanim: "off",
          glowspeed: 50,
          glowx: 0,
          glowy: 0,
          fontoutline: false,
          fontoutlinecolor: "#000000",
          fontoutlinescale: 1,
          fontshadow: false,
          fontshadowcolor: "#000000",
          fontshadowscale: 1,
          fontshadowx: 0,
          fontshadowy: 0,
          showpercent: "rare",
          rarethreshold: 10,
          usepercent: false,
          percentbadge: false,
          percentbadgeimg: false,
          percentbadgecolor: "#203e7a",
          percentbadgefontcolor: "#ffffff",
          percentbadgefontsize: 100,
          percentbadgepos: "bottomcenter",
          percentpos: 0,
          hiddeniconpos: 0,
          percentbadgeroundness: 50,
          percentbadgex: 0,
          percentbadgey: 0,
        };

        const editor = document.createElement("div");
        editor.className = "notification-editor-controls";
        const sharedEffects = sanDefinitions.filter(
          ([group, key]) =>
            group === "effects" &&
            !["outlinecolor", "outlinewidth"].includes(key),
        );
        nativeDefinitions.push(...sharedEffects);
        Object.assign(nativeDefaultsDraft, {
          useoutline: true,
          glow: false,
          glowcolor: "#8a2be2",
          glowsize: 50,
          glowanim: "off",
          fontshadow: false,
          fontshadowcolor: "#000000",
          fontshadowx: 0,
          fontshadowy: 0,
        });
        const controls = new Map();
        let refreshSanPreviewOptions = null;
        const previewShell = document.createElement("div");
        previewShell.className = "notification-editor-preview-shell";
        const previewTitle = document.createElement("strong");
        bindText(previewTitle, "preview", "Live notification preview");
        const previewState = document.createElement("select");
        previewState.id = "notificationCustomisationPreviewState";
        previewState.add(
          localizedOption("state.normal", "Normal unlock", "normal"),
        );
        previewState.add(localizedOption("state.rare", "Rare unlock", "rare"));
        previewState.add(
          localizedOption("state.platinum", "Platinum", "platinum"),
        );
        const previewStyleRow = document.createElement("div");
        previewStyleRow.className = "notification-preview-style-row";
        const previewStyleLabel = document.createElement("label");
        previewStyleLabel.htmlFor = previewState.id;
        bindText(previewStyleLabel, "presetStyle", "Preset style:");
        previewStyleRow.append(previewStyleLabel, previewState);
        const previewViewport = document.createElement("div");
        previewViewport.className =
          "notification-editor-preview-viewport exact-preset-preview-viewport";
        const previewImage = document.createElement("img");
        previewImage.id = "notificationCustomisationPreviewImage";
        previewImage.className = "exact-preset-preview-image";
        bindText(previewImage, "preview", "Live notification preview", "alt");
        const previewBusy = document.createElement("span");
        const previewStatus = document.createElement("div");
        previewStatus.className = "notification-preview-status";
        previewBusy.dataset.translationKey = "rendering";
        bindCustomisationTranslation(previewBusy, () => {
          const key = previewBusy.dataset.translationKey;
          if (key)
            previewBusy.textContent = text(
              key,
              key === "rendering"
                ? "Rendering real preset…"
                : "Preview could not be rendered.",
            );
        });
        previewViewport.append(previewImage);
        previewStatus.append(previewBusy);
        let playbackState = "playing";
        const replayPreview = makeEditorButton(
          text("replay", "Replay animation"),
        );
        replayPreview.className = "notification-preview-replay";
        bindText(replayPreview, "replay", "Replay animation");
        const stopPreview = makeEditorButton(
          text("stopAnimation", "Stop animation"),
        );
        stopPreview.className = "notification-preview-stop";
        bindCustomisationTranslation(stopPreview, () => {
          stopPreview.textContent =
            playbackState === "paused"
              ? text("resumeAnimation", "Resume animation")
              : text("stopAnimation", "Stop animation");
        });
        const playbackActions = document.createElement("div");
        playbackActions.className = "notification-preview-actions";
        playbackActions.append(stopPreview, replayPreview);
        previewShell.append(
          previewTitle,
          previewStyleRow,
          sourceKind,
          previewViewport,
          previewStatus,
          playbackActions,
        );
        const test = makeEditorButton(text("test", "Test Preset"));
        test.id = "notificationCustomisationTestPreset";
        test.classList.add("notification-preview-test");
        bindText(test, "test", "Test Preset");
        const reset = makeEditorButton(text("reset", "Reset Preset"));
        reset.id = "notificationCustomisationResetPreset";
        reset.classList.add("notification-preview-reset");
        reset.disabled = true;
        bindText(reset, "reset", "Reset Preset");
        const reroll = makeEditorButton(
          text("reroll", "Generate another random preset"),
        );
        reroll.id = "notificationCustomisationReroll";
        reroll.classList.add("notification-preview-reroll");
        bindText(reroll, "reroll", "Generate another random preset");
        const save = makeEditorButton(
          text("save", "Save Preset"),
          "settings-action-btn",
        );
        save.dataset.customisationActionKey = "save";
        bindCustomisationTranslation(save, () => {
          const updating = save.dataset.customisationActionKey === "update";
          save.textContent = updating
            ? text("update", "Update Preset")
            : text("save", "Save Preset");
        });
        save.classList.add("notification-preview-save");
        const testActions = document.createElement("div");
        testActions.className = "notification-preview-test-actions";
        testActions.append(reset, test);
        const presetActions = document.createElement("div");
        presetActions.className = "notification-preview-preset-actions";
        presetActions.append(reroll, testActions, save);
        previewShell.append(presetActions);
        const status = document.createElement("p");
        status.className = "customisation-editor-status";
        bindCustomisationTranslation(status, () => {
          const key = status.dataset.customisationStatusKey;
          if (key)
            status.textContent = text(
              key,
              status.dataset.customisationStatusFallback || "",
            );
        });
        const showStatus = (key, fallback, error = "") => {
          status.dataset.customisationStatusKey = error ? "" : key;
          status.dataset.customisationStatusFallback = fallback;
          status.textContent = error;
          status.refreshCustomisationTranslation?.();
        };
        root.replaceChildren(toolbar, previewShell, editor, status);
        const notificationScrollPanel = root.closest(".tab-content");
        let refreshLivePreviewPlacement = null;
        const updateStickyPreviewOffset = () => {
          const toolbarHeight = toolbar.getBoundingClientRect().height;
          const previewHeight = previewShell.getBoundingClientRect().height;
          const availableHeight = notificationScrollPanel?.clientHeight || 0;
          if (!availableHeight || !toolbarHeight || !previewHeight) return;
          const stickyStackHeight = Math.ceil(toolbarHeight + previewHeight + 20);
          const minimumControlsHeight = Math.min(
            220,
            Math.max(140, availableHeight * 0.35),
          );
          const disableSticky = availableHeight - stickyStackHeight < minimumControlsHeight;
          root.classList.toggle("is-sticky-disabled", disableSticky);
          root.style.setProperty(
            "--notification-toolbar-height",
            `${toolbarHeight + 8}px`,
          );
          notificationScrollPanel.style.setProperty(
            "--notification-sticky-stack-height",
            disableSticky ? "0px" : `${stickyStackHeight}px`,
          );
          refreshLivePreviewPlacement?.();
        };
        try { window.__notificationStickyResizeObserver?.disconnect(); } catch {}
        const stickyPreviewResizeObserver = new ResizeObserver(updateStickyPreviewOffset);
        stickyPreviewResizeObserver.observe(toolbar);
        stickyPreviewResizeObserver.observe(previewShell);
        if (notificationScrollPanel) stickyPreviewResizeObserver.observe(notificationScrollPanel);
        window.__notificationStickyResizeObserver = stickyPreviewResizeObserver;
        updateStickyPreviewOffset();

        let activeSource = null;
        let activeNativeManifest = null;
        let activeNativeDimensionProfile = null;
        let activeNativeImageCapabilities = null;
        let activeSanCapabilities = null;
        let activeSanValues = null;
        let activeKind = "native";
        let renderTimer = null;
        let renderSequence = 0;
        let applying = false;
        let nativeChangedFields = new Set();
        let sanChangedFields = new Set();
        let sanAssetChanges = new Map();
        let sourceReady = false;
        let saveInFlight = false;
        let exactPreviewInFlight = false;
        let exactPreviewPending = false;
        const getSelectedSource = () => {
          const option = base.selectedOptions?.[0];
          if (!option) return null;
          return sources[Number(option.dataset.sourceIndex)] || null;
        };
        const readDraft = () => {
          const draft = {};
          controls.forEach((control, key) => {
            if (control.type === "asset") return;
            draft[key] =
              control.type === "boolean"
                ? control.input.checked
                : control.type === "range"
                  ? Number(control.input.value)
                  : control.type === "coloralpha"
                    ? toCustomisationColor(
                        control.input.value,
                        100 - Number(control.alpha.value),
                      )
                    : control.input.value;
          });
          if (
            activeKind === "native" &&
            typeof draft.backgroundMode === "string"
          ) {
            if (draft.backgroundMode === "gradient") {
              draft.backgroundMode = "colors";
              draft.gradient = true;
            } else {
              draft.gradient = false;
            }
          }
          return activeKind === "san" ? window.AchievementsSanEditor.toSanValues(draft) : draft;
        };
        const buildControls = (definitions, values = {}) => {
          applying = true;
          controls.clear();
          editor.replaceChildren();
          const setEditorField = (key, value) => {
            if (activeKind === "san" && ["usegameicon", "usecustomimgicon"].includes(key)) {
              const source = controls.get("imageSource");
              const choice = key === "usegameicon" ? "game" : "custom";
              if (value || source?.input.value === choice) setEditorField("imageSource", value ? choice : "original");
              return;
            }
            if (activeKind === "san" && window.AchievementsSanEditor.modeFields[key] && typeof value === "boolean")
              value = window.AchievementsSanEditor.modeFields[key][value ? 1 : 0];
            const control = controls.get(key);
            if (!control) return;
            if (control.type === "boolean") control.input.checked = value === true;
            else control.input.value = String(value);
            if (control.output)
              control.output.value = `${control.input.value}${control.suffix}`;
            if (activeKind === "native") nativeChangedFields.add(key);
            else sanChangedFields.add(key);
          };
          const ensureNativeContentFits = (changedKey) => {
            if (
              activeKind !== "native" ||
              ![
                "padding", "iconSize", "width", "height", "titleSize",
                "detailSize", "descriptionLines", "gap", "borderWidth",
                "showDescription", "iconPosition",
              ].includes(changedKey) ||
              !controls.has("width") || !controls.has("height")
            ) return;
            const number = (key, fallback = 0) =>
              Number(controls.get(key)?.input.value) || fallback;
            if (activeNativeDimensionProfile) {
              const values = Object.fromEntries(Array.from(controls, ([key, control]) =>
                [key, control.type === "boolean" ? control.input.checked : control.input.value]));
              const size = window.AchievementsNativeDimensions.resolveSize(
                activeNativeDimensionProfile, number("width"), number("height"),
                values, Array.from(nativeChangedFields));
              if (number("width") < size.width) setEditorField("width", Math.ceil(size.width));
              if (number("height") < size.height) setEditorField("height", Math.ceil(size.height));
              return;
            }
            if (!controls.has("iconSize") || !controls.has("padding")) return;
            const padding = number("padding");
            const iconSize = number("iconSize");
            const gap = number("gap");
            const borderWidth = number("borderWidth");
            const titleSize = number("titleSize");
            const detailSize = number("detailSize");
            const descriptionLines = number("descriptionLines", 1);
            const showDescription = controls.get("showDescription")?.input.checked !== false;
            const iconPosition = controls.get("iconPosition")?.input.value;
            const iconAboveText = iconPosition === "top";
            const layoutIconSize = iconPosition === "hidden" ? 0 : iconSize;
            const textHeight = Math.ceil(
              titleSize * 1.35 +
              (showDescription
                ? detailSize * 1.45 * Math.max(2, descriptionLines) + gap
                : 0),
            );
            const contentHeight = iconAboveText
              ? layoutIconSize + (layoutIconSize ? gap : 0) + textHeight
              : Math.max(layoutIconSize, textHeight);
            const textWidth = Math.max(140, titleSize * 6);
            const contentWidth = iconAboveText
              ? Math.max(layoutIconSize, textWidth)
              : layoutIconSize + (layoutIconSize ? gap : 0) + textWidth;
            const minimumHeight = Math.min(
              640,
              Math.ceil(contentHeight + padding * 2 + borderWidth * 2 + 4),
            );
            const minimumWidth = Math.min(
              900,
              Math.ceil(contentWidth + padding * 2 + borderWidth * 2 + 4),
            );
            const roundToControlStep = (key, value) => {
              const input = controls.get(key).input;
              const step = Number(input.step) || 1;
              const origin = Number(input.min) || 0;
              return Math.min(
                Number(input.max) || value,
                origin + Math.ceil((value - origin) / step) * step,
              );
            };
            if (number("height") < minimumHeight)
              setEditorField("height", roundToControlStep("height", minimumHeight));
            if (number("width") < minimumWidth)
              setEditorField("width", roundToControlStep("width", minimumWidth));
          };
          const sharedOptionKeys = {
            "decorationImageMode:single": "option.sanMode.singleImage",
            "decorationImageMode:rarity": "option.sanMode.rarity",
            "iconanimrarity:single": "option.sanMode.singleColour",
            "glowrarity:single": "option.sanMode.singleColour",
            "iconborderrarity:single": "option.sanMode.singleImage",
            "bgstyle:achievement": "option.imageSource.Achievement image",
            "imageSource:original": "option.imageSource.Achievement image",
            "imageSource:game": "option.imageSource.Game portrait",
            "imageSource:custom": "option.logoMode.Custom image",
            "pointsDisplay:off": "option.showpercent.Off",
            "pointsDisplay:percentage": "option.pointsDisplay.Rarity percentage",
            "pointsDisplay:points": "option.pointsDisplay.SAN points (XP/G)",
            "backgroundMode:inherit": "option.logoMode.Original",
            "rarityPosition:inherit": "option.logoMode.Original",
            "iconPosition:inherit": "option.rarityMode.Preset default",
            "iconPosition:top": "option.rarityPosition.Top centre",
            "fontWeight:inherit": "option.rarityMode.Preset default",
            "textAlign:inherit": "option.rarityMode.Preset default",
            "titleCase:inherit": "option.rarityMode.Preset default",
            "fontFamily:inherit": "option.rarityMode.Preset default",
            "percentbadgepos:left": "option.iconPosition.Left",
            "percentbadgepos:center": "option.textAlign.Centre",
            "percentbadgepos:right": "option.iconPosition.Right",
          };
          const groups = new Map();
          const groupFor = (group) => {
            if (groups.has(group)) return groups.get(group);
            const details = document.createElement("details");
            details.className = "notification-editor-group";
            details.open = groups.size < 2;
            const summary = document.createElement("summary");
            const groupFallback = group[0].toUpperCase() + group.slice(1);
            bindText(summary, group === "logo" ? "field.logoMode" : group === "decoration" ? "field.decorationMode" : `group.${window.AchievementsNotificationEditor.groupAliases[group] || group}`, groupFallback);
            const grid = document.createElement("div");
            grid.className = "customisation-editor-grid";
            details.append(summary, grid);
            editor.appendChild(details);
            groups.set(group, grid);
            return grid;
          };
          const orderedDefinitions = activeKind === "native"
            ? window.AchievementsNotificationEditor.buildNativeDefinitions(definitions)
            : window.AchievementsSanEditor.buildDefinitions(definitions);
          orderedDefinitions.forEach(
            ([group, key, label, type, options = []]) => {
              const input = document.createElement(
                type === "select" ? "select" : "input",
              );
              input.dataset.field = key;
              if (activeKind === "native" && /^(icon|logo|decoration|rarity)Offset[XY]$/.test(key)) {
                const limit = Math.max(160, Number(values[key.endsWith("X") ? "width" : "height"]) || 0, Math.abs(Number(values[key]) || 0));
                options = [-limit, limit, 1, " px"];
              }
              if (type === "select") {
                options.forEach(([optionLabel, value]) =>
                  input.add(
                    localizedOption(
                      sharedOptionKeys[`${key}:${value}`] ||
                        (["unlockSource", "titleSource", "descriptionSource"].includes(key)
                          ? `option.textSource.${value}`
                          : activeKind === "san" && window.AchievementsSanEditor.modeFields[key]
                            ? `option.sanMode.${value}` : `option.${key}.${optionLabel}`),
                      optionLabel,
                      value,
                    ),
                  ),
                );
                if (
                  key === "elementsLayout" &&
                  values[key] &&
                  !options.some(([, value]) => value === values[key])
                ) {
                  const originalLayout = String(values[key]);
                  const originalOption = new Option("", originalLayout);
                  bindCustomisationTranslation(originalOption, () => {
                    const translatedRows = text(
                      "option.elementsLayout.Unlock · Title · Description",
                      "Unlock · Title · Description",
                    ).split(/[·・]/).map((part) => part.trim());
                    const [unlock, title, desc] = translatedRows.length === 3
                      ? translatedRows : ["Unlock", "Title", "Description"];
                    const layoutLabels = { unlockmsg: unlock, title, desc };
                    originalOption.textContent = originalLayout.split(",")
                      .map((item) => layoutLabels[item] || item)
                      .join(" · ");
                  });
                  input.add(originalOption);
                }
              } else
                input.type =
                  type === "boolean"
                    ? "checkbox"
                    : type === "asset"
                      ? "text"
                      : type === "coloralpha"
                        ? "color"
                        : type;
              const labelKey =
                window.AchievementsNotificationEditor.labelAliases[key] ||
                (activeKind === "san" ? window.AchievementsSanEditor.labelAliases[key] : "") ||
                {
                  accent: "borderColour",
                  outlinecolor: "borderColour",
                  useoutline: "borderEnabled",
                  outlinewidth: "borderWidth",
                  transition: "animationTransition",
                  usepercent: "percentageInsteadOfPoints",
                }[key] || key;
              const translatedFieldLabel = () => {
                if (activeKind === "san") {
                  const decorationTier = /^decoration(Bronze|Silver|Gold)Image$/.exec(key);
                  if (decorationTier) return `${tUi(`trophyTier.${decorationTier[1].toLowerCase()}`, decorationTier[1])} · ${text("field.decorationImage", label)}`;
                  const tierColour = /^(iconanimcolor|iconshadowcolor)(bronze|silver|gold)$/.exec(key);
                  if (tierColour) {
                    const colourKey = tierColour[1] === "iconanimcolor" ? "sanIconAnimationColour" : "sanIconShadowColour";
                    return `${tUi(`trophyTier.${tierColour[2]}`, tierColour[2])} · ${text(`field.${colourKey}`, label)}`;
                  }
                }
                const value = text(`field.${labelKey}`, label);
                if (activeKind === "san") {
                  const physicalRows = {
                    unlockmsgfontsize: "unlockmsg", unlockmsgfontcolor: "unlockmsg",
                    titlefontsize: "title", titlefontcolor: "title",
                    descfontsize: "desc", descfontcolor: "desc",
                  };
                  const elementId = physicalRows[key];
                  if (elementId) {
                    const row = window.AchievementsSanCapabilities.getTextRows(
                      activeSanCapabilities?.key, { ...activeSanValues, ...readDraft() },
                    ).find((item) => item.elementId === elementId);
                    const names = text("option.elementsLayout.Unlock · Title · Description", "Unlock · Title · Description")
                      .split(/[·・]/).map((item) => item.trim());
                    const content = { unlockmsg: names[0], title: names[1], desc: names[2] }[row?.content];
                    const rowName = text("row.label", "Row {row} — {text}")
                      .replace("{row}", row?.position || 1)
                      .replace("{text}", content || text("row.none", "None"));
                    return `${rowName} · ${text(key.endsWith("fontsize") ? "field.fontsize" : "field.fontcolor", key.endsWith("fontsize") ? "Text size" : "Text colour")}`;
                  }
                }
                return activeKind === "san" && key === "iconBorderImage" &&
                  controls.get("iconborderrarity")?.input.value === "rarity"
                  ? `${tUi("trophyTier.gold", "Gold")} · ${value}` : value;
              };
              const fieldLabel = translatedFieldLabel();
              const row = customisationControl(fieldLabel, input, translatedFieldLabel);
              const hasAlpha = type === "color" || type === "coloralpha";
              {
                const hint = document.createElement("small");
                hint.className = "customisation-control-hint san-control-hint";
                hint.id = `${input.id}-hint`;
                input.setAttribute("aria-describedby", hint.id);
                bindCustomisationTranslation(hint, () => {
                  const reason = row.dataset.unavailableReason || "";
                  const parent = reason.includes(":") ? reason.split(":")[1] : row.dataset.dependencies?.split(",")[0] || "";
                  const parentKey = window.AchievementsNotificationEditor.labelAliases[parent] ||
                    (activeKind === "san" ? window.AchievementsSanEditor.labelAliases[parent] : "") || parent;
                  const parentName = controls.get(parent)?.row.querySelector("label")?.textContent?.replace(/[:：]\s*$/, "") || text(`field.${parentKey}`, parent);
                  let message = "";
                  if (reason.startsWith("requires:") && controls.get(parent)?.type !== "select") message = text("help.enable", "Enable {option} first.").replace("{option}", parentName);
                  else if (reason.startsWith("overridden-by:")) message = text("help.controlled", "Controlled by {option}.").replace("{option}", parentName);
                  else if (reason.startsWith("requires:") || reason.startsWith("requires-value:") || reason.startsWith("requires-choice:")) message = text("help.source", "Choose a matching option in {option}.").replace("{option}", parentName);
                  else if (reason === "notification-type" && activeKind === "san" && key === "rarethreshold") message = text("help.rareThresholdStyle", "Select Rare in Preset Style to edit this threshold.");
                  else if (reason === "notification-type" && activeKind === "san" && (key === "iconanimrarity" || /^icon(?:anim|shadow)color(?:bronze|silver|gold)$/.test(key))) message = text("help.rareIconColourStyle", "Select Rare in Preset Style to use colours by rarity. Platinum keeps its fixed colours.");
                  else if (reason === "notification-type") message = text("help.previewType", "Select a matching notification type in Preview.");
                  else if (reason === "requires-logo-replacement") message = text("help.enable", "Enable {option} first.").replace("{option}", text("field.replacelogo", "Replace logo with decoration"));
                  else if (reason) message = text("help.unsupported", "Not supported by this preset.");
                  else if (activeKind === "san" && key === "glowspeed") message = text("help.glowspeed", "Lower values animate faster; higher values animate slower.");
                  else if (activeKind === "san" && ["glowx", "glowy"].includes(key)) message = text("help.glowOffset", "10 units equal 1 pixel at 100% notification scale.");
                  else if (activeKind === "san" && key === "bgonly") message = text("help.bgonly", "Keeps text and images opaque while changing background opacity.");
                  else if (key === "pointsDisplay") {
                    const placement = text("help.pointsPlacement", "Position follows the preset: Epic uses its XP area; Xbox/GFWL use a text prefix.");
                    message = `${text("help.points", "SAN points are calculated from rarity, not the game's actual XP/G.")} ${placement}`;
                  }
                  else if (activeKind === "san" && key === "showpercent") message = text("help.percentagePlacement", "Adds the rarity percentage at the end of the selected text row, separately from {option}.").replace("{option}", text("field.pointsDisplay", "Points display"));
                  else if (activeKind === "san" && key === "rarethreshold") message = text("help.rareThreshold", "Unlocks at or below this percentage use the Rare style. The trophy type stays unchanged.");
                  else if (key === "showhiddenicon") message = text("help.hidden", "Only shown for hidden achievements.");
                  hint.textContent = message;
                  hint.hidden = !message;
                });
                row.append(hint);
              }
              const control = {
                input,
                type: hasAlpha ? "coloralpha" : type,
                suffix: options[3] || "",
                row,
              };
              if (type === "asset") {
                input.readOnly = true;
                bindText(input, "asset.none", "Preset default", "placeholder");
                row.classList.add("customisation-asset-control");
                const chooseAsset = makeEditorButton(
                  text("asset.choose", "Choose file"),
                );
                bindText(chooseAsset, "asset.choose", "Choose file");
                chooseAsset.classList.add("notification-asset-choose");
                const clearAsset = makeEditorButton(
                  text("asset.clear", "Clear"),
                );
                bindText(clearAsset, "asset.clear", "Clear");
                clearAsset.classList.add("notification-asset-clear");
                chooseAsset.addEventListener("click", async () => {
                  const sourceRevision = sourceLoadRevision;
                  const selected =
                    await window.api?.chooseSanPresetAsset?.(key);
                  if (sourceRevision !== sourceLoadRevision || !sourceReady) return;
                  if (selected?.ok) {
                    input.value = selected.name;
                    sanAssetChanges.set(key, selected.token);
                    if (key === "backgroundImage" && controls.has("bgstyle")) {
                      setEditorField("bgstyle", "bgimg");
                      if (controls.has("bgachicon"))
                        setEditorField("bgachicon", false);
                    }
                    if (
                      activeKind === "native" &&
                      key === "backgroundImage" &&
                      controls.has("backgroundMode")
                    ) {
                      setEditorField("backgroundMode", "image");
                      refreshBackgroundControls();
                    }
                    if (
                      activeKind === "native" &&
                      key === "logoImage" &&
                      controls.has("logoLibrary")
                    ) {
                      controls.get("logoLibrary").input.value = "";
                    }
                    if (key === "gameIconImage") {
                      setEditorField("usegameicon", true);
                      setEditorField("usecustomimgicon", false);
                    }
                    if (key === "hiddenIndicatorImage") {
                      setEditorField("showhiddenicon", true);
                      if (Number(controls.get("hiddeniconpos")?.input.value) === 0)
                        setEditorField("hiddeniconpos", 1);
                    }
                    if (key === "decorationImage" || (activeKind === "san" && /^decoration(Bronze|Silver|Gold)Image$/.test(key))) {
                      if (controls.has("showdecoration"))
                        setEditorField("showdecoration", true);
                      if (
                        controls.has("decorationpos") &&
                        Number(controls.get("decorationpos").input.value) === 0
                      ) {
                        setEditorField("decorationpos", 1);
                      }
                    }
                    if (
                      key === "iconBorderImage" &&
                      controls.has("showiconborder")
                    ) {
                      setEditorField("showiconborder", true);
                    }
                    if (key === "maskImage" && controls.has("mask")) {
                      setEditorField("mask", true);
                    }
                    if (
                      key === "achievementImage" &&
                      (controls.has("usecustomimgicon") || controls.has("imageSource"))
                    ) {
                      if (controls.has("usecustomimgicon")) setEditorField("usecustomimgicon", true);
                      if (controls.has("imageSource")) setEditorField("imageSource", "custom");
                    }
                    if (key.startsWith("rarity") && key.endsWith("Image")) {
                      if (controls.has("percentbadgeimg"))
                        setEditorField("percentbadgeimg", true);
                      if (controls.has("percentbadge"))
                        setEditorField("percentbadge", true);
                    }
                    if (
                      activeKind === "native" &&
                      key === "logoImage" &&
                      controls.has("logoMode")
                    ) {
                      setEditorField("logoMode", "custom");
                    }
                    if (activeKind === "san" && key === "logoImage") {
                      if (controls.has("replacelogo"))
                        setEditorField("replacelogo", false);
                    }
                    if (
                      activeKind === "native" &&
                      key === "decorationImage" &&
                      controls.has("decorationMode")
                    ) {
                      setEditorField("decorationMode", "custom");
                    }
                    if (key === "customFont" && controls.has("fontfamily")) {
                      setEditorField("fontfamily", "Preset default");
                    }
                    if (key === "customFont" && controls.has("fontFamily")) {
                      setEditorField("fontFamily", "inherit");
                    }
                    refreshDependentControls();
                    scheduleExactPreview();
                  } else if (!selected?.canceled) {
                    showStatus(
                      "asset.failed",
                      "Could not open this file.",
                      selected?.error,
                    );
                  }
                });
                clearAsset.addEventListener("click", () => {
                  input.value = "";
                  sanAssetChanges.set(key, "");
                  if (
                    key === "backgroundImage" &&
                    controls.get("bgstyle")?.input.value === "bgimg"
                  ) {
                    setEditorField("bgstyle", "solid");
                  }
                  if (
                    activeKind === "native" &&
                    key === "backgroundImage" &&
                    controls.get("backgroundMode")?.input.value === "image"
                  ) {
                    setEditorField("backgroundMode", "colors");
                  }
                  refreshBackgroundControls();
                  if (
                    key === "decorationImage" &&
                    controls.has("showdecoration")
                  ) {
                    setEditorField("showdecoration", false);
                  }
                  if (activeKind === "san" && /^decoration(Bronze|Silver|Gold)Image$/.test(key) &&
                      ["decorationBronzeImage", "decorationSilverImage", "decorationGoldImage"].every((field) => !controls.get(field)?.input.value)) {
                    setEditorField("showdecoration", false);
                  }
                  if (
                    key === "iconBorderImage" &&
                    controls.has("showiconborder")
                  ) {
                    setEditorField("showiconborder", false);
                  }
                  if (key === "maskImage" && controls.has("mask")) {
                    setEditorField("mask", false);
                  }
                  if (
                    key === "achievementImage" &&
                    (controls.has("usecustomimgicon") || controls.has("imageSource"))
                  ) {
                    if (controls.has("usecustomimgicon")) setEditorField("usecustomimgicon", false);
                    if (controls.has("imageSource") && controls.get("imageSource").input.value === "custom") {
                      setEditorField("imageSource", "original");
                    }
                  }
                  if (
                    key.startsWith("rarity") &&
                    key.endsWith("Image") &&
                    [
                      "rarityBronzeImage",
                      "raritySilverImage",
                      "rarityGoldImage",
                    ].every((field) => !controls.get(field)?.input.value)
                  ) {
                    if (controls.has("percentbadgeimg"))
                      setEditorField("percentbadgeimg", false);
                  }
                  if (
                    activeKind === "native" &&
                    key === "logoImage" &&
                    controls.get("logoMode")?.input.value === "custom"
                  ) {
                    setEditorField("logoMode", "original");
                  }
                  if (activeKind === "native" && key === "logoImage") {
                    const library = controls.get("logoLibrary");
                    if (library) library.input.value = "";
                  }
                  if (
                    activeKind === "native" &&
                    key === "decorationImage" &&
                    controls.get("decorationMode")?.input.value === "custom"
                  ) {
                    setEditorField("decorationMode", "original");
                  }
                  refreshDependentControls();
                  scheduleExactPreview();
                });
                const hint = row.querySelector(".san-control-hint");
                row.insertBefore(chooseAsset, hint);
                row.insertBefore(clearAsset, hint);
              }
              if (type === "range") {
                [input.min, input.max, input.step] = options
                  .slice(0, 3)
                  .map(String);
                control.output = document.createElement("output");
                row.classList.add("customisation-range-control");
                row.appendChild(control.output);
              }
              if (type === "boolean") {
                row.classList.add(
                  "customisation-boolean-control",
                  "checkbox-control",
                );
                row.prepend(input);
              }
              if (type === "color" || type === "coloralpha") {
                row.classList.add("customisation-color-field");
              }
              if (hasAlpha) {
                row.classList.add("customisation-coloralpha-control");
                control.alpha = document.createElement("input");
                control.alpha.type = "range";
                control.alpha.min = "0";
                control.alpha.max = "100";
                control.alpha.step = "1";
                control.alpha.id = `customisation-alpha-${input.id}`;
                control.alphaOutput = document.createElement("output");
                row.appendChild(
                  customisationTransparencyControl(
                    `${fieldLabel} ${text("alphaTransparency", "transparency")}`,
                    control.alpha,
                    control.alphaOutput,
                    () =>
                      `${text(`field.${labelKey}`, label)} ${text("alphaTransparency", "transparency")}`,
                  ),
                );
              }
              const fallback =
                type === "boolean"
                  ? false
                  : hasAlpha
                    ? "#ffffff"
                    : type === "range"
                      ? input.min
                      : "";
              let value = values[key] ?? fallback;
              if (activeKind === "san" && type === "select" && /^(decorationpos|percentpos|hiddeniconpos)$/.test(key) && !Array.from(input.options).some((option) => option.value === String(value))) input.add(new Option(String(value), String(value)));
              if (
                activeKind === "native" &&
                key === "backgroundMode" &&
                value === "colors" &&
                values.gradient
              ) {
                value = "gradient";
              }
              if (type === "boolean") input.checked = value === true;
              else if (hasAlpha) {
                const parsed = parseCustomisationColor(String(value));
                input.value = parsed.color;
                control.alpha.value = String(100 - parsed.alpha);
                control.alphaOutput.value = `${control.alpha.value}%`;
              } else input.value = String(value);
              if (control.output)
                control.output.value = `${input.value}${control.suffix}`;
              input.addEventListener("input", () => {
                if (applying) return;
                if (activeKind === "native") {
                  nativeChangedFields.add(key);
                  ensureNativeContentFits(key);
                } else if (type !== "asset") sanChangedFields.add(key);
                if (activeKind === "native" && group === "rarity" && previewState.value === "normal") {
                  previewState.value = "rare";
                }
                refreshDependentControls();
                scheduleExactPreview();
              });
              input.addEventListener("change", () => {
                if (applying) return;
                if (
                  activeKind === "san" &&
                  key === "bgachicon" &&
                  input.checked &&
                  controls.has("bgstyle")
                ) {
                  controls.get("bgstyle").input.value = "bgimg";
                  sanChangedFields.add("bgstyle");
                }
                if (activeKind === "san" && key === "showhiddenicon" && input.checked &&
                    Number(controls.get("hiddeniconpos")?.input.value) === 0)
                  setEditorField("hiddeniconpos", 1);
                if ((activeKind === "san" && key === "fontfamily" && input.value !== "Preset default") ||
                    (activeKind === "native" && key === "fontFamily" && input.value !== "inherit")) {
                  const customFont = controls.get("customFont");
                  if (customFont) customFont.input.value = "";
                  sanAssetChanges.set("customFont", "");
                }
                if (activeKind === "native" && key === "logoLibrary") {
                  const logoImage = controls.get("logoImage");
                  if (input.value) {
                    sanAssetChanges.set("logoImage", `local-logo:${input.value}`);
                    if (logoImage)
                      logoImage.input.value =
                        input.selectedOptions?.[0]?.textContent || "";
                    if (controls.has("logoMode"))
                      setEditorField("logoMode", "custom");
                  } else {
                    sanAssetChanges.delete("logoImage");
                    if (logoImage)
                      logoImage.input.value = String(
                        activeNativeManifest?.assets?.logoImage || "",
                      ).split(/[\\/]/).pop();
                    if (controls.has("logoMode"))
                      setEditorField(
                        "logoMode",
                        activeNativeManifest?.logoMode || "original",
                      );
                  }
                }
                if (activeKind === "native") {
                  nativeChangedFields.add(key);
                  ensureNativeContentFits(key);
                }
                else if (type !== "asset") sanChangedFields.add(key);
                refreshDependentControls();
                scheduleExactPreview(type === "range" ? 20 : 180);
              });
              controls.set(key, control);
              if (hasAlpha && control.alpha) {
                control.alpha.addEventListener("input", () => {
                  if (applying) return;
                  control.alphaOutput.value = `${control.alpha.value}%`;
                  if (activeKind === "native") {
                    nativeChangedFields.add(key);
                  } else sanChangedFields.add(key);
                  if (
                    activeKind === "native" &&
                    key.startsWith("rarity") &&
                    previewState.value === "normal"
                  ) {
                    previewState.value = "rare";
                    refreshDependentControls();
                  }
                  scheduleExactPreview();
                });
                control.alpha.addEventListener("change", () => {
                  if (!applying) scheduleExactPreview(20);
                });
              }
              groupFor(group).appendChild(row);
            },
          );
          const refreshBackgroundControls = () => {
            const styleControl = controls.get(
              activeKind === "san" ? "bgstyle" : "backgroundMode",
            );
            const style = styleControl?.input?.value;
            if (controls.has("backgroundImage")) {
              controls.get("backgroundImage").row.hidden =
                activeKind === "san" ? style !== "bgimg" : style !== "image";
            }
          };
          const refreshDependentControls = () => {
            refreshBackgroundControls();
            const selected = (key) => controls.get(key)?.input.value;
            const setAvailable = (key, available) => {
              const control = controls.get(key);
              if (!control) return;
              control.input.disabled = !available;
              if (control.alpha) control.alpha.disabled = !available;
              control.row.querySelectorAll("button").forEach((button) => { button.disabled = !available; });
              control.row.classList.toggle("is-inactive", !available);
            };
            if (activeKind === "san") {
              const states = window.AchievementsSanCapabilities.getControlStates(
                activeSanCapabilities?.key || "default",
                { ...activeSanValues, ...readDraft() },
                { sampleState: previewState.value },
              );
              for (const [key, state] of Object.entries(states)) {
                setAvailable(key, state.available);
                const row = controls.get(key)?.row;
                if (!row) continue;
                if (state.reason) row.dataset.unavailableReason = state.reason;
                else delete row.dataset.unavailableReason;
                row.dataset.dependencies = state.dependencies.join(",");
                row.querySelector(".san-control-hint")?.refreshCustomisationTranslation?.();
              }
              for (const [field, source] of [["customtextunlockmsg", "unlockSource"], ["customtexttitle", "titleSource"], ["customtextdesc", "descriptionSource"]]) {
                const available = selected(source) === "custom";
                setAvailable(field, available);
                const row = controls.get(field)?.row;
                if (row) {
                  row.dataset.dependencies = source;
                  if (available) delete row.dataset.unavailableReason;
                  else row.dataset.unavailableReason = `requires-choice:${source}`;
                  row.querySelector(".san-control-hint")?.refreshCustomisationTranslation?.();
                }
              }
              for (const [field, choice] of [["gameIconImage", "game"], ["achievementImage", "custom"]]) {
                const row = controls.get(field)?.row;
                if (!row) continue;
                row.dataset.dependencies = "imageSource";
                if (selected("imageSource") === choice) delete row.dataset.unavailableReason;
                else row.dataset.unavailableReason = "requires-choice:imageSource";
                row.querySelector(".san-control-hint")?.refreshCustomisationTranslation?.();
              }
              controls.get("iconBorderImage")?.row.querySelector("label")?.refreshCustomisationTranslation?.();
              const layout = window.AchievementsSanCapabilities.getTextRows(activeSanCapabilities?.key, readDraft());
              for (const [elementId, prefix] of [["unlockmsg", "unlockmsg"], ["title", "title"], ["desc", "desc"]]) {
                const row = layout.find((item) => item.elementId === elementId);
                for (const suffix of ["fontsize", "fontcolor"]) {
                  const key = prefix + suffix;
                  const available = states[key]?.available !== false && row &&
                    !row.omitted && !row.cssHidden && Boolean(row.content);
                  setAvailable(key, Boolean(available));
                  const controlRow = controls.get(key)?.row;
                  if (controlRow && states[key]?.available !== false && !available) {
                    controlRow.dataset.unavailableReason = "requires-choice:elementsLayout";
                    controlRow.querySelector(".san-control-hint")?.refreshCustomisationTranslation?.();
                  }
                  controlRow?.querySelector("label")?.refreshCustomisationTranslation?.();
                }
              }
              for (const field of ["decorationpos", "percentpos", "hiddeniconpos"]) {
                const input = controls.get(field)?.input;
                if (!input) continue;
                for (const option of input.options) {
                  if (!option.sanRowTranslation) {
                    option.sanRowTranslation = true;
                    bindCustomisationTranslation(option, () => {
                      const position = Number(option.value);
                      if (!position) { option.textContent = text("row.none", "None"); return; }
                      const current = window.AchievementsSanCapabilities.getTextRows(activeSanCapabilities?.key, readDraft())
                        .find((item) => item.position === position && !item.omitted);
                      const labels = text("option.elementsLayout.Unlock · Title · Description", "Unlock · Title · Description").split(/[·・]/).map((item) => item.trim());
                      const names = { unlockmsg: labels[0], title: labels[1], desc: labels[2] };
                      option.textContent = text("row.label", "Row {row} — {text}").replace("{row}", option.value).replace("{text}", names[current?.content] || text("row.none", "None"));
                    });
                  }
                  const item = layout.find((entry) => entry.position === Number(option.value) && !entry.omitted);
                  option.disabled = Number(option.value) !== 0 && (!item || item.cssHidden || !item.content);
                  option.refreshCustomisationTranslation?.();
                }
              }
            } else {
              for (const axis of ["X", "Y"]) {
                const dimension = Number(controls.get(axis === "X" ? "width" : "height")?.input.value) || 160;
                const limit = Math.max(160, dimension);
                for (const prefix of ["icon", "logo", "decoration", "rarity"]) {
                  const input = controls.get(`${prefix}Offset${axis}`)?.input;
                  if (!input) continue;
                  const range = Math.max(limit, Math.abs(Number(input.value) || 0));
                  input.min = String(-range);
                  input.max = String(range);
                }
              }
              const states = window.AchievementsNotificationEditor.getNativeControlStates(readDraft());
              for (const [key, state] of Object.entries(states)) {
                setAvailable(key, state.available);
                const row = controls.get(key)?.row;
                if (!row) continue;
                if (state.reason) row.dataset.unavailableReason = state.reason;
                else delete row.dataset.unavailableReason;
                row.dataset.dependencies = state.dependencies.join(",");
                row.querySelector(".san-control-hint")?.refreshCustomisationTranslation?.();
              }
            }
          };
          refreshSanPreviewOptions = refreshDependentControls;
          const clearBackgroundImageIfInactive = () => {
            if (!controls.has("backgroundImage")) return;
            const styleControl = controls.get(
              activeKind === "san" ? "bgstyle" : "backgroundMode",
            );
            const style = styleControl?.input?.value;
            const active =
              activeKind === "san" ? style === "bgimg" : style === "image";
            if (active) return;
            const backgroundImageControl = controls.get("backgroundImage");
            const input = backgroundImageControl.input;
            if (input.value || sanAssetChanges.has("backgroundImage") || activeKind === "san") {
              input.value = "";
              sanAssetChanges.set("backgroundImage", "");
              if (activeKind === "native")
                nativeChangedFields.add("backgroundImage");
              else sanChangedFields.add("backgroundImage");
            }
          };
          if (activeKind === "native" && controls.has("backgroundMode")) {
            const sourceControl = controls.get("backgroundMode").input;
            sourceControl.addEventListener("change", () => {
              if (["colors", "gradient"].includes(sourceControl.value)) {
                nativeChangedFields.add("gradient");
              }
              clearBackgroundImageIfInactive();
              refreshBackgroundControls();
            });
          }
          if (activeKind === "san" && controls.has("bgstyle")) {
            controls.get("bgstyle").input.addEventListener("change", () => {
              clearBackgroundImageIfInactive();
              refreshBackgroundControls();
            });
          }
          refreshDependentControls();
          applying = false;
        };
        const updateOutputs = () =>
          controls.forEach((control) => {
            if (control.output) {
              control.output.value = `${control.input.value}${control.suffix}`;
            }
            if (control.type === "coloralpha" && control.alphaOutput) {
              control.alphaOutput.value = `${control.alpha.value}%`;
            }
          });
        const refreshSanTransitionRange = () => {
          if (activeKind !== "san") return;
          const duration = controls.get("displaytime")?.input;
          const transition = controls.get("transition");
          if (!duration || !transition) return;
          const max = window.AchievementsSanCapabilities.getTransitionLimit(
            activeSanCapabilities?.key, duration.value,
          );
          const requested = Number(transition.input.value);
          transition.input.max = String(max);
          if (requested > max) {
            transition.input.value = String(max);
            sanChangedFields.add("transition");
          }
          if (transition.output) {
            transition.output.value = `${transition.input.value}${transition.suffix}`;
          }
        };
        const randomPalettes = [
          {
            background: "#111827",
            background2: "#1f2937",
            text: "#f9fafb",
            muted: "#cbd5e1",
            accent: "#38bdf8",
            glow: true,
          },
          {
            background: "#171228",
            background2: "#2b1b46",
            text: "#fff7ff",
            muted: "#d8c7e8",
            accent: "#c084fc",
            glow: true,
          },
          {
            background: "#071d16",
            background2: "#12382a",
            text: "#f0fdf4",
            muted: "#b7d9c7",
            accent: "#4ade80",
            glow: false,
          },
          {
            background: "#21150b",
            background2: "#3b2712",
            text: "#fffaf0",
            muted: "#e7d2b3",
            accent: "#fbbf24",
            glow: false,
          },
          {
            background: "#251016",
            background2: "#461b28",
            text: "#fff1f2",
            muted: "#e9bec7",
            accent: "#fb7185",
            glow: true,
          },
          {
            background: "#0b1e2a",
            background2: "#12384a",
            text: "#ecfeff",
            muted: "#b5dce3",
            accent: "#22d3ee",
            glow: true,
          },
          {
            background: "#18181b",
            background2: "#303036",
            text: "#fafafa",
            muted: "#d4d4d8",
            accent: "#f97316",
            glow: false,
          },
          {
            background: "#f4f7fb",
            background2: "#dfe8f2",
            text: "#172033",
            muted: "#526078",
            accent: "#2563eb",
            glow: false,
          },
        ];
        const nativeRandomFields = [
          "width",
          "height",
          "padding",
          "gap",
          "background",
          "backgroundMode",
          "backgroundCoverTransparency",
          "backgroundBlur",
          "background2",
          "text",
          "mutedText",
          "accent",
          "borderWidth",
          "radius",
          "opacity",
          "shadow",
          "gradient",
          "gradientAngle",
          "animationSpeed",
          "logoMode",
          "logoSize",
          "logoPosition",
        ];
        const nativeCloneFields = new Set([
          ...sharedEffects.map((definition) => definition[1]),
          "background",
          "background2",
          "text",
          "mutedText",
          "accent",
          "backgroundMode",
          "backgroundCoverTransparency",
          "backgroundBlur",
          "logoLibrary",
          "width",
          "height",
          "scale",
          "padding",
          "gap",
          "displayTime",
          "animationSpeed",
          "iconSize",
          "iconPosition",
          "iconOffsetX",
          "iconOffsetY",
          "iconRadius",
          "imageSource",
          "borderWidth",
          "radius",
          "opacity",
          "titleSize",
          "detailSize",
          "fontWeight",
          "textAlign",
          "titleCase",
          "descriptionLines",
          "shadow",
          "gradient",
          "gradientAngle",
          "fontFamily",
          "customFont",
          "achievementImage",
          "logoImage",
          "backgroundImage",
          "decorationImage",
          "logoMode",
          "logoSize",
          "logoPosition",
          "logoOffsetX",
          "logoOffsetY",
          "decorationMode",
          "decorationSize",
          "decorationPosition",
          "decorationOffsetX",
          "decorationOffsetY",
          "rarityMode",
          "rarityPosition",
          "rarityOffsetX",
          "rarityOffsetY",
          "rarityColor",
          "rarityTextColor",
          "rarityOpacity",
          "showDescription",
        ]);
        let previousPaletteIndex = -1;
        const choosePalette = () => {
          let index = Math.floor(Math.random() * randomPalettes.length);
          if (randomPalettes.length > 1 && index === previousPaletteIndex) {
            index = (index + 1) % randomPalettes.length;
          }
          previousPaletteIndex = index;
          return randomPalettes[index];
        };
        const choose = (values) =>
          values[Math.floor(Math.random() * values.length)];
        const randomNative = (source = {}, scratch = false) => {
          const palette = choosePalette();
          const appearance = {
            ...source,
            backgroundMode:
              source.backgroundMode === "inherit"
                ? "colors"
                : source.backgroundMode,
            background: palette.background,
            background2: palette.background2,
            text: palette.text,
            mutedText: palette.muted,
            accent: palette.accent,
            borderWidth: choose([0, 1, 1, 2]),
            radius: choose([8, 12, 16, 20, 24]),
            opacity: choose([94, 96, 98, 100]),
            shadow: choose([12, 18, 24, 30]),
            gradient: false,
            gradientAngle: choose([45, 90, 135, 180]),
            logoLibrary: localLogos.length ? choose(localLogos).id : "",
            logoMode: localLogos.length
              ? "custom"
              : source.logoMode || "original",
            logoPosition: choose([
              "topleft",
              "topright",
              "middleleft",
              "middleright",
              "bottomleft",
              "bottomright",
            ]),
            logoSize: choose([24, 32, 40, 48]),
          };
          if (!scratch) return appearance;
          const layout = choose([
            {
              width: 440,
              height: 116,
              padding: 16,
              gap: 14,
              iconSize: 76,
              iconPosition: "left",
              fontFamily: "Segoe UI",
              titleSize: 18,
              detailSize: 13,
            },
            {
              width: 500,
              height: 130,
              padding: 18,
              gap: 18,
              iconSize: 88,
              iconPosition: "right",
              fontFamily: "Georgia",
              titleSize: 20,
              detailSize: 14,
            },
            {
              width: 390,
              height: 104,
              padding: 12,
              gap: 10,
              iconSize: 66,
              iconPosition: "left",
              fontFamily: "Consolas",
              titleSize: 16,
              detailSize: 12,
            },
            {
              width: 480,
              height: 120,
              padding: 15,
              gap: 16,
              iconSize: 80,
              iconPosition: "right",
              fontFamily: "Trebuchet MS",
              titleSize: 19,
              detailSize: 13,
            },
          ]);
          return {
            ...appearance,
            ...layout,
            logoLibrary: localLogos.length ? choose(localLogos).id : "",
            logoMode: localLogos.length ? "custom" : "original",
            logoPosition: choose([
              "topleft",
              "topright",
              "middleleft",
              "middleright",
              "bottomleft",
              "bottomright",
            ]),
            logoSize: choose([24, 32, 40, 48]),
            rarityMode: choose(["off", "rare", "all"]),
            rarityPosition: choose([
              "topleft",
              "topcenter",
              "topright",
              "bottomleft",
              "bottomcenter",
              "bottomright",
            ]),
            iconRadius: choose([0, 8, 18, 40]),
            fontWeight: choose([500, 700, 800]),
            titleCase: choose(["normal", "uppercase", "capitalize"]),
            animationSpeed: choose([75, 100, 125]),
          };
        };
        const randomSan = (source = {}) => {
          const palette = choosePalette();
          return {
            ...source,
            bgstyle: ["solid", "gradient"].includes(source.bgstyle)
              ? choose(["solid", "gradient"])
              : source.bgstyle,
            primarycolor: palette.background,
            secondarycolor: palette.background2,
            tertiarycolor: palette.accent,
            fontcolor: palette.text,
            unlockmsgfontcolor: palette.muted,
            titlefontcolor: palette.text,
            descfontcolor: palette.muted,
            opacity: choose([92, 95, 98, 100]),
            roundness: choose([0, 12, 20, 32, 48]),
            gradientangle: choose([0, 45, 90, 135, 180]),
            fontsize: choose([90, 100, 110]),
            fontshadow: choose([false, true]),
            fontshadowcolor: palette.accent,
            glow: palette.glow,
            glowcolor: palette.accent,
            glowsize: palette.glow
              ? choose([24, 32, 40, 48])
              : Number(source.glowsize) || 30,
          };
        };
        const sanRandomFields = [
          "bgstyle",
          "primarycolor",
          "secondarycolor",
          "tertiarycolor",
          "fontcolor",
          "unlockmsgfontcolor",
          "titlefontcolor",
          "descfontcolor",
          "opacity",
          "roundness",
          "gradientangle",
          "fontsize",
          "fontshadow",
          "fontshadowcolor",
          "glow",
          "glowcolor",
          "glowsize",
        ];
        let sourceLoadRevision = 0;
        const loadSource = async ({ randomize = false } = {}) => {
          sourceReady = false;
          activeSanCapabilities = null;
          activeSanValues = null;
          editor.inert = true;
          clearTimeout(renderTimer);
          renderSequence += 1;
          exactPreviewPending = false;
          const pendingPreviewControl = previewControlPromise;
          previewImage.style.display = "none";
          previewImage.removeAttribute("src");
          previewBusy.dataset.translationKey = "rendering";
          previewBusy.refreshCustomisationTranslation?.();
          previewBusy.hidden = false;
          livePreviewActive = false;
          playbackState = "playing";
          previewHeaderPath = "";
          previewGameIconPath = "";
          livePreviewIdentity = "";
          editorPickerOpen = false;
          updatePlaybackButton();
          const revision = ++sourceLoadRevision;
          save.disabled = true;
          test.disabled = true;
          reset.disabled = true;
          try {
            await pendingPreviewControl?.catch(() => {});
            if (revision !== sourceLoadRevision) return;
            await window.api?.closeLivePresetPreview?.();
            if (revision !== sourceLoadRevision) return;
            if (
              randomize &&
              mode.value === "random" &&
              base.options.length > 1
            ) {
              const next = Math.floor(
                Math.random() * (base.options.length - 1),
              );
              base.selectedIndex =
                (base.selectedIndex + 1 + next) % base.options.length;
            }
            activeSource = getSelectedSource();
            if (!activeSource) throw new Error("Preset source is unavailable.");
            const source = activeSource;
            activeNativeManifest = null;
            activeKind = activeSource.type;
            sourceKind.dataset.translationKey =
              activeKind === "san"
                ? activeSource.template
                  ? "source.sanTemplate"
                  : "source.san"
                : "source.native";
            sourceKind.refreshCustomisationTranslation?.();
            if (activeKind === "san") {
              const result = await window.api?.loadSanPresetDraft?.(source.id);
              if (revision !== sourceLoadRevision) return;
              if (!result?.ok) {
                throw new Error(result?.error || "SAN preset could not be loaded.");
              }
              const originalValues = result.customisation || {};
              const sourceValues = { ...sanControlDefaults, ...originalValues };
              if (sourceValues.showpercent === "rareonly") {
                sourceValues.showpercent = "rare";
              }
              const fontFamilies = new Set([
                "Preset default",
                "Titillium Web",
                "Roboto",
                "Noto Sans",
                "Open Sans",
                "JetBrains Mono",
                "VT323",
              ]);
              if (!fontFamilies.has(sourceValues.fontfamily)) {
                sourceValues.fontfamily = "Preset default";
              }
              for (const key of [
                "unlockmsgfontcolor",
                "titlefontcolor",
                "descfontcolor",
              ]) {
                sourceValues[key] ??= sourceValues.fontcolor;
              }
              Object.assign(sourceValues, result?.assets || {});
              const badgePositions = new Set([
                "topleft",
                "topcenter",
                "topright",
                "top",
                "bottomleft",
                "bottomcenter",
                "bottomright",
                "bottom",
                "left",
                "right",
                "center",
              ]);
              const badgePosition = String(sourceValues.percentbadgepos || "")
                .toLowerCase()
                .replace(/[\s_-]+/g, "");
              sourceValues.percentbadgepos =
                badgePosition === "top"
                  ? "topcenter"
                  : badgePosition === "bottom"
                    ? "bottomcenter"
                    : badgePositions.has(badgePosition)
                      ? badgePosition
                      : "bottomcenter";
              sourceValues.elementsLayout = Array.isArray(sourceValues.elems)
                ? sourceValues.elems.join(",")
                : "unlockmsg,title,desc";
              const values = randomize ? randomSan(sourceValues) : sourceValues;
              activeSanCapabilities = result.capabilities;
              activeSanValues = values;
              buildControls(sanDefinitions, window.AchievementsSanEditor.toEditorValues(values, result.capabilities, window.AchievementsSanCapabilities));
              sanChangedFields = new Set(randomize ? sanRandomFields : []);
              for (const key of Object.keys(sanControlDefaults)) {
                if (!Object.prototype.hasOwnProperty.call(originalValues, key)) {
                  sanChangedFields.add(key);
                }
              }
              if (originalValues.showpercent === "rareonly") {
                sanChangedFields.add("showpercent");
              }
              if (
                Object.prototype.hasOwnProperty.call(originalValues, "fontfamily") &&
                sourceValues.fontfamily !== originalValues.fontfamily
              ) {
                sanChangedFields.add("fontfamily");
              }
              if (
                Object.prototype.hasOwnProperty.call(
                  originalValues,
                  "percentbadgepos",
                ) &&
                sourceValues.percentbadgepos !== originalValues.percentbadgepos
              ) {
                sanChangedFields.add("percentbadgepos");
              }
              for (const key of [
                "unlockmsgfontcolor",
                "titlefontcolor",
                "descfontcolor",
              ]) {
                if (!Object.prototype.hasOwnProperty.call(originalValues, key)) {
                  sanChangedFields.add(key);
                }
              }
              sanAssetChanges = new Map();
              nativeChangedFields = new Set();
              refreshSanTransitionRange();
              controls.get("displaytime")?.input.addEventListener(
                "input",
                refreshSanTransitionRange,
              );
            } else {
              let values = { ...nativeDefaultsDraft };
              if (mode.value === "scratch") {
                values.rarityMode = "off";
                values.backgroundMode = "colors";
              } else {
                values.backgroundMode = "inherit";
              }
              let manifest = null;
              let sourceDimensions = null;
              activeNativeDimensionProfile = null;
              activeNativeImageCapabilities = null;
              if (mode.value !== "scratch" && activeSource?.type === "native") {
                const result = await window.api?.loadNativePresetDraft?.({
                  name: source.name,
                  category: source.category,
                });
                if (revision !== sourceLoadRevision) return;
                if (!result?.ok) {
                  throw new Error(result?.error || "Preset could not be loaded.");
                }
                manifest = result?.manifest || null;
                values.useoutline = result?.appearance?.useoutline === true;
                activeNativeManifest = manifest;
                activeNativeDimensionProfile = result?.dimensionProfile || null;
                activeNativeImageCapabilities = result?.imageCapabilities || null;
                sourceDimensions = result?.dimensions || null;
                if (Number.isFinite(Number(result?.durationMs))) {
                  values.displayTime = Math.max(
                    1,
                    Math.min(60, Math.round(Number(result.durationMs) / 1000)),
                  );
                }
                if (sourceDimensions) {
                  values.width = Number(sourceDimensions.width) || values.width;
                  values.height =
                    Number(sourceDimensions.height) || values.height;
                }
                if (manifest) {
                  values = { ...values, ...manifest };
                  if (!manifest.changedFields?.includes("useoutline"))
                    values.useoutline = result?.appearance?.useoutline === true;
                  if (!manifest.changedFields?.includes("rarityColor"))
                    values.rarityColor = nativeDefaultsDraft.rarityColor;
                  if (
                    values.decorationMode === "off" &&
                    !manifest.changedFields?.includes("decorationMode")
                  )
                    values.decorationMode = "original";
                  if (values.rarityPosition === "top")
                    values.rarityPosition = "topcenter";
                  if (values.rarityPosition === "bottom")
                    values.rarityPosition = "bottomcenter";
                  if (
                    manifest.rarityMode === "off" &&
                    !manifest.changedFields?.some((field) =>
                      [
                        "rarityMode",
                        "rarityPosition",
                        "rarityOffsetX",
                        "rarityOffsetY",
                        "rarityColor",
                        "rarityTextColor",
                        "rarityOpacity",
                      ].includes(field),
                    )
                  ) {
                    values.rarityMode = "inherit";
                  }
                  for (const field of [
                    "achievementImage",
                    "logoImage",
                    "backgroundImage",
                    "decorationImage",
                    "customFont",
                  ]) {
                    values[field] = String(manifest.assets?.[field] || "")
                      .split(/[\\/]/)
                      .pop();
                  }
                }
              }
              const imageLayoutBase = String(
                manifest?.base || activeSource?.name || "",
              ).toLowerCase();
              const isXboxLayeredPreset =
                imageLayoutBase === "xbox one" ||
                imageLayoutBase.startsWith("xbox series");
              const isShapedPreset =
                imageLayoutBase === "batman" || imageLayoutBase === "armsofgod";
              if (isXboxLayeredPreset) {
                const purple = imageLayoutBase.includes("purple");
                const sourceChanged = new Set(manifest?.changedFields || []);
                if (!sourceChanged.has("background"))
                  values.background = purple ? "#4d00c9" : "#107c10";
                if (!sourceChanged.has("background2"))
                  values.background2 = purple ? "#370072" : "#139d13";
              }
              if (isShapedPreset) {
                const sourceChanged = new Set(manifest?.changedFields || []);
                if (!sourceChanged.has("background"))
                  values.background =
                    imageLayoutBase === "batman" ? "#000000" : "#0a0807";
                if (!sourceChanged.has("background2"))
                  values.background2 =
                    imageLayoutBase === "batman" ? "#f7d061" : "#0b0907";
              }
              if (mode.value !== "scratch") {
                for (const field of [
                  "iconPosition", "fontWeight", "textAlign", "titleCase",
                  "fontFamily",
                  "rarityPosition",
                ]) {
                  if (
                    !manifest ||
                    (Array.isArray(manifest.changedFields) &&
                      !manifest.changedFields.includes(field))
                  ) values[field] = "inherit";
                }
              }
              const supportsImageLayout = mode.value === "scratch" || manifest?.mode === "scratch" ||
                Boolean(activeNativeImageCapabilities?.layout);
              const availableNativeDefinitions = nativeDefinitions
                .filter((definition) => {
                  if (
                    ["iconSize", "iconRadius", "iconOffsetX", "iconOffsetY", "achievementImage"].includes(definition[1]) &&
                    mode.value !== "scratch" && manifest?.mode !== "scratch" &&
                    activeNativeImageCapabilities?.size === false
                  )
                    return false;
                  return (
                    mode.value === "scratch" ||
                    manifest?.mode === "scratch" ||
                    nativeCloneFields.has(definition[1]) ||
                    manifest?.changedFields?.includes(definition[1])
                  );
                })
                .map((definition) => {
                  if (definition[1] === "iconPosition" && !supportsImageLayout)
                    return [...definition.slice(0, 4), definition[4].filter((option) => ["inherit", "hidden"].includes(option[1]))];
                  if (isXboxLayeredPreset && definition[1] === "background")
                    return [
                      definition[0],
                      definition[1],
                      "Primary colour",
                      ...definition.slice(3),
                    ];
                  if (isXboxLayeredPreset && definition[1] === "background2")
                    return [
                      definition[0],
                      definition[1],
                      "Secondary colour",
                      ...definition.slice(3),
                    ];
                  if (
                    imageLayoutBase === "batman" &&
                    definition[1] === "background2"
                  )
                    return [
                      definition[0],
                      definition[1],
                      "Detail line colour",
                      ...definition.slice(3),
                    ];
                  if (
                    imageLayoutBase === "armsofgod" &&
                    definition[1] === "background2"
                  )
                    return [
                      definition[0],
                      definition[1],
                      "Outer panel colour",
                      ...definition.slice(3),
                    ];
                  if (isShapedPreset && definition[1] === "borderWidth")
                    return [
                      definition[0],
                      definition[1],
                      "Icon frame width",
                      ...definition.slice(3),
                    ];
                  if (isShapedPreset && definition[1] === "accent")
                    return [
                      definition[0],
                      definition[1],
                      "Icon frame colour",
                      ...definition.slice(3),
                    ];
                  return definition;
                });
              buildControls(
                availableNativeDefinitions,
                randomize
                  ? randomNative(values, mode.value === "scratch")
                  : values,
              );
              const allNativeFields = availableNativeDefinitions.map(
                (definition) => definition[1],
              );
              const manifestFields = manifest
                ? Array.isArray(manifest.changedFields)
                  ? manifest.changedFields.filter(
                      (field) =>
                        allNativeFields.includes(field) &&
                        !(
                          field === "backgroundMode" &&
                          manifest.backgroundMode === "inherit"
                        ),
                    )
                  : allNativeFields
                : [];
              nativeChangedFields = new Set(
                mode.value === "scratch"
                  ? allNativeFields
                  : randomize
                    ? [...manifestFields, ...nativeRandomFields]
                    : manifestFields,
              );
              sanAssetChanges = new Map();
              if (randomize && controls.get("logoLibrary")?.input.value) {
                sanAssetChanges.set(
                  "logoImage",
                  `local-logo:${controls.get("logoLibrary").input.value}`,
                );
              }
              sourceKind.dataset.translationKey = manifest
                ? "source.nativeDesigner"
                : mode.value === "scratch"
                  ? "source.nativeScratch"
                  : "source.nativeOriginal";
              sourceKind.refreshCustomisationTranslation?.();
            }
            name.value =
              mode.value === "scratch"
                ? text("scratchName", "New SAN Preset")
                : activeKind === "san"
                  ? activeSource.template
                    ? `${activeSource.name} ${text("customSuffix", "Custom")}`
                    : String(
                        activeSource.fileName || activeSource.name,
                      ).replace(/\.san$/i, "")
                  : activeNativeManifest && activeSource.category === "users"
                    ? activeSource.name
                    : `${activeSource.name} ${text("customSuffix", "Custom")}`;
            const autoNameKind =
              mode.value === "scratch"
                ? "scratch"
                : activeKind === "san"
                  ? activeSource.template
                    ? "custom"
                    : ""
                  : activeNativeManifest && activeSource.category === "users"
                    ? ""
                    : "custom";
            name.dataset.autoNameKind = autoNameKind;
            name.dataset.autoGeneratedName = autoNameKind ? name.value : "";
            name.dataset.autoNameBase =
              autoNameKind === "custom" ? activeSource.name : "";
            updateSaveAction();
            updateOutputs();
            sourceReady = true;
            editor.inert = saveInFlight;
            save.disabled = saveInFlight;
            test.disabled = false;
            reset.disabled = false;
            scheduleExactPreview(10);
          } catch (error) {
            if (revision !== sourceLoadRevision) return;
            controls.clear();
            editor.replaceChildren();
            activeSource = null;
            activeNativeManifest = null;
            previewBusy.hidden = true;
            showStatus("", "", error?.message || String(error));
            save.disabled = true;
            test.disabled = true;
            reset.disabled = false;
          }
        };
        bindCustomisationTranslation(name, () => {
          const kind = name.dataset.autoNameKind;
          if (!kind || name.value !== name.dataset.autoGeneratedName) return;
          const generatedName =
            kind === "scratch"
              ? text("scratchName", "New SAN Preset")
              : `${name.dataset.autoNameBase} ${text("customSuffix", "Custom")}`;
          name.value = generatedName;
          name.dataset.autoGeneratedName = generatedName;
          updateSaveAction();
        });
        const prepareDraft = async (
          temporary,
          temporaryName = ".achievements-live-preview-ui",
        ) => {
          if (activeKind === "san") {
            const values = readDraft();
            const customisation = {};
            for (const key of sanChangedFields) {
              const mapped = window.AchievementsSanEditor.patchForField(key, values);
              if (mapped) Object.assign(customisation, mapped);
              else if (key === "elementsLayout") {
                customisation.elems = String(values.elementsLayout || "")
                  .split(",")
                  .filter(Boolean);
              } else if (Object.prototype.hasOwnProperty.call(values, key)) {
                customisation[key] = values[key];
              }
            }
            const assets = Object.fromEntries(sanAssetChanges);
            // This editor-only mode is encoded as a string or a tier array in
            // customicons, matching SAN's archive format rather than a new flag.
            customisation.decorationImageMode = values.decorationImageMode;
            const pointsPatch = window.AchievementsSanEditor.pointsPatchForChanges(
              activeSanCapabilities, values, customisation, assets,
            );
            if (pointsPatch) Object.assign(customisation, pointsPatch);
            return window.api?.saveSanCustomPreset?.({
              baseId: activeSource.id,
              name: temporary ? temporaryName : name.value,
              customisation,
              assets,
              temporary,
              update:
                !temporary &&
                mode.value === "existing" &&
                String(activeSource.fileName || "").replace(/\.san$/i, "") ===
                  name.value.trim(),
            });
          }
          return window.api?.saveCustomPreset?.({
            ...readDraft(),
            name: temporary ? temporaryName : name.value,
            mode:
              mode.value === "scratch" ||
              activeNativeManifest?.mode === "scratch"
                ? "scratch"
                : mode.value,
            base:
              activeSource?.type === "native" ? activeSource.name : "Default",
            baseCategory: activeSource?.category || "default",
            changedFields: Array.from(nativeChangedFields),
            assets: Object.fromEntries(sanAssetChanges),
            temporary,
            update:
              !temporary &&
              mode.value === "existing" &&
              activeSource?.category === "users" &&
              Number(activeNativeManifest?.version) >= 3 &&
              activeSource.name === name.value.trim(),
          });
        };
        function updateSaveAction() {
          const updatingSan =
            activeKind === "san" &&
            mode.value === "existing" &&
            String(activeSource?.fileName || "").replace(/\.san$/i, "") ===
              name.value.trim();
          const updatingNative =
            activeKind === "native" &&
            mode.value === "existing" &&
            activeSource?.category === "users" &&
            Number(activeNativeManifest?.version) >= 3 &&
            activeSource.name === name.value.trim();
          save.dataset.customisationActionKey =
            updatingSan || updatingNative ? "update" : "save";
          save.refreshCustomisationTranslation?.();
        }
        name.addEventListener("input", updateSaveAction);
        let livePreviewActive = false;
        let liveBoundsFrame = 0;
        let previewHeaderPath = "";
        let previewGameIconPath = "";
        let livePreviewIdentity = "";
        let previewControlPromise = null;
        let editorPickerOpen = false;
        let editorPickerCloseTimer = null;
        const notificationDisclosure = document.getElementById("notificationCustomisationSection");
        const customisationPanel = notificationDisclosure?.closest?.(".tab-content") || document.getElementById("settingsMenu");
        const isNotificationEditorVisible = () => notificationDisclosure.open &&
          previewShell.getClientRects().length > 0;
        const updatePlaybackButton = () => {
          stopPreview.classList.toggle("is-paused", playbackState === "paused");
          stopPreview.disabled = !livePreviewActive || exactPreviewInFlight;
          stopPreview.refreshCustomisationTranslation?.();
        };
        const currentLivePlacement = () => {
          const rect = previewViewport.getBoundingClientRect();
          const clips = [previewShell.getBoundingClientRect(),
            previewViewport.closest(".tab-content")?.getBoundingClientRect()].filter(Boolean);
          const clippedWidth = Math.max(0, Math.min(rect.right, ...clips.map((clip) => clip.right)) - Math.max(rect.left, ...clips.map((clip) => clip.left)));
          const clippedHeight = Math.max(0, Math.min(rect.bottom, ...clips.map((clip) => clip.bottom)) - Math.max(rect.top, ...clips.map((clip) => clip.top)));
          const visibleFraction = rect.width > 0 && rect.height > 0 ? clippedWidth * clippedHeight / (rect.width * rect.height) : 0;
          return {
            bounds: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
            visible: !editorPickerOpen && visibleFraction > 0.98 && isNotificationEditorVisible() &&
              !document.querySelector(".settings-tabs-content.settings-search-active"),
          };
        };
        const updateLivePlacement = () => {
          if (!livePreviewActive || !isNotificationEditorVisible() || liveBoundsFrame) return;
          liveBoundsFrame = requestAnimationFrame(() => {
            liveBoundsFrame = 0;
            if (livePreviewActive && isNotificationEditorVisible()) {
              window.api?.updateLivePresetPreviewBounds?.(currentLivePlacement());
            }
          });
        };
        refreshLivePreviewPlacement = updateLivePlacement;
        const isEditorPicker = (element) => customisationPanel?.contains(element) &&
          (element?.tagName === "SELECT" || (element?.tagName === "INPUT" && element.type === "color"));
        const releaseEditorPicker = () => {
          clearTimeout(editorPickerCloseTimer);
          editorPickerCloseTimer = null;
          if (!editorPickerOpen) return;
          editorPickerOpen = false;
          updateLivePlacement();
        };
        const openEditorPicker = (element) => {
          clearTimeout(editorPickerCloseTimer);
          editorPickerOpen = true;
          updateLivePlacement();
          // Closing a native select with its current value emits no change or
          // blur. Observe its open state so focus cannot keep the preview hidden.
          if (element.tagName === "SELECT" && CSS.supports("selector(:open)")) {
            const checkClosed = () => {
              editorPickerCloseTimer = null;
              if (!editorPickerOpen) return;
              if (!element.isConnected || !element.matches(":open")) releaseEditorPicker();
              else editorPickerCloseTimer = setTimeout(checkClosed, 80);
            };
            editorPickerCloseTimer = setTimeout(checkClosed, 80);
          }
        };
        customisationPanel?.addEventListener("pointerdown", (event) => {
          if (isEditorPicker(event.target)) openEditorPicker(event.target);
          else releaseEditorPicker();
        }, true);
        customisationPanel?.addEventListener("keydown", (event) => {
          if (isEditorPicker(event.target) && ["Enter", " ", "ArrowDown", "ArrowUp", "F4"].includes(event.key))
            openEditorPicker(event.target);
        }, true);
        customisationPanel?.addEventListener("keyup", (event) => {
          if (isEditorPicker(event.target) && ["Escape", "Enter"].includes(event.key)) releaseEditorPicker();
        });
        customisationPanel?.addEventListener("focusout", releaseEditorPicker);
        customisationPanel?.addEventListener("change", (event) => {
          if (isEditorPicker(event.target)) releaseEditorPicker();
        });
        window.addEventListener("focus", releaseEditorPicker);

        async function renderExactPreview(sequence = renderSequence) {
          if (!sourceReady || !isNotificationEditorVisible()) return;
          if (exactPreviewInFlight) {
            exactPreviewPending = true;
            return;
          }
          exactPreviewInFlight = true;
          livePreviewActive = false;
          updatePlaybackButton();
          try {
            previewBusy.dataset.translationKey = "rendering";
            previewBusy.refreshCustomisationTranslation?.();
            previewBusy.hidden = false;
            updateOutputs();
            await previewControlPromise?.catch(() => {});
            if (sequence !== renderSequence) return;
            const kind = activeKind;
            const sourceRevision = sourceLoadRevision;
            const prepared = await prepareDraft(true, `.achievements-live-preview-ui-${Date.now()}-${sequence}`);
            if (sequence !== renderSequence || sourceRevision !== sourceLoadRevision) return;
            if (!prepared?.ok) throw new Error(prepared?.error || text("previewFailed", "Preview could not be rendered."));
            const identity = `${kind}:${sourceRevision}:${sequence}`;
            const result = await window.api?.startLivePresetPreview?.({
              ...(kind === "san" ? { sanPreset: prepared.id } : { preset: prepared.name }),
              sampleState: previewState.value,
              isRare: previewState.value === "rare",
              isPlatinum: previewState.value === "platinum",
              showRarityPercentage: previewState.value === "rare",
              headerPath: previewHeaderPath,
              gameIconPath: previewGameIconPath,
              previewIdentity: identity,
              ...currentLivePlacement(),
            });
            if (sequence !== renderSequence || sourceRevision !== sourceLoadRevision) {
              // A new request may already own the renderer. Close only this one.
              await window.api?.closeLivePresetPreview?.({ previewIdentity: identity });
              return;
            }
            if (!result?.ok || !result.playing) throw new Error(result?.error || text("previewFailed", "Preview could not be rendered."));
            livePreviewIdentity = identity;
            previewHeaderPath = result.headerPath || previewHeaderPath;
            previewGameIconPath = result.gameIconPath || previewGameIconPath;
            livePreviewActive = true;
            playbackState = "playing";
            previewImage.style.display = "none";
            previewImage.removeAttribute("src");
            previewBusy.hidden = true;
            updateLivePlacement();
          } catch (error) {
            if (sequence === renderSequence) {
              previewBusy.hidden = false;
              previewBusy.dataset.translationKey = "";
              previewBusy.textContent = error?.message || String(error);
            }
          } finally {
            exactPreviewInFlight = false;
            updatePlaybackButton();
            if (exactPreviewPending) {
              exactPreviewPending = false;
              if (sourceReady && isNotificationEditorVisible()) scheduleExactPreview(0);
            }
          }
        }
        function scheduleExactPreview(delay = 180) {
          clearTimeout(renderTimer);
          const sequence = ++renderSequence;
          playbackState = "playing";
          updatePlaybackButton();
          if (!sourceReady || !isNotificationEditorVisible()) return;
          renderTimer = setTimeout(() => void renderExactPreview(sequence), delay);
        }
        stopPreview.addEventListener("click", async () => {
          if (!livePreviewActive || exactPreviewInFlight || previewControlPromise) return;
          const sequence = renderSequence;
          const paused = playbackState === "paused";
          const pending = (async () => {
            const result = paused
              ? await window.api?.resumeLivePresetPreview?.({ previewIdentity: livePreviewIdentity, ...currentLivePlacement() })
              : await window.api?.snapshotLivePresetPreview?.({ previewIdentity: livePreviewIdentity });
            if (sequence !== renderSequence) return;
            if (!result?.ok) throw new Error(result?.error || text("previewFailed", "Preview could not be rendered."));
            playbackState = paused ? "playing" : "paused";
            updatePlaybackButton();
            updateLivePlacement();
          })();
          previewControlPromise = pending;
          try { await pending; } catch (error) {
            if (sequence === renderSequence) {
              previewBusy.dataset.translationKey = "";
              previewBusy.textContent = error?.message || String(error);
              previewBusy.hidden = false;
            }
          } finally {
            if (previewControlPromise === pending) previewControlPromise = null;
          }
        });
        replayPreview.addEventListener("click", () => scheduleExactPreview(0));
        previewState.addEventListener("change", () => {
          refreshSanPreviewOptions?.();
          scheduleExactPreview(10);
        });
        try { window.__notificationLiveVisibilityObserver?.disconnect(); } catch {}
        const liveVisibilityObserver = new IntersectionObserver(updateLivePlacement, { threshold: [0, 0.99, 1] });
        liveVisibilityObserver.observe(previewViewport);
        window.__notificationLiveVisibilityObserver = liveVisibilityObserver;
        try { window.__notificationLiveResizeObserver?.disconnect(); } catch {}
        const liveResizeObserver = new ResizeObserver(updateLivePlacement);
        liveResizeObserver.observe(previewViewport);
        window.__notificationLiveResizeObserver = liveResizeObserver;
        window.addEventListener("resize", updateLivePlacement);
        window.addEventListener("scroll", updateLivePlacement, { capture: true, passive: true });
        const deactivateLivePreview = () => {
          clearTimeout(renderTimer);
          renderSequence += 1;
          exactPreviewPending = false;
          livePreviewActive = false;
          previewImage.removeAttribute("src");
          previewImage.style.display = "none";
          releaseEditorPicker();
          updatePlaybackButton();
        };
        window.addEventListener("notification-customisation:settings-closed", deactivateLivePreview);
        notificationDisclosure.addEventListener("toggle", () => {
          if (!notificationDisclosure.open) {
            deactivateLivePreview();
            void window.api?.closeLivePresetPreview?.();
            notificationScrollPanel?.style.setProperty("--notification-sticky-stack-height", "0px");
            return;
          }
          updateStickyPreviewOffset();
          scheduleExactPreview(10);
        });
        try { window.__notificationPreviewVisibilityObserver?.disconnect(); } catch {}
        const previewVisibilityObserver = new IntersectionObserver((entries) => {
          if (entries[0]?.isIntersecting && sourceReady && !livePreviewActive && !exactPreviewInFlight) scheduleExactPreview(10);
        }, { threshold: 0.05 });
        previewVisibilityObserver.observe(previewShell);
        window.__notificationPreviewVisibilityObserver = previewVisibilityObserver;
        if (!window.__notificationObserverPagehideBound) {
          window.__notificationObserverPagehideBound = true;
          window.addEventListener("pagehide", () => {
            try { window.__notificationStickyResizeObserver?.disconnect(); } catch {}
            try { window.__notificationLiveResizeObserver?.disconnect(); } catch {}
            try { window.__notificationLiveVisibilityObserver?.disconnect(); } catch {}
            try { window.__notificationPreviewVisibilityObserver?.disconnect(); } catch {}
          });
        }
        const refreshPreviewTab = () => {
          setTimeout(() => { releaseEditorPicker(); scheduleExactPreview(10); }, 0);
        };
        document.getElementById("tab-customisation")?.addEventListener("click", refreshPreviewTab);
        document.getElementById("tab-notification")?.addEventListener("click", refreshPreviewTab);
        document.getElementById("notificationTab")?.addEventListener("click", (e) => {
          if (e.target?.closest?.(".ds-seg-btn")) refreshPreviewTab();
        });
        updatePlaybackButton();
        mode.addEventListener("change", async () => {
          if (mode.value !== "existing") format.value = "san";
          else if (
            format.value === "san" &&
            !sources.some((source) => source.type === "san" && !source.template)
          )
            format.value = "native";
          populateSourceOptions();
          base.disabled = false;
          reroll.classList.toggle(
            "hidden",
            !["random", "scratch"].includes(mode.value),
          );
          await loadSource({ randomize: mode.value === "random" });
        });
        format.addEventListener("change", async () => {
          if (format.value === "native" && mode.value !== "existing") {
            mode.value = "existing";
          }
          if (
            format.value === "san" &&
            mode.value === "existing" &&
            !sources.some((source) => source.type === "san" && !source.template)
          ) {
            mode.value = "scratch";
          }
          populateSourceOptions();
          base.disabled = false;
          reroll.classList.toggle(
            "hidden",
            !["random", "scratch"].includes(mode.value),
          );
          await loadSource({ randomize: mode.value === "random" });
        });
        base.addEventListener(
          "change",
          () => void loadSource({ randomize: mode.value === "random" }),
        );
        reroll.addEventListener("click", async () => {
          await loadSource({ randomize: true });
        });
        reset.addEventListener("click", () => {
          showStatus("", "");
          void loadSource();
        });
        save.addEventListener("click", async () => {
          if (save.disabled || !sourceReady || saveInFlight) return;
          const savedKind = activeKind;
          const savedRevision = sourceLoadRevision;
          const sourceControls = [mode, format, base, reroll, reset, test];
          const disabledStates = sourceControls.map((control) => control.disabled);
          const nameWasDisabled = name.disabled;
          const editorWasInert = editor.inert;
          saveInFlight = true;
          sourceControls.forEach((control) => { control.disabled = true; });
          name.disabled = true;
          editor.inert = true;
          save.disabled = true;
          try {
            const result = await prepareDraft(false);
            if (result?.ok) {
              showStatus(
                result.updated ? "updated" : "saved",
                result.updated
                  ? "Preset updated. The next notification uses the new design."
                  : "Preset saved. It is now available in the Notification tab.",
              );
            } else {
              showStatus(
                "saveFailed",
                "Preset could not be saved.",
                result?.error,
              );
            }
            if (result?.ok) {
              const sourceIndex = sources.findIndex((source) =>
                savedKind === "san"
                  ? source.type === "san" && source.id === result.id
                  : source.type === "native" &&
                    source.category === "users" &&
                    source.name === result.name,
              );
              if (sourceIndex < 0) {
                sources.push(
                  savedKind === "san"
                    ? {
                        type: "san",
                        id: result.id,
                        fileName: `${result.name}.san`,
                        name: `SAN - ${result.name}`,
                      }
                    : { type: "native", category: "users", name: result.name },
                );
              }
              const selectedIndex =
                sourceIndex < 0 ? sources.length - 1 : sourceIndex;
              if (savedRevision === sourceLoadRevision) {
                mode.value = "existing";
                populateSourceOptions(selectedIndex);
                reroll.classList.add("hidden");
                await loadSource();
              }
              await ensurePresetOptionsLoaded(true).catch(() => {});
              await populateSanPresetControls(getCachedPreferences()).catch(
                () => {},
              );
              syncSettingsToModal({ skipSanPresetLoad: false, skipAppTheme: true });
            }
          } catch (error) {
            showStatus("", "", error?.message || String(error));
          } finally {
            saveInFlight = false;
            sourceControls.forEach((control, index) => {
              control.disabled = disabledStates[index];
            });
            name.disabled = nameWasDisabled;
            editor.inert = editorWasInert || !sourceReady;
            save.disabled = !sourceReady;
            test.disabled = !sourceReady;
          }
        });
        test.addEventListener("click", async () => {
          if (!sourceReady || test.disabled) return;
          const testKind = activeKind;
          const testState = previewState.value;
          const trophyModeEnabled = getCachedPreferences()?.trophyModeEnabled === true;
          const testPosition =
            testState === "platinum"
              ? document.getElementById("settings-platinumPositionDropdown")?.value || "center-bottom"
              : testState === "rare"
              ? document.getElementById("settings-rarePositionDropdown")?.value ||
                document.getElementById("settings-positionDropdown")?.value ||
                "center-bottom"
              : document.getElementById("settings-positionDropdown")?.value || "center-bottom";
          const testSound =
            testState === "platinum"
              ? document.getElementById("settings-platinumSoundSelect")?.value || "mute"
              : testState === "rare"
              ? document.getElementById("settings-rareSoundSelect")?.value || "mute"
              : "mute";
          showStatus("preparingTest", "Preparing the real notification…");
          let result;
          try {
            result = await prepareDraft(
              true,
              ".achievements-live-preview-test",
            );
          } catch (error) {
            showStatus(
              "testFailed",
              "Preset test could not be prepared.",
              error?.message || String(error),
            );
            return;
          }
          if (!result?.ok) {
            showStatus(
              "testFailed",
              "Preset test could not be prepared.",
              result?.error,
            );
            return;
          }
          stopUiAudioPlayback();
          const testOptions = {
            preset: testKind === "san" ? "default" : result.name,
            useSanPreset: testKind === "san",
            sanPreset: testKind === "san" ? result.id : "",
            testPreset: true,
            usePresetLayout: true,
            isRare: testState === "rare",
            isPlatinum: testState === "platinum",
            rarityPct:
              testState === "rare" ? (trophyModeEnabled ? 35 : 4.2) : null,
            rarityTier: testState === "rare" ? "silver" : "",
            previewState: testState,
            showRarityPercentage: testState === "rare",
            position: testPosition,
            sound: testSound,
            scale: 1,
          };
          if (testState === "platinum") {
            window.api?.showTestPlatinumNotification?.(testOptions);
          } else if (testState === "rare") {
            window.api?.showTestRareNotification?.(testOptions);
          } else {
            window.api?.showTestNotification?.(testOptions);
          }
          showStatus("testShown", "Real preset test opened.");
        });
        reroll.classList.add("hidden");
        await loadSource();
      }
      window.renderNotificationCustomisationEditor = renderNotificationCustomisationEditor;
