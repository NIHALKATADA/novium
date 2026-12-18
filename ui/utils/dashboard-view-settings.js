"use strict";
(function expose(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DashboardViewSettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const keys = Object.freeze(["collections", "configs", "lastPlayed", "almostComplete", "recentUnlocks"]);
  const shelfKeys = Object.freeze(["lastPlayed", "almostComplete", "recentUnlocks"]);
  const valid = value => typeof value === "string" && value.length > 0 && value.split(",").length <= keys.length &&
    new Set(value.split(",")).size === value.split(",").length && value.split(",").every(key => keys.includes(key));
  const normalize = value => {
    const raw = Array.isArray(value) ? value : String(value || "").split(",");
    const out = [];
    for (const item of raw) {
      const k = String(item || "").trim();
      if (keys.includes(k) && !out.includes(k)) out.push(k);
    }
    return out;
  };
  function migrate(mode, prefs = {}) {
    if (mode !== "configs" && mode !== "collections") return [...keys];
    const sections = prefs.dashboardHomeSections ? keys.slice(2).filter((key, i) =>
      prefs[["dashboardSectionRecentlyPlayed", "dashboardSectionAlmostComplete", "dashboardSectionRecentUnlocks"][i]] !== false) : [];
    return [mode, ...sections];
  }
  function toggle(value, key) {
    const current = normalize(value);
    if (key === "all") return [...keys];
    if (!keys.includes(key)) return current;
    const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key];
    return normalize(next.length ? next : current);
  }
  function move(value, key, dir = 0) {
    const current = normalize(value);
    const activeShelves = current.filter(k => shelfKeys.includes(k));
    const idx = activeShelves.indexOf(key);
    if (idx < 0 || !dir) return current;
    const nextIdx = Math.max(0, Math.min(activeShelves.length - 1, idx + (dir < 0 ? -1 : 1)));
    if (nextIdx === idx) return current;
    const reordered = [...activeShelves];
    reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, key);
    let cursor = 0;
    return current.map(k => (shelfKeys.includes(k) ? reordered[cursor++] : k));
  }
  return { keys, shelfKeys, valid, normalize, migrate, toggle, move };
});
