// Cortana Show standalone build (based on Mobile v0.3.9 / 231b856).
// Do NOT check SpiritWolf92/cortana_mobile releases — Mobile's updater stays isolated from Show.
(function () {
  const APP_VERSION = "0.3.9";
  const SHOW_VERSION = `${APP_VERSION}-show`;
  const GITHUB_REPO = null;

  function init() {
    const verEl = document.getElementById("meta-app-version");
    if (verEl) verEl.textContent = `v${SHOW_VERSION}`;

    const statusEl = document.getElementById("meta-update-status");
    if (statusEl) statusEl.textContent = "Managed separately (Cortana Show)";

    const btnCheck = document.getElementById("btn-check-updates");
    if (btnCheck) {
      btnCheck.addEventListener("click", () => {
        const el = document.getElementById("meta-update-status");
        if (el) el.textContent = "Updates disabled on Cortana Show standalone build.";
      });
    }

    const banner = document.getElementById("update-banner");
    if (banner) banner.classList.add("hidden");
  }

  window.CortanaUpdater = {
    version: SHOW_VERSION,
    repo: GITHUB_REPO,
    showStandalone: true,
    checkForUpdates: async () => null
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
