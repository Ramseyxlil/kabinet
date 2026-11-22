// Family invite: shows who invited you and opens the app with the token. The token stays in the fragment.
(function () {
  var body = document.getElementById("join-body");
  var open = document.getElementById("join-open");
  var token = location.hash.replace(/^#/, "");
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) { body.textContent = "This invite link is not complete. Ask for a new one."; open.hidden = true; return; }
  open.href = "kabinet://join/" + token;
  fetch("/api/invites/" + encodeURIComponent(token), { headers: { Accept: "application/json" }, referrerPolicy: "no-referrer" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (d) {
      var p = document.createElement("p");
      p.textContent = d.claimName ? "This link lets " + d.claimName + " take over their own profile in the family " + d.family.name + "." : "You are invited to join the family " + d.family.name + " as a " + d.role + ".";
      body.textContent = "";
      body.appendChild(p);
    })
    .catch(function () { body.textContent = "This invite has expired or was already used. Ask for a new one."; open.hidden = true; });
})();
