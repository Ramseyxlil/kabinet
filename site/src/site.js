// Kabinet site behaviour: scroll reveals, pause toggle, accessibility panel, read aloud.
// Vanilla JS, no libraries. Animations use only opacity and transform (see site.css).
(function () {
  var d = document.documentElement;
  var KEY = "kabinet-a11y";

  function load() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "{}");
    } catch (e) {
      return {};
    }
  }
  function save(p) {
    try {
      localStorage.setItem(KEY, JSON.stringify(p));
    } catch (e) {
      /* ignore */
    }
  }
  var prefs = load();

  // ---- Scroll reveal ----
  var reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && reveals.length) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        });
      },
      { rootMargin: "0px 0px -10% 0px" }
    );
    reveals.forEach(function (el) {
      io.observe(el);
    });
  } else {
    reveals.forEach(function (el) {
      el.classList.add("in");
    });
  }
  requestAnimationFrame(function () {
    d.classList.add("loaded");
  });
  // Start the looping decoration only after the page has loaded and the browser is idle.
  function startMoving() {
    (window.requestIdleCallback || function (f) { setTimeout(f, 200); })(function () {
      d.classList.add("moving");
    });
  }
  if (document.readyState === "complete") startMoving();
  else window.addEventListener("load", startMoving);

  // ---- Pause animations (header) ----
  var pause = document.getElementById("pause-anim");
  function syncPause() {
    var on = d.classList.contains("paused");
    if (pause) {
      pause.setAttribute("aria-pressed", on ? "true" : "false");
      pause.textContent = on ? "Play animations" : "Pause animations";
    }
  }
  if (pause) {
    pause.addEventListener("click", function () {
      d.classList.toggle("paused");
      try {
        localStorage.setItem("kabinet-paused", d.classList.contains("paused") ? "1" : "0");
      } catch (e) {
        /* ignore */
      }
      syncPause();
    });
  }
  syncPause();

  // ---- Accessibility dialog ----
  var openBtn = document.getElementById("a11y-open");
  var dialog = document.getElementById("a11y-dialog");
  var backdrop = document.getElementById("a11y-backdrop");
  var closeBtn = document.getElementById("a11y-close");
  if (!openBtn || !dialog) return;

  function focusables() {
    return Array.prototype.filter.call(dialog.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"), function (el) {
      return !el.disabled && el.offsetParent !== null;
    });
  }
  function open() {
    dialog.hidden = false;
    backdrop.hidden = false;
    openBtn.setAttribute("aria-expanded", "true");
    document.addEventListener("keydown", onKey);
    var f = focusables();
    (f[1] || f[0]).focus();
  }
  function close() {
    dialog.hidden = true;
    backdrop.hidden = true;
    openBtn.setAttribute("aria-expanded", "false");
    document.removeEventListener("keydown", onKey);
    openBtn.focus();
  }
  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    var f = focusables();
    var first = f[0];
    var last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
  openBtn.setAttribute("aria-expanded", "false");
  openBtn.addEventListener("click", open);
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", close);

  // Text size
  var sizeBtns = dialog.querySelectorAll("[data-size]");
  function applySize() {
    var size = prefs.size || 100;
    d.style.fontSize = size === 100 ? "" : size + "%";
    sizeBtns.forEach(function (b) {
      b.setAttribute("aria-pressed", String(Number(b.getAttribute("data-size")) === size));
    });
  }
  sizeBtns.forEach(function (b) {
    b.addEventListener("click", function () {
      prefs.size = Number(b.getAttribute("data-size"));
      save(prefs);
      applySize();
    });
  });

  // Switches
  var switches = dialog.querySelectorAll("[role=switch][data-pref]");
  function applySwitches() {
    switches.forEach(function (s) {
      var k = s.getAttribute("data-pref");
      var on = !!prefs[k];
      s.setAttribute("aria-checked", String(on));
      d.classList.toggle("pref-" + k, on);
    });
  }
  switches.forEach(function (s) {
    s.addEventListener("click", function () {
      var k = s.getAttribute("data-pref");
      prefs[k] = !prefs[k];
      save(prefs);
      applySwitches();
    });
  });

  // Reset
  document.getElementById("a11y-reset").addEventListener("click", function () {
    prefs = {};
    save(prefs);
    try {
      localStorage.removeItem("kabinet-paused");
    } catch (e) {
      /* ignore */
    }
    d.classList.remove("paused");
    syncPause();
    applySize();
    applySwitches();
    stopSpeech();
  });

  // ---- Read this page aloud (Web Speech API) ----
  var synth = window.speechSynthesis;
  var playBtn = document.getElementById("tts-play");
  var pauseBtn = document.getElementById("tts-pause");
  var stopBtn = document.getElementById("tts-stop");
  var status = document.getElementById("tts-status");
  function setStatus(t) {
    status.textContent = t;
  }
  function pickVoice() {
    var voices = synth.getVoices() || [];
    return (
      voices.find(function (v) {
        return /en[-_]NG/i.test(v.lang);
      }) ||
      voices.find(function (v) {
        return /^en/i.test(v.lang);
      }) ||
      null
    );
  }
  function pageText() {
    var main = document.getElementById("main");
    var parts = [];
    main.querySelectorAll("h1, h2, h3, p, li, label").forEach(function (el) {
      if (el.closest("[aria-hidden=true]")) return;
      var t = (el.innerText || "").trim();
      if (t) parts.push(t);
    });
    return parts.join(". ");
  }
  function stopSpeech() {
    if (!synth) return;
    synth.cancel();
    playBtn.setAttribute("aria-pressed", "false");
    pauseBtn.setAttribute("aria-pressed", "false");
    setStatus("");
  }
  if (!synth) {
    [playBtn, pauseBtn, stopBtn].forEach(function (b) {
      b.disabled = true;
    });
    setStatus("Reading aloud is not available in this browser.");
  } else {
    playBtn.addEventListener("click", function () {
      if (synth.paused) {
        synth.resume();
      } else {
        synth.cancel();
        var u = new SpeechSynthesisUtterance(pageText());
        var v = pickVoice();
        if (v) u.voice = v;
        u.lang = v ? v.lang : "en-NG";
        u.rate = 0.95;
        u.onend = function () {
          playBtn.setAttribute("aria-pressed", "false");
          setStatus("Finished reading.");
        };
        synth.speak(u);
      }
      playBtn.setAttribute("aria-pressed", "true");
      pauseBtn.setAttribute("aria-pressed", "false");
      setStatus("Reading the page.");
    });
    pauseBtn.addEventListener("click", function () {
      if (synth.speaking && !synth.paused) {
        synth.pause();
        pauseBtn.setAttribute("aria-pressed", "true");
        playBtn.setAttribute("aria-pressed", "false");
        setStatus("Paused.");
      }
    });
    stopBtn.addEventListener("click", stopSpeech);
    window.addEventListener("pagehide", stopSpeech);
  }

  applySize();
  applySwitches();
})();
