// Delete-account web flow. Same email code as the app, then a confirmed delete.
(function () {
  var start = document.getElementById("del-start");
  var confirm = document.getElementById("del-confirm");
  var email = document.getElementById("del-email");
  var code = document.getElementById("del-code");
  var sure = document.getElementById("del-sure");
  var msg1 = document.getElementById("del-start-msg");
  var msg2 = document.getElementById("del-confirm-msg");

  function say(el, text, ok) {
    el.textContent = text;
    el.className = "form-msg " + (ok ? "ok" : "err");
  }

  async function post(url, body) {
    var r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    var data = {};
    try { data = await r.json(); } catch (e) { /* empty */ }
    if (!r.ok) throw new Error(data.message || (r.status === 429 ? "Too many tries at once. Wait a minute, then try again." : r.status >= 500 ? "Our server had a problem. Try again in a moment." : "That request did not go through. Check the details and try again."));
    return data;
  }

  start.addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!email.value || !email.checkValidity()) return say(msg1, "Enter a valid email address.", false);
    try {
      await post("/api/auth/otp/start", { channel: "email", identity: email.value, purpose: "delete" });
      say(msg1, "We sent a code if that address is valid. It expires in 5 minutes.", true);
      confirm.hidden = false;
      code.focus();
    } catch (err) {
      say(msg1, err.message, false);
    }
  });

  confirm.addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.value)) return say(msg2, "Enter the 6-digit code.", false);
    if (!sure.checked) return say(msg2, "Tick the box to confirm.", false);
    try {
      var r = await post("/api/account/delete-web", { channel: "email", identity: email.value, code: code.value });
      say(msg2, r.message + " Reference: " + r.requestId, true);
      confirm.querySelector("button").disabled = true;
    } catch (err) {
      say(msg2, err.message, false);
    }
  });
})();
