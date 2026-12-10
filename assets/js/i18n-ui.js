(function () {
  "use strict";

  var THEME_KEY = "net_theme_v1";

  function getSavedTheme() {
    try {
      var saved = localStorage.getItem(THEME_KEY);
      if (saved === "night" || saved === "day") {
        return saved;
      }
    } catch (_) {}
    return "day";
  }

  function applyTheme(theme) {
    var mode = theme === "night" ? "night" : "day";
    document.documentElement.setAttribute("data-theme", mode);
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch (_) {}
    var sunIcon = document.getElementById("sunIcon");
    var moonIcon = document.getElementById("moonIcon");
    var themeBtn = document.getElementById("themeBtn");
    if (sunIcon) {
      sunIcon.toggleAttribute("hidden", mode === "day");
    }
    if (moonIcon) {
      moonIcon.toggleAttribute("hidden", mode === "night");
    }
    if (themeBtn) {
      var labels = window.NET_UI || {};
      themeBtn.setAttribute(
        "aria-label",
        mode === "night" ? (labels.themeLight || "Switch to light mode") : (labels.themeDark || "Switch to dark mode")
      );
    }
  }

  function initHeader() {
    applyTheme(getSavedTheme());

    var themeBtn = document.getElementById("themeBtn");
    if (themeBtn) {
      themeBtn.addEventListener("click", function () {
        var cur = document.documentElement.getAttribute("data-theme");
        applyTheme(cur === "night" ? "day" : "night");
      });
    }

    var langSelect = document.getElementById("langSelect");
    if (langSelect) {
      langSelect.addEventListener("change", function () {
        var code = langSelect.value || "en";
        var target = code === "en" ? "/" : "/" + code + "/";
        if (window.location.pathname !== target) {
          window.location.href = target;
        }
      });
    }

    var navToggle = document.getElementById("navToggle");
    var mainNav = document.getElementById("mainNav");
    if (navToggle && mainNav) {
      navToggle.addEventListener("click", function () {
        var isOpen = mainNav.classList.toggle("open");
        navToggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    }
  }

  function registerSW() {
    if ("serviceWorker" in navigator && window.location.protocol === "https:") {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    }
  }

  window.netCopyText = function (text, btnEl, doneLabel) {
    if (!text) return;
    var orig = btnEl ? btnEl.textContent : "";
    function finish() {
      if (!btnEl) return;
      btnEl.textContent = doneLabel || (window.NET_UI && window.NET_UI.copied) || "Copied";
      setTimeout(function () {
        btnEl.textContent = orig;
      }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(finish).catch(function () {
        finish();
      });
    } else {
      finish();
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      initHeader();
      registerSW();
    });
  } else {
    initHeader();
    registerSW();
  }
})();
