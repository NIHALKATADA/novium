"use strict";

/* rAF-throttled 5-point safe polygon + hover intent for dashboard dropdown menus. */
(function initDashboardHoverIntent() {
  const menus = [
    { detailsId: "dashboardViewMode", popupId: "dashboardViewOptions" },
    { detailsId: "dashboardSortMenu", popupId: "dashboardSortIcons" },
  ];

  let lastExit = null;
  let lastExitTime = 0;
  let moveFrame = 0;
  let lastPointer = null;

  function pointInPolygon(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      const intersect =
        yi > pt.y !== yj > pt.y &&
        pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-6) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function fivePointCone(origin, rect, pad = 14) {
    const midX = rect.left + rect.width * 0.5;
    return [
      [origin.x - 8, origin.y],
      [rect.left - pad, rect.top],
      [midX, rect.top - pad],
      [rect.right + pad, rect.top],
      [origin.x + 8, origin.y],
    ];
  }

  function evaluateMove() {
    moveFrame = 0;
    if (!lastPointer || !lastExit || performance.now() - lastExitTime > 450) return;
    const activeMenu = menus
      .map(({ detailsId, popupId }) => ({
        details: document.getElementById(detailsId),
        popup: document.getElementById(popupId),
      }))
      .find(({ details, popup }) => details?.open && popup);
    if (!activeMenu) return;
    const rect = activeMenu.popup.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const inCone = pointInPolygon(lastPointer, fivePointCone(lastExit, rect));
    if (inCone && performance.now() - lastExitTime >= 50) {
      activeMenu.details.dataset.hoverIntent = "active";
    } else {
      delete activeMenu.details.dataset.hoverIntent;
    }
  }

  const onLeave = (event) => {
    const summary = event.target?.closest?.(
      "#dashboardViewMode > summary, #dashboardSortMenu > summary",
    );
    if (!summary) return;
    lastExit = { x: event.clientX, y: event.clientY };
    lastExitTime = performance.now();
  };

  const onMove = (event) => {
    if (!lastExit || performance.now() - lastExitTime > 450) return;
    lastPointer = { x: event.clientX, y: event.clientY };
    if (!moveFrame) moveFrame = requestAnimationFrame(evaluateMove);
  };

  document.addEventListener("pointerleave", onLeave, true);
  document.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pagehide", () => {
    cancelAnimationFrame(moveFrame);
    moveFrame = 0;
    document.removeEventListener("pointerleave", onLeave, true);
    document.removeEventListener("pointermove", onMove);
  }, { once: true });
})();
