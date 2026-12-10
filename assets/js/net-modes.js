(function () {
  "use strict";

  function NE() {
    return window.NetEngine;
  }

  function initWifiWizard() {
    var root = document.getElementById("wifiWizardApp");
    if (!root) return;

    var osSel = document.getElementById("wizOsSelect");
    var scopeSel = document.getElementById("wizScopeSelect");
    var probeBtn = document.getElementById("wizRunProbeBtn");
    var verdictBox = document.getElementById("wizVerdictBox");
    var stepsBox = document.getElementById("wizStepsBox");
    var cmdBox = document.getElementById("wizCmdBox");
    var copyCmdBtn = document.getElementById("wizCopyCmdBtn");

    var OS_COMMANDS = {
      win11: "ipconfig /release\nipconfig /renew\nipconfig /flushdns\nnetsh winsock reset",
      mac: "sudo dscacheutil -flushcache\nsudo killall -HUP mDNSResponder\nnetworksetup -setdnsservers Wi-Fi 1.1.1.1 8.8.8.8",
      android: "Settings -> Network & internet -> Private DNS -> dns.google\nForget Wi-Fi SSID -> Reconnect -> Disable VPN temporarily",
      ios: "Settings -> Wi-Fi -> (i) -> Configure DNS -> Manual (1.1.1.1, 8.8.8.8)\nToggle Airplane Mode for 10 seconds -> Turn off Limit IP Tracking",
      tv: "Unplug TV power for 30s -> Router 2.4GHz vs 5GHz test\nManual DNS: 8.8.8.8 or 1.1.1.1 in Network Advanced Settings"
    };

    var SCOPE_ADVICE = {
      one: [
        "1. Your router and ISP are working if other phones or laptops load pages normally.",
        "2. Check for an expired DHCP lease, broken DNS cache, VPN kill switch, or stale proxy setting on this device.",
        "3. Forget the Wi-Fi network, reconnect, or test custom DNS (1.1.1.1 / 8.8.8.8) using the commands below."
      ],
      all: [
        "1. When every device shows Wi-Fi connected with no internet, the fault is upstream of Wi-Fi (modem sync, fiber ONT, or ISP outage).",
        "2. Check if the modem WAN/Internet LED is red or blinking orange.",
        "3. Power-cycle modem first for 60 seconds, wait for WAN lock, then power-cycle your router."
      ],
      portal: [
        "1. Public Wi-Fi at hotels, airports, and cafes connects locally while blocking HTTPS until a sign-in captive portal opens.",
        "2. Disable any active VPN temporarily, then open a plain HTTP non-cached page in a fresh tab to trigger the login screen."
      ]
    };

    function renderAdvice() {
      var os = osSel ? osSel.value : "win11";
      var scope = scopeSel ? scopeSel.value : "one";
      if (stepsBox) {
        stepsBox.innerHTML = (SCOPE_ADVICE[scope] || SCOPE_ADVICE.one)
          .map(function (line) { return "<li>" + line + "</li>"; })
          .join("");
      }
      if (cmdBox) {
        cmdBox.textContent = OS_COMMANDS[os] || OS_COMMANDS.win11;
      }
    }

    function runWifiProbe() {
      if (!verdictBox) return;
      verdictBox.textContent = "Running captive portal, local link, and DoH DNS triage...";
      Promise.all([
        NE().timedFetch("/robots.txt?_wiz=" + Date.now(), {}, 3500),
        NE().probeDoH("https://cloudflare-dns.com/dns-query?name=example.com&type=A&_=" + Date.now()),
        NE().probeNoCors("https://www.google.com/favicon.ico?_=" + Date.now())
      ]).then(function (res) {
        var local = res[0];
        var doh = res[1];
        var edge = res[2];
        if (!navigator.onLine || (!doh.ok && !edge.ok)) {
          verdictBox.textContent = "No upstream route: Wi-Fi link has no reachable internet or modem WAN is offline.";
        } else if (local.redirected || doh.captive) {
          verdictBox.textContent = "Captive portal / sign-in redirect detected! Finish router or hotspot login.";
        } else if (!doh.ok && edge.ok) {
          verdictBox.textContent = "DNS outage on current resolver! Direct HTTPS works, so switch Wi-Fi DNS to 1.1.1.1 / 8.8.8.8.";
        } else {
          verdictBox.textContent = "Browser Wi-Fi path, DNS (1.1.1.1: " + doh.ms + "ms), and upstream HTTPS (" + edge.ms + "ms) are healthy.";
        }
      });
    }

    if (osSel) osSel.addEventListener("change", renderAdvice);
    if (scopeSel) scopeSel.addEventListener("change", renderAdvice);
    if (probeBtn) probeBtn.addEventListener("click", runWifiProbe);
    if (copyCmdBtn && cmdBox) {
      copyCmdBtn.addEventListener("click", function () {
        window.netCopyText(cmdBox.textContent, copyCmdBtn, "Copied!");
      });
    }
    renderAdvice();
    runWifiProbe();
  }

  function initPacketLossTool() {
    var root = document.getElementById("packetLossApp");
    if (!root) return;

    var presetSel = document.getElementById("pktPresetSelect");
    var startBtn = document.getElementById("pktStartBtn");
    var lossVal = document.getElementById("pktLossVal");
    var avgVal = document.getElementById("pktAvgVal");
    var jitterVal = document.getElementById("pktJitterVal");
    var gradeVal = document.getElementById("pktGradeVal");
    var sparkSvg = document.getElementById("pktSparkSvg");
    var logEl = document.getElementById("pktStatusLine");

    var running = false;

    function getPreset(name) {
      if (name === "gaming") return { count: 40, interval: 140, label: "Competitive Gaming (40 bursts @ 140ms)" };
      if (name === "zoom") return { count: 30, interval: 220, label: "Zoom / Meet Call (30 bursts @ 220ms)" };
      if (name === "discord") return { count: 25, interval: 200, label: "Discord Voice (25 bursts @ 200ms)" };
      return { count: 20, interval: 180, label: "Quick Health Burst (20 probes)" };
    }

    function computeGrade(lossPct, jitter, p95) {
      if (lossPct === 0 && jitter <= 12 && p95 <= 110) return "A+";
      if (lossPct === 0 && jitter <= 25 && p95 <= 180) return "A";
      if (lossPct <= 1 && jitter <= 45) return "B";
      if (lossPct <= 3 && jitter <= 80) return "C";
      return "F";
    }

    function runBurst() {
      if (running) return;
      running = true;
      if (startBtn) startBtn.disabled = true;
      var preset = getPreset(presetSel ? presetSel.value : "gaming");
      var samples = [];
      var idx = 0;
      if (logEl) logEl.textContent = "Running " + preset.label + "...";

      function step() {
        if (idx >= preset.count) {
          running = false;
          if (startBtn) startBtn.disabled = false;
          var finalStats = NE().calcStats(samples);
          var sorted = samples.filter(function (s) { return s.ok; }).map(function (s) { return s.ms; }).sort(function (a, b) { return a - b; });
          var p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 999;
          var grade = computeGrade(finalStats.lossPct, finalStats.jitter, p95);
          if (gradeVal) gradeVal.textContent = grade;
          if (logEl) {
            logEl.textContent = "Done (" + preset.count + " bursts): p95=" + (sorted.length ? p95 + "ms" : "--") + ", drops=" + finalStats.drops + ", grade=" + grade;
          }
          return;
        }
        idx += 1;
        NE().probeDoH("https://cloudflare-dns.com/dns-query?name=example.com&type=A&_pkt=" + idx + "-" + Date.now()).then(function (res) {
          samples.push({ ok: res.ok, ms: res.ms });
          NE().renderSparkline(sparkSvg, samples);
          var st = NE().calcStats(samples);
          if (lossVal) lossVal.textContent = st.lossPct + "%";
          if (avgVal) avgVal.textContent = st.avg !== null ? st.avg + " ms" : "--";
          if (jitterVal) jitterVal.textContent = st.jitter + " ms";
          if (gradeVal) gradeVal.textContent = idx + "/" + preset.count;
          setTimeout(step, preset.interval);
        });
      }
      step();
    }

    if (startBtn) startBtn.addEventListener("click", runBurst);
    if (presetSel) {
      presetSel.addEventListener("change", function () {
        if (!running && logEl) logEl.textContent = "Ready: " + getPreset(presetSel.value).label;
      });
    }
  }

  function initStabilityMonitor() {
    var root = document.getElementById("stabilityApp");
    if (!root) return;

    var intervalSel = document.getElementById("monIntervalSelect");
    var toggleBtn = document.getElementById("monToggleBtn");
    var resetBtn = document.getElementById("monResetBtn");
    var exportBtn = document.getElementById("monExportCsvBtn");
    var uptimeEl = document.getElementById("monUptimeVal");
    var probesEl = document.getElementById("monProbesVal");
    var dropsEl = document.getElementById("monDropsVal");
    var avgEl = document.getElementById("monAvgVal");
    var sparkSvg = document.getElementById("monSparkSvg");
    var dropTbody = document.getElementById("monDropBody");

    var timer = null;
    var samples = [];
    var dropEvents = [];

    function updateUi() {
      var st = NE().calcStats(samples);
      var upPct = samples.length ? (Math.round((100 - st.lossPct) * 10) / 10) + "%" : "100%";
      if (uptimeEl) uptimeEl.textContent = upPct;
      if (probesEl) probesEl.textContent = String(st.total);
      if (dropsEl) dropsEl.textContent = String(st.drops);
      if (avgEl) avgEl.textContent = st.avg !== null ? st.avg + " ms" : "--";
      NE().renderSparkline(sparkSvg, samples.slice(-30));
      if (dropTbody) {
        if (!dropEvents.length) {
          dropTbody.innerHTML = '<tr><td colspan="3">Zero drops recorded during active monitoring window.</td></tr>';
        } else {
          dropTbody.innerHTML = dropEvents.slice(-20).reverse().map(function (ev) {
            return "<tr><td>" + ev.time + "</td><td>" + ev.reason + "</td><td>" + ev.ms + " ms</td></tr>";
          }).join("");
        }
      }
    }

    function tick() {
      NE().probeDoH("https://cloudflare-dns.com/dns-query?name=example.com&type=A&_mon=" + Date.now()).then(function (r) {
        samples.push({ ts: new Date().toISOString(), ok: r.ok, ms: r.ms });
        if (!r.ok) {
          dropEvents.push({ time: new Date().toLocaleTimeString(), reason: r.captive ? "Captive / Invalid DNS" : "Request Timeout / Offline", ms: r.ms });
        }
        updateUi();
      });
    }

    function start() {
      if (timer) return;
      var ms = Number(intervalSel ? intervalSel.value : 2000) || 2000;
      tick();
      timer = setInterval(tick, ms);
      if (toggleBtn) toggleBtn.textContent = "Pause Monitor";
    }

    function stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      if (toggleBtn) toggleBtn.textContent = "Start Monitor";
    }

    if (toggleBtn) {
      toggleBtn.addEventListener("click", function () {
        if (timer) stop();
        else start();
      });
    }
    if (intervalSel) {
      intervalSel.addEventListener("change", function () {
        if (timer) {
          stop();
          start();
        }
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        stop();
        samples = [];
        dropEvents = [];
        updateUi();
      });
    }
    if (exportBtn) {
      exportBtn.addEventListener("click", function () {
        var rows = ["timestamp_iso,status,latency_ms"].concat(
          samples.map(function (s) { return s.ts + "," + (s.ok ? "UP" : "DOWN") + "," + s.ms; })
        );
        var blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "internet-stability-log.csv";
        a.click();
      });
    }
    start();
  }

  function initWebsiteChecker() {
    var root = document.getElementById("siteCheckerApp");
    if (!root) return;

    var form = document.getElementById("siteCheckForm");
    var input = document.getElementById("siteDomainInput");
    var resTitle = document.getElementById("siteResultTitle");
    var resSub = document.getElementById("siteResultSub");
    var dnsCell = document.getElementById("siteDnsCell");
    var httpCell = document.getElementById("siteHttpCell");
    var presetBtns = document.querySelectorAll("[data-site-preset]");

    function cleanHost(raw) {
      return (raw || "")
        .trim()
        .replace(/^https?:\/\//i, "")
        .split("/")[0]
        .split("?")[0]
        .replace(/[^a-zA-Z0-9.-]/g, "")
        .toLowerCase();
    }

    function checkHost(rawHost) {
      var host = cleanHost(rawHost) || "cloudflare.com";
      if (input) input.value = host;
      if (resTitle) resTitle.textContent = "Checking " + host + "...";
      if (resSub) resSub.textContent = "Testing both your browser HTTPS path and independent DoH DNS lookup.";

      Promise.all([
        NE().timedFetch("https://cloudflare-dns.com/dns-query?name=" + encodeURIComponent(host) + "&type=A&_=" + Date.now(), { headers: { Accept: "application/dns-json" } }, 4500)
          .then(function (r) {
            if (!r.ok) return { ok: false, ips: [], ms: r.ms, status: -1 };
            return r.resp.json().then(function (j) {
              var ans = (j.Answer || []).map(function (a) { return a.data; }).filter(Boolean);
              return { ok: j.Status === 0 && ans.length > 0, ips: ans, ms: r.ms, status: j.Status };
            }).catch(function () {
              return { ok: false, ips: [], ms: r.ms, status: -1 };
            });
          }),
        NE().timedFetch("https://" + host + "/?_=" + Date.now(), { mode: "no-cors", method: "HEAD" }, 4500)
      ]).then(function (res) {
        var dns = res[0];
        var web = res[1];
        if (dnsCell) {
          dnsCell.textContent = dns.ok
            ? ("Resolves (" + dns.ms + " ms) -> " + dns.ips.slice(0, 2).join(", "))
            : (dns.status === 3 ? "NXDOMAIN (Domain does not exist)" : "DNS lookup failed or empty A record");
        }
        if (httpCell) {
          httpCell.textContent = web.ok
            ? ("Browser TLS + HTTP reachable (" + web.ms + " ms)")
            : ("Timeout / Blocked from browser (" + web.ms + " ms)");
        }
        if (resTitle && resSub) {
          if (web.ok && dns.ok) {
            resTitle.textContent = host + " is UP and reachable from your browser (" + web.ms + " ms)";
            resSub.textContent = "Both independent DNS (1.1.1.1) and direct browser HTTPS path succeeded.";
          } else if (dns.ok && !web.ok) {
            resTitle.textContent = host + " DNS resolves globally, but HTTPS failed from your browser";
            resSub.textContent = "Either the origin server is timing out or your local ISP/firewall is blocking " + host + ".";
          } else {
            resTitle.textContent = host + " is unreachable or failed DNS resolution";
            resSub.textContent = "Verify domain spelling or check if your ISP DNS is offline.";
          }
        }
      });
    }

    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        checkHost(input ? input.value : "cloudflare.com");
      });
    }
    presetBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        checkHost(btn.getAttribute("data-site-preset"));
      });
    });
    checkHost("cloudflare.com");
  }

  function initDnsOutageTool() {
    var root = document.getElementById("dnsOutageApp");
    if (!root) return;

    var form = document.getElementById("dnsBenchForm");
    var domainInput = document.getElementById("dnsHostInput");
    var cfCell = document.getElementById("dnsCfCell");
    var ggCell = document.getElementById("dnsGgCell");
    var statusBanner = document.getElementById("dnsBenchSummary");

    function runDnsBench(domainRaw) {
      var host = (domainRaw || "example.com").trim().replace(/^https?:\/\//i, "").split("/")[0].replace(/[^a-zA-Z0-9.-]/g, "") || "example.com";
      if (domainInput) domainInput.value = host;
      if (statusBanner) statusBanner.textContent = "Benchmarking Cloudflare 1.1.1.1 vs Google 8.8.8.8 DoH for " + host + "...";

      Promise.all([
        NE().probeDoH("https://cloudflare-dns.com/dns-query?name=" + encodeURIComponent(host) + "&type=A&_=" + Date.now()),
        NE().probeDoH("https://dns.google/resolve?name=" + encodeURIComponent(host) + "&type=A&_=" + Date.now())
      ]).then(function (res) {
        var cf = res[0];
        var gg = res[1];
        if (cfCell) cfCell.textContent = cf.ok ? ("NOERROR in " + cf.ms + " ms") : "FAILED / TIMEOUT";
        if (ggCell) ggCell.textContent = gg.ok ? ("NOERROR in " + gg.ms + " ms") : "FAILED / TIMEOUT";
        if (statusBanner) {
          if (cf.ok && gg.ok) {
            var faster = cf.ms <= gg.ms ? "Cloudflare 1.1.1.1" : "Google 8.8.8.8";
            statusBanner.textContent = "Global public DNS resolvers are ONLINE (" + faster + " won this race). If websites still fail to open, your ISP default DNS is down.";
          } else if (cf.ok || gg.ok) {
            statusBanner.textContent = "One resolver timed out while the alternate responder answered cleanly.";
          } else {
            statusBanner.textContent = "Both public DoH probes failed: either your connection is offline or outbound port 443 is blocked.";
          }
        }
      });
    }

    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        runDnsBench(domainInput ? domainInput.value : "example.com");
      });
    }
    runDnsBench("example.com");
  }

  function initPingJitterTool() {
    var root = document.getElementById("pingJitterApp");
    if (!root) return;

    var runBtn = document.getElementById("pjRunBtn");
    var avgEl = document.getElementById("pjAvgVal");
    var minEl = document.getElementById("pjMinVal");
    var maxEl = document.getElementById("pjMaxVal");
    var jitEl = document.getElementById("pjJitVal");
    var gradeEl = document.getElementById("pjTierLabel");
    var busy = false;

    function runPingSweep() {
      if (busy) return;
      busy = true;
      if (runBtn) runBtn.disabled = true;
      var samples = [];
      var count = 12;
      var idx = 0;

      function next() {
        if (idx >= count) {
          busy = false;
          if (runBtn) runBtn.disabled = false;
          var ok = samples.filter(function (s) { return s.ok; }).map(function (s) { return s.ms; });
          var st = NE().calcStats(samples);
          if (ok.length) {
            if (minEl) minEl.textContent = Math.min.apply(null, ok) + " ms";
            if (maxEl) maxEl.textContent = Math.max.apply(null, ok) + " ms";
          }
          if (avgEl) avgEl.textContent = st.avg !== null ? st.avg + " ms" : "--";
          if (jitEl) jitEl.textContent = st.jitter + " ms";
          if (gradeEl) {
            if (st.avg === null) gradeEl.textContent = "Offline / No Ping Response";
            else if (st.avg <= 35 && st.jitter <= 12) gradeEl.textContent = "Competitive Esports & 4K Streaming Ready";
            else if (st.avg <= 90 && st.jitter <= 25) gradeEl.textContent = "Smooth Video Calls & Everyday Gaming";
            else if (st.avg <= 180) gradeEl.textContent = "Acceptable Browsing, Noticeable Lag in FPS";
            else gradeEl.textContent = "High Latency (>180 ms): Expect Audio/Video Delays";
          }
          return;
        }
        idx += 1;
        NE().probeDoH("https://cloudflare-dns.com/dns-query?name=example.com&type=A&_pj=" + idx + "-" + Date.now()).then(function (r) {
          samples.push({ ok: r.ok, ms: r.ms });
          if (avgEl) avgEl.textContent = (NE().calcStats(samples).avg || "--") + " ms";
          setTimeout(next, 160);
        });
      }
      next();
    }

    if (runBtn) runBtn.addEventListener("click", runPingSweep);
    runPingSweep();
  }

  function initContactForm() {
    var form = document.getElementById("contactFeedbackForm");
    if (!form) return;
    var out = document.getElementById("contactFormStatus");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = (document.getElementById("cfName") || {}).value || "";
      var email = (document.getElementById("cfEmail") || {}).value || "";
      var msg = (document.getElementById("cfMsg") || {}).value || "";
      if (!name.trim() || !email.includes("@") || msg.trim().length < 8) {
        if (out) {
          out.hidden = false;
          out.textContent = "Please fill in your name, a valid email address, and at least 8 characters describing the connectivity issue or suggestion.";
        }
        return;
      }
      if (out) {
        out.hidden = false;
        out.textContent = "Thank you! Your report has been validated. For urgent follow-ups, write directly to marathijosh143@gmail.com (24-48h response SLA).";
      }
      form.reset();
    });
  }

  function initAllModes() {
    initWifiWizard();
    initPacketLossTool();
    initStabilityMonitor();
    initWebsiteChecker();
    initDnsOutageTool();
    initPingJitterTool();
    initContactForm();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAllModes);
  } else {
    initAllModes();
  }
})();
