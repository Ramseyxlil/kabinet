// Applies saved accessibility preferences before first paint, so nothing jumps.
(function () {
  var d = document.documentElement;
  try {
    var p = JSON.parse(localStorage.getItem("kabinet-a11y") || "{}");
    if (p.size && p.size !== 100) d.style.fontSize = p.size + "%";
    ["contrast", "still", "dyslexia", "underline", "focus"].forEach(function (k) {
      if (p[k]) d.classList.add("pref-" + k);
    });
    if (localStorage.getItem("kabinet-paused") === "1") d.classList.add("paused");
  } catch (e) {
    /* storage blocked: defaults apply */
  }
  d.classList.add("js");
})();
