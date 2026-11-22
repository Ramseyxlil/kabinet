// Read-only clinic view. The share token is in the URL fragment, so it never reaches server logs.
(function () {
  var body = document.getElementById("clinic-body");
  var token = location.hash.replace(/^#/, "");
  function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
  function day(s) { return new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); }
  function list(title, items) {
    var sec = el("section");
    sec.appendChild(el("h2", title));
    if (!items.length) { sec.appendChild(el("p", "None saved.")); return sec; }
    var ul = el("ul");
    items.forEach(function (t) { ul.appendChild(el("li", t)); });
    sec.appendChild(ul);
    return sec;
  }
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) { body.textContent = "This link is not complete. Ask the patient to show the QR code again."; return; }
  fetch("/api/clinic/" + encodeURIComponent(token), { headers: { Accept: "application/json" }, referrerPolicy: "no-referrer" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (d) {
      var c = d.card;
      body.textContent = "";
      body.appendChild(el("h2", c.name));
      if (c.ageBand) body.appendChild(el("p", "Age group: " + c.ageBand));
      body.appendChild(list("Allergies", c.allergies));
      body.appendChild(list("Conditions", c.conditions));
      body.appendChild(list("Medicines now", c.medicines.map(function (m) { return m.name + (m.strength ? ", " + m.strength : "") + ". Since " + day(m.startedAt) + ". Last 30 days: " + m.taken30d + " doses marked taken, " + m.missed30d + " marked missed."; })));
      body.appendChild(list("How they have felt (their own notes)", c.diary.map(function (e) { return day(e.at) + ": " + e.text; })));
      body.appendChild(list("Readings they logged", c.readings.map(function (r) { return day(r.at) + ": " + (r.kind === "bp" ? r.values.systolic + "/" + r.values.diastolic + " mm Hg" : r.values.mmol + " mmol/L"); })));
      body.appendChild(el("p", "This view ends on " + new Date(d.expiresAt).toLocaleString("en-GB") + ".", "small"));
    })
    .catch(function () { body.textContent = "This card has ended or was stopped by the patient. Ask them to share it again."; });
})();
