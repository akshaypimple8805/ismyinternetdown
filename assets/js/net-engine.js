(function () {
  "use strict";

  function ui() {
    return window.NET_UI || {};
  }

  function timedFetch(url, opts, timeoutMs) {
    var ctrl = new AbortController();
    var t0 = performance.now();
    var timer = setTimeout(function () {
      ctrl.abort();
    }, timeoutMs || 4500);
    var cfg = Object.assign({ cache: "no-store", signal: ctrl.signal }, opts || {});
    return fetch(url, cfg)
      .then(function (resp) {
        clearTimeout(timer);
        return {
          ok: true,
          ms: Math.max(1, Math.round(performance.now() - t0)),
          status: resp.status,
          type: resp.type,
          redirected: Boolean(resp.redirected),
          resp: resp
        };
      })
      .catch(function (err) {
        clearTimeout(timer);
        return {
          ok: false,
          ms: Math.max(1, Math.round(performance.now() - t0)),
          error: (err && err.name) || "NetworkError"
        };
      });
  }

  function probeDoH(endpoint) {
    return timedFetch(
      endpoint,
      { headers: { Accept: "application/dns-json" } },
      4500
    ).then(function (res) {
      if (!res.ok) return { ok: false, ms: res.ms, status: 0, captive: false };
      return res.resp
        .text()
        .then(function (txt) {
          try {
            var parsed = JSON.parse(txt);
            var validDns = parsed && typeof parsed.Status === "number";
            return {
              ok: validDns && parsed.Status === 0,
              ms: res.ms,
              status: res.status,
              captive: !validDns
            };
          } catch (_) {
            return { ok: false, ms: res.ms, status: res.status, captive: true };
          }
        })
        .catch(function () {
          return { ok: false, ms: res.ms, status: res.status, captive: false };
        });
    });
  }

  function probeNoCors(url) {
    return timedFetch(url, { mode: "no-cors" }, 4500);
  }

  function renderSparkline(svgEl, samples) {
    if (!svgEl) return;
    if (!samples || samples.length === 0) {
      svgEl.innerHTML = "";
      return;
    }
    var w = 600;
    var h = 74;
    var padX = 8;
    var padY = 10;
    var valid = samples.filter(function (s) {
      return s.ok;
    });
    var maxMs = Math.max(
      120,
      valid.reduce(function (m, s) {
        return Math.max(m, s.ms);
      }, 40)
    );
    var n = samples.length;
    var stepX = n > 1 ? (w - padX * 2) / (n - 1) : 0;
    var pts = [];
    var dots = [];
    samples.forEach(function (s, idx) {
      var x = Math.round((padX + idx * stepX) * 10) / 10;
      var y = s.ok
        ? Math.round((h - padY - Math.min(1, s.ms / maxMs) * (h - padY * 2)) * 10) / 10
        : h - 8;
      pts.push(x + "," + y);
      var fill = s.ok ? "var(--ok)" : "var(--err)";
      dots.push('<circle cx="' + x + '" cy="' + y + '" r="3.4" fill="' + fill + '"/>');
    });
    var poly = pts.length > 1
      ? '<polyline fill="none" stroke="var(--brand)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" points="' + pts.join(" ") + '"/>'
      : "";
    svgEl.innerHTML = poly + dots.join("");
  }

  function calcStats(samples) {
    var okVals = samples.filter(function (s) { return s.ok; }).map(function (s) { return s.ms; });
    var drops = samples.length - okVals.length;
    var avg = okVals.length
      ? Math.round(okVals.reduce(function (a, b) { return a + b; }, 0) / okVals.length)
      : null;
    var jitter = 0;
    if (okVals.length > 1) {
      var diffs = 0;
      for (var i = 1; i < okVals.length; i++) {
        diffs += Math.abs(okVals[i] - okVals[i - 1]);
      }
      jitter = Math.round(diffs / (okVals.length - 1));
    }
    var lossPct = samples.length ? Math.round((drops / samples.length) * 1000) / 10 : 0;
    return { avg: avg, jitter: jitter, lossPct: lossPct, drops: drops, total: samples.length };
  }

  function getNetworkInfoSummary() {
    var labels = ui();
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var online = navigator.onLine;
    if (!conn) {
      return {
        label: online ? (labels.linkActive || "Browser Online") : (labels.linkOffline || "Browser Offline"),
        detail: "navigator.onLine = " + String(online)
      };
    }
    var parts = [];
    if (conn.effectiveType) parts.push(conn.effectiveType.toUpperCase());
    if (typeof conn.downlink === "number" && conn.downlink > 0) parts.push(conn.downlink + " Mbps");
    if (typeof conn.rtt === "number" && conn.rtt > 0) parts.push("RTT ~" + conn.rtt + "ms");
    return {
      label: online ? (parts[0] || (labels.linkActive || "Active Link")) : (labels.linkOffline || "Browser Offline"),
      detail: parts.join(" / ") || ("onLine: " + String(online))
    };
  }

  function initHomeDashboard() {
    var root = document.getElementById("netConsole");
    if (!root) return;

    var labels = ui();
    var orb = document.getElementById("verdictOrb");
    var titleEl = document.getElementById("verdictTitle");
    var detailEl = document.getElementById("verdictDetail");
    var retestBtn = document.getElementById("retestBtn");
    var copySnapBtn = document.getElementById("copySnapBtn");

    var kpiLinkCard = document.getElementById("kpiLinkCard");
    var kpiLinkVal = document.getElementById("kpiLinkVal");
    var kpiLinkSub = document.getElementById("kpiLinkSub");

    var kpiPingCard = document.getElementById("kpiPingCard");
    var kpiPingVal = document.getElementById("kpiPingVal");
    var kpiPingSub = document.getElementById("kpiPingSub");

    var kpiDnsCard = document.getElementById("kpiDnsCard");
    var kpiDnsVal = document.getElementById("kpiDnsVal");
    var kpiDnsSub = document.getElementById("kpiDnsSub");

    var kpiPortalCard = document.getElementById("kpiPortalCard");
    var kpiPortalVal = document.getElementById("kpiPortalVal");
    var kpiPortalSub = document.getElementById("kpiPortalSub");

    var probeMatrix = document.getElementById("probeMatrix");
    var sparkSvg = document.getElementById("sparkSvg");
    var sparkStats = document.getElementById("sparkStats");

    var history = [];
    var latestSnapshot = "";
    var running = false;

    function setCardState(el, state) {
      if (!el) return;
      el.classList.remove("state-ok", "state-warn", "state-err");
      if (state) el.classList.add("state-" + state);
    }

    function runTriage() {
      if (running) return;
      running = true;
      if (retestBtn) retestBtn.disabled = true;

      var linkInfo = getNetworkInfoSummary();
      if (kpiLinkVal) kpiLinkVal.textContent = linkInfo.label;
      if (kpiLinkSub) kpiLinkSub.textContent = linkInfo.detail;
      setCardState(kpiLinkCard, navigator.onLine ? "ok" : "err");

      var tToken = Date.now() + "-" + Math.floor(Math.random() * 10000);
      var checks = [
        { name: "Local Edge / Origin", kind: "local", run: timedFetch("/robots.txt?_net_ping=" + tToken, {}, 3500) },
        { name: "Cloudflare 1.1.1.1 DoH", kind: "doh", run: probeDoH("https://cloudflare-dns.com/dns-query?name=example.com&type=A&_=" + tToken) },
        { name: "Google 8.8.8.8 DoH", kind: "doh", run: probeDoH("https://dns.google/resolve?name=example.com&type=A&_=" + tToken) },
        { name: "Cloudflare CDN Edge", kind: "edge", run: probeNoCors("https://www.cloudflare.com/favicon.ico?_=" + tToken) },
        { name: "Google Edge Reachability", kind: "edge", run: probeNoCors("https://www.google.com/favicon.ico?_=" + tToken) },
        { name: "GitHub Pages / Fastly", kind: "edge", run: probeNoCors("https://github.githubassets.com/favicons/favicon.svg?_=" + tToken) }
      ];

      Promise.all(checks.map(function (c) {
        return c.run.then(function (r) {
          return Object.assign({ name: c.name, kind: c.kind }, r);
        });
      })).then(function (results) {
        running = false;
        if (retestBtn) retestBtn.disabled = false;

        var dohRes = results.filter(function (r) { return r.kind === "doh"; });
        var edgeRes = results.filter(function (r) { return r.kind === "edge"; });
        var localRes = results.find(function (r) { return r.kind === "local"; });

        var dohUp = dohRes.filter(function (r) { return r.ok; });
        var edgeUp = edgeRes.filter(function (r) { return r.ok; });
        var anyCaptive = (localRes && localRes.redirected) || dohRes.some(function (r) { return r.captive; });

        var allOkTimes = results.filter(function (r) { return r.ok; }).map(function (r) { return r.ms; });
        var sampleMs = dohUp.length
          ? Math.round(dohUp.reduce(function (a, b) { return a + b.ms; }, 0) / dohUp.length)
          : (allOkTimes.length ? allOkTimes[0] : 0);
        history.push({ ok: edgeUp.length > 0 || dohUp.length > 0, ms: sampleMs });
        if (history.length > 18) history.shift();
        renderSparkline(sparkSvg, history);
        var stats = calcStats(history);

        if (kpiPingVal) {
          kpiPingVal.textContent = stats.avg !== null ? stats.avg + " ms" : "--";
        }
        if (kpiPingSub) {
          kpiPingSub.textContent = "Jitter " + stats.jitter + " ms | Loss " + stats.lossPct + "%";
        }
        if (stats.avg === null || stats.lossPct > 10) {
          setCardState(kpiPingCard, "err");
        } else if (stats.avg > 150 || stats.jitter > 35 || stats.lossPct > 0) {
          setCardState(kpiPingCard, "warn");
        } else {
          setCardState(kpiPingCard, "ok");
        }

        if (kpiDnsVal && kpiDnsSub) {
          if (dohUp.length === 2) {
            kpiDnsVal.textContent = labels.dnsHealthy || "DNS Healthy";
            kpiDnsSub.textContent = "1.1.1.1 (" + dohRes[0].ms + "ms) & 8.8.8.8 (" + dohRes[1].ms + "ms)";
            setCardState(kpiDnsCard, "ok");
          } else if (dohUp.length === 1) {
            kpiDnsVal.textContent = labels.dnsPartial || "Partial DNS";
            kpiDnsSub.textContent = dohUp[0].name + " " + dohUp[0].ms + "ms";
            setCardState(kpiDnsCard, "warn");
          } else {
            kpiDnsVal.textContent = labels.dnsFail || "DNS Unreachable";
            kpiDnsSub.textContent = "DoH resolvers failed";
            setCardState(kpiDnsCard, "err");
          }
        }

        if (kpiPortalVal && kpiPortalSub) {
          if (anyCaptive) {
            kpiPortalVal.textContent = labels.portalDetected || "Sign-In Wall";
            kpiPortalSub.textContent = labels.portalHint || "Captive Wi-Fi intercept detected";
            setCardState(kpiPortalCard, "warn");
          } else if (!navigator.onLine || (edgeUp.length === 0 && dohUp.length === 0)) {
            kpiPortalVal.textContent = labels.offlineState || "No Route";
            kpiPortalSub.textContent = labels.offlineHint || "Upstream unreachable";
            setCardState(kpiPortalCard, "err");
          } else {
            kpiPortalVal.textContent = labels.noPortal || "Clean Path";
            kpiPortalSub.textContent = edgeUp.length + "/" + edgeRes.length + " CDN routes OK";
            setCardState(kpiPortalCard, "ok");
          }
        }

        if (orb && titleEl && detailEl) {
          orb.classList.remove("ok", "warn", "err");
          if (!navigator.onLine || (edgeUp.length === 0 && dohUp.length === 0)) {
            orb.classList.add("err");
            titleEl.textContent = labels.verdictOffline || "Internet Disconnected (Offline)";
            detailEl.textContent = labels.detailOffline || "Your browser cannot reach DNS resolvers or upstream CDN endpoints. Check router power, Wi-Fi, or ISP outage.";
          } else if (anyCaptive) {
            orb.classList.add("warn");
            titleEl.textContent = labels.verdictCaptive || "Wi-Fi Connected, Captive Portal Login Required";
            detailEl.textContent = labels.detailCaptive || "Network traffic is being intercepted. Open a clean HTTP login tab to finish Wi-Fi sign-in.";
          } else if (dohUp.length === 0 && edgeUp.length > 0) {
            orb.classList.add("warn");
            titleEl.textContent = labels.verdictDns || "DNS Resolution Issue Detected";
            detailEl.textContent = labels.detailDns || "Direct cloud paths respond, but public DNS resolvers timed out. Try switching DNS to 1.1.1.1 or 8.8.8.8.";
          } else if (stats.lossPct > 2 || stats.jitter > 40) {
            orb.classList.add("warn");
            titleEl.textContent = labels.verdictDegraded || "Online with High Jitter or Packet Drops";
            detailEl.textContent = labels.detailDegraded || "Connection is live but unstable (" + stats.jitter + "ms jitter, " + stats.lossPct + "% loss).";
          } else {
            orb.classList.add("ok");
            titleEl.textContent = labels.verdictOnline || "Internet Is Online and Reachable";
            detailEl.textContent = labels.detailOnline || ("All " + (edgeUp.length + dohUp.length) + " upstream CDN and DNS checks succeeded (" + (stats.avg || sampleMs) + " ms avg).");
          }
        }

        if (probeMatrix) {
          probeMatrix.innerHTML = results.map(function (r) {
            var cls = r.ok ? (r.ms > 350 ? "warn" : "ok") : (r.captive ? "warn" : "err");
            var txt = r.ok ? r.ms + " ms" : (r.captive ? "PORTAL" : "FAIL");
            return '<div class="probe-chip"><span class="probe-name">' + r.name + '</span><span class="probe-badge ' + cls + '">' + txt + "</span></div>";
          }).join("");
        }

        if (sparkStats) {
          sparkStats.textContent = "Probes: " + stats.total + " | Avg: " + (stats.avg !== null ? stats.avg + "ms" : "--") + " | Jitter: " + stats.jitter + "ms | Loss: " + stats.lossPct + "%";
        }

        latestSnapshot = [
          "IsMyInternetDown Report (" + new Date().toISOString() + ")",
          "Verdict: " + (titleEl ? titleEl.textContent : ""),
          "Link: " + linkInfo.label + " (" + linkInfo.detail + ")",
          "Latency/Jitter/Loss: " + (stats.avg !== null ? stats.avg + "ms" : "--") + " / " + stats.jitter + "ms / " + stats.lossPct + "%",
          "Probes: " + results.map(function (r) { return r.name + "=" + (r.ok ? r.ms + "ms" : "FAIL"); }).join("; ")
        ].join("\n");
      });
    }

    if (retestBtn) {
      retestBtn.addEventListener("click", runTriage);
    }
    if (copySnapBtn) {
      copySnapBtn.addEventListener("click", function () {
        window.netCopyText(latestSnapshot, copySnapBtn, labels.copied || "Copied!");
      });
    }
    window.addEventListener("online", runTriage);
    window.addEventListener("offline", runTriage);

    runTriage();
    setInterval(function () {
      if (!document.hidden && !running) {
        var t0 = performance.now();
        timedFetch("https://cloudflare-dns.com/dns-query?name=example.com&type=A&_hb=" + Date.now(), { headers: { Accept: "application/dns-json" } }, 3500)
          .then(function (r) {
            var ms = Math.max(1, Math.round(performance.now() - t0));
            history.push({ ok: r.ok, ms: r.ok ? ms : 0 });
            if (history.length > 18) history.shift();
            renderSparkline(sparkSvg, history);
            var st = calcStats(history);
            if (sparkStats) {
              sparkStats.textContent = "Probes: " + st.total + " | Avg: " + (st.avg !== null ? st.avg + "ms" : "--") + " | Jitter: " + st.jitter + "ms | Loss: " + st.lossPct + "%";
            }
          });
      }
    }, 5000);
  }

  window.NetEngine = {
    timedFetch: timedFetch,
    probeDoH: probeDoH,
    probeNoCors: probeNoCors,
    renderSparkline: renderSparkline,
    calcStats: calcStats,
    getNetworkInfoSummary: getNetworkInfoSummary
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initHomeDashboard);
  } else {
    initHomeDashboard();
  }
})();
