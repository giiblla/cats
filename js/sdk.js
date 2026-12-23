window.GameModules.register("sdk", (GM) => {
  const cfg = Object.assign({
    starsBackendUrl: "",
    adsgramRewardedBlockId: "",
    adsgramInterstitialBlockId: "",
    debug: false,
    interstitialCooldownMs: 150000,
    saveKey: "paws_patches_save_v8"
  }, window.GAME_CONFIG || {});

  const isDebug = Boolean(GM.isDebug || cfg.debug);

  function detectTelegram() {
    try {
      const tgApp = window.Telegram && window.Telegram.WebApp;
      if (tgApp && typeof tgApp.initData === "string" && tgApp.initData.length > 0) {
        return true;
      }
      const query = (window.location.search || "") + "&" + (window.location.hash || "");
      return /tgWebAppData=/.test(query);
    } catch (_) {
      return false;
    }
  }

  const PLATFORM = detectTelegram() ? "telegram" : "standalone";
  let isRealSdk = false;
  let readyCalled = false;
  let lastInterstitialAt = 0;
  let platformLang = null;
  let tg = null;
  let adsgramRewarded = null;
  let adsgramInterstitial = null;

  function safeStorageGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function safeStorageSet(key, val) {
    try { localStorage.setItem(key, val); } catch (_) {}
  }

  function pauseGame(on) {
    const core = GM.get("core");
    if (core && typeof core.setPaused === "function") {
      core.setPaused(on, "ad");
    }
  }

  function applyTelegramSafeArea(webApp) {
    try {
      const sa = webApp.safeAreaInset || {};
      const csa = webApp.contentSafeAreaInset || {};
      const top = Math.max(sa.top || 0, csa.top || 0);
      const bot = Math.max(sa.bottom || 0, csa.bottom || 0);
      document.documentElement.style.setProperty("--tg-safe-top", top + "px");
      document.documentElement.style.setProperty("--tg-safe-bottom", bot + "px");
    } catch (_) {}
  }

  function getCatalogSync() {
    const i18n = GM.get("i18n");
    const t = (k, fb) => (i18n && typeof i18n.t === "function" ? i18n.t(k) : fb);
    return [
      { id: "paws_10",      icon: "🐾", stars: 15, price: "15 ★", title: t("products.paws_10.title", "10 Golden Paws"),      desc: t("products.paws_10.desc", "") },
      { id: "starter_pack", icon: "🎁", stars: 25, price: "25 ★", title: t("products.starter_pack.title", "Starter Pack"),   desc: t("products.starter_pack.desc", "") },
      { id: "paws_50",      icon: "💎", stars: 50, price: "50 ★", title: t("products.paws_50.title", "50 Golden Paws"),      desc: t("products.paws_50.desc", "") },
      { id: "no_ads",       icon: "✨", stars: 75, price: "75 ★", title: t("products.no_ads.title", "Remove Ads"),           desc: t("products.no_ads.desc", "") }
    ];
  }

  async function init() {
    if (PLATFORM === "telegram" && window.Telegram && window.Telegram.WebApp) {
      tg = window.Telegram.WebApp;
      isRealSdk = true;
      try {
        tg.ready();
        tg.expand();
        if (tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code) {
          platformLang = tg.initDataUnsafe.user.language_code;
        }
        applyTelegramSafeArea(tg);
        if (typeof tg.onEvent === "function") {
          tg.onEvent("safeAreaChanged", () => applyTelegramSafeArea(tg));
          tg.onEvent("contentSafeAreaChanged", () => applyTelegramSafeArea(tg));
        }
      } catch (e) {
        GM.log && GM.log("WARN", "Telegram WebApp init warning", e);
      }

      if (window.Adsgram && typeof window.Adsgram.init === "function") {
        try {
          if (cfg.adsgramRewardedBlockId) {
            adsgramRewarded = window.Adsgram.init({ blockId: String(cfg.adsgramRewardedBlockId) });
          }
          if (cfg.adsgramInterstitialBlockId) {
            adsgramInterstitial = window.Adsgram.init({ blockId: String(cfg.adsgramInterstitialBlockId) });
          }
        } catch (e) {
          GM.log && GM.log("WARN", "Adsgram init warning", e);
        }
      }
    }
    return isRealSdk;
  }

  function ready() {
    if (readyCalled) return;
    readyCalled = true;
    try {
      if (PLATFORM === "telegram" && tg && typeof tg.ready === "function") {
        tg.ready();
      }
    } catch (_) {}
  }

  function gameplayStart() {}
  function gameplayStop() {}

  async function saveCloud(state) {
    if (!state) return;
    const raw = JSON.stringify(state);
    safeStorageSet(cfg.saveKey, raw);
    if (PLATFORM === "telegram" && tg && tg.CloudStorage && raw.length <= 4096) {
      try {
        tg.CloudStorage.setItem(cfg.saveKey, raw, () => {});
      } catch (_) {}
    }
  }

  async function loadCloud() {
    let localObj = null;
    const localRaw = safeStorageGet(cfg.saveKey);
    if (localRaw) {
      try { localObj = JSON.parse(localRaw); } catch (_) {}
    }

    if (PLATFORM === "telegram" && tg && tg.CloudStorage) {
      const cloudObj = await new Promise((resolve) => {
        try {
          tg.CloudStorage.getItem(cfg.saveKey, (err, val) => {
            if (err || !val) return resolve(null);
            try { resolve(JSON.parse(val)); } catch (_) { resolve(null); }
          });
        } catch (_) {
          resolve(null);
        }
      });
      if (cloudObj && localObj) {
        const cTs = Number.isFinite(cloudObj.updatedAt) ? cloudObj.updatedAt : 0;
        const lTs = Number.isFinite(localObj.updatedAt) ? localObj.updatedAt : 0;
        return cTs >= lTs ? cloudObj : localObj;
      }
      return cloudObj || localObj;
    }

    return localObj;
  }

  function submitScores() {}

  function showRewarded(onReward, onClose, onError) {
    const core = GM.get("core");
    const fail = () => {
      if (typeof onError === "function") onError();
      if (typeof onClose === "function") onClose();
    };

    if (core && core.state && core.state.noAds) {
      if (typeof onReward === "function") onReward();
      if (typeof onClose === "function") onClose();
      return;
    }

    if (PLATFORM === "telegram" && adsgramRewarded) {
      pauseGame(true);
      adsgramRewarded.show()
        .then((res) => {
          pauseGame(false);
          if (res && res.done) {
            if (typeof onReward === "function") onReward();
            if (typeof onClose === "function") onClose();
          } else {
            fail();
          }
        })
        .catch(() => {
          pauseGame(false);
          fail();
        });
      return;
    }

    if (isDebug) {
      if (typeof onReward === "function") onReward();
      if (typeof onClose === "function") onClose();
      return;
    }

    fail();
  }

  function showInterstitial(onClose) {
    const core = GM.get("core");
    if (core && core.state && core.state.noAds) {
      if (typeof onClose === "function") onClose();
      return;
    }
    const now = Date.now();
    if (now - lastInterstitialAt < cfg.interstitialCooldownMs) {
      if (typeof onClose === "function") onClose();
      return;
    }

    if (PLATFORM === "telegram" && adsgramInterstitial) {
      lastInterstitialAt = now;
      pauseGame(true);
      adsgramInterstitial.show()
        .catch(() => {})
        .finally(() => {
          pauseGame(false);
          if (typeof onClose === "function") onClose();
        });
      return;
    }

    if (typeof onClose === "function") onClose();
  }

  async function getCatalog() {
    return getCatalogSync();
  }

  function hasStarsBackend() {
    return Boolean(cfg.starsBackendUrl && String(cfg.starsBackendUrl).trim().length > 0);
  }

  async function buyItem(productId) {
    if (PLATFORM === "telegram") {
      if (!hasStarsBackend()) {
        return { ok: false, reason: "coming_soon" };
      }
      if (!tg || typeof tg.openInvoice !== "function") {
        return { ok: false, reason: "unavailable" };
      }
      try {
        const resp = await fetch(cfg.starsBackendUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId,
            initData: tg.initData || ""
          })
        });
        if (!resp.ok) return { ok: false, reason: "unavailable" };
        const data = await resp.json();
        if (!data || !data.invoiceUrl) return { ok: false, reason: "unavailable" };
        return await new Promise((resolve) => {
          tg.openInvoice(data.invoiceUrl, (status) => {
            if (status === "paid") resolve({ ok: true, demo: false, productId });
            else resolve({ ok: false, reason: status || "cancelled" });
          });
        });
      } catch (_) {
        return { ok: false, reason: "unavailable" };
      }
    }

    if (isDebug) {
      return { ok: true, demo: true, productId };
    }
    return { ok: false, reason: "unavailable" };
  }

  async function restorePurchases() {
    return [];
  }

  return {
    init,
    initAsync: init, // Alias for compatibility with older boot.js
    ready,
    gameplayStart,
    gameplayStop,
    isReal: () => isRealSdk,
    isTelegram: () => PLATFORM === "telegram",
    hasStarsBackend,
    getPlatform: () => PLATFORM,
    getPlatformLang: () => platformLang,
    saveCloud,
    loadCloud,
    submitScores,
    showRewarded,
    showInterstitial,
    getCatalog,
    buyItem,
    purchase: buyItem,
    restorePurchases
  };
});
