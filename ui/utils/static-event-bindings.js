(() => {
  const call = (name, ...args) => {
    const fn = window[name];
    if (typeof fn === "function") return fn(...args);
    return undefined;
  };

  const on = (id, event, handler) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener(event, handler);
  };

  on("platformGuideEnablerIssuesBtn", "click", () =>
    call(
      "openSettingsExternalUrl",
      "https://github.com/Roschach96/Achievement-Enabler/issues",
    ),
  );

  on("heroHeaderRedownloadBtn", "click", () =>
    call("redownloadSelectedGameHeader"),
  );
  on("heroHeaderEditBtn", "click", () => call("showCustomHeaderEditor"));
  on("customHeaderChooseBtn", "click", () =>
    call("chooseCustomHeaderImage"),
  );
  on("customHeaderClearBtn", "click", () => call("clearCustomHeaderImage"));
  on("customHeaderCancelBtn", "click", () =>
    call("closeCustomHeaderEditor", true),
  );

  on("edit-btn", "click", () => call("showCustomCoverEditor"));
  on("redownload-cover-btn", "click", () => call("redownloadGameCover"));
  on("customCoverChooseBtn", "click", () => call("chooseCustomCoverImage"));
  on("customCoverClearBtn", "click", () => call("clearCustomCoverImage"));
  on("customCoverCancelBtn", "click", () => call("closeCustomCoverEditor"));
})();
