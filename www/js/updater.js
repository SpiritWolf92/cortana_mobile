// Built-in GitHub Releases update checker for Cortana Mobile Companion.
// Bump APP_VERSION right before tagging a new release (e.g. git tag v0.2.0 && git push --tags).
(function () {
  const APP_VERSION = "0.3.11";
  const GITHUB_REPO = "SpiritWolf92/cortana_mobile";
  const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const DISMISS_KEY = "cortana_update_dismissed_tag";

  function parseVersion(raw) {
    return String(raw || "")
      .trim()
      .replace(/^v/i, "")
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  }

  function isNewer(latestTag, currentVersion) {
    const a = parseVersion(latestTag);
    const b = parseVersion(currentVersion);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av > bv) return true;
      if (av < bv) return false;
    }
    return false;
  }

  function showBanner(tag, downloadUrl) {
    const banner = document.getElementById("update-banner");
    const label = document.getElementById("update-banner-text");
    const link = document.getElementById("update-download-link");
    if (!banner || !label || !link) return;
    label.textContent = `UPDATE AVAILABLE // ${tag}`;
    link.href = downloadUrl;
    banner.classList.remove("hidden");
  }

  function hideBanner() {
    const banner = document.getElementById("update-banner");
    if (banner) banner.classList.add("hidden");
  }

  async function checkForUpdates({ manual = false } = {}) {
    const statusEl = document.getElementById("meta-update-status");
    if (statusEl && manual) statusEl.textContent = "Checking GitHub…";

    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store"
      });

      if (!res.ok) {
        if (manual && statusEl) {
          statusEl.textContent =
            res.status === 404
              ? "No release published yet (or repo is private)."
              : `GitHub returned HTTP ${res.status}.`;
        }
        return null;
      }

      const data = await res.json();
      const latestTag = data.tag_name || "";
      const apkAsset = (data.assets || []).find((a) =>
        String(a.name || "").toLowerCase().endsWith(".apk")
      );
      const downloadUrl =
        (apkAsset && apkAsset.browser_download_url) ||
        data.html_url ||
        `https://github.com/${GITHUB_REPO}/releases`;

      if (latestTag && isNewer(latestTag, APP_VERSION)) {
        const dismissed = localStorage.getItem(DISMISS_KEY);
        if (manual || dismissed !== latestTag) {
          showBanner(latestTag, downloadUrl);
        }
        if (statusEl) statusEl.textContent = `Update ${latestTag} available`;
        return { updateAvailable: true, tag: latestTag, url: downloadUrl };
      }

      hideBanner();
      if (statusEl) statusEl.textContent = `Up to date (v${APP_VERSION})`;
      return { updateAvailable: false, tag: latestTag || `v${APP_VERSION}` };
    } catch (_) {
      if (manual && statusEl) statusEl.textContent = "Offline — couldn't reach GitHub.";
      return null;
    }
  }

  function init() {
    const verEl = document.getElementById("meta-app-version");
    if (verEl) verEl.textContent = `v${APP_VERSION}`;

    const btnCheck = document.getElementById("btn-check-updates");
    if (btnCheck) {
      btnCheck.addEventListener("click", () => checkForUpdates({ manual: true }));
    }

    const btnDismiss = document.getElementById("btn-dismiss-update");
    if (btnDismiss) {
      btnDismiss.addEventListener("click", () => {
        const label = document.getElementById("update-banner-text");
        const m = label && label.textContent.match(/\/\/\s*(\S+)/);
        if (m) localStorage.setItem(DISMISS_KEY, m[1]);
        hideBanner();
      });
    }

    // Silent background check shortly after launch.
    setTimeout(() => checkForUpdates({ manual: false }), 1500);
  }

  window.CortanaUpdater = {
    version: APP_VERSION,
    repo: GITHUB_REPO,
    checkForUpdates
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
