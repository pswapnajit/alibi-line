// Browser phone: calls the same /voice webhook a real phone call hits.
(() => {
  const $ = (id) => document.getElementById(id);
  const dial = $("dial"), hang = $("hang"), status = $("status"), keys = $("keys"), number = $("number");
  let device = null, call = null;
  const caseNo = $("case-no");
  if (caseNo) caseNo.textContent = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  const say = (t) => (status.textContent = t);

  fetch("/config").then((r) => r.json()).then((cfg) => {
    if (cfg.phone) {
      number.hidden = false;
      number.textContent = cfg.phone;
      number.href = "tel:" + cfg.phone.replace(/[^+\d]/g, "");
    }
    if (!cfg.browser) {
      dial.hidden = true;
      say(cfg.phone ? "Call the number above." : "The night desk is closed right now.");
    }
  }).catch(() => {});

  for (const k of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"]) {
    const b = document.createElement("button");
    b.textContent = k;
    b.onclick = () => call && call.sendDigits(k);
    keys.appendChild(b);
  }

  function idle(msg) {
    call = null;
    dial.hidden = false;
    dial.disabled = false;
    hang.hidden = true;
    keys.classList.remove("on");
    say(msg);
  }

  dial.onclick = async () => {
    dial.disabled = true;
    say("Getting a line…");
    try {
      const r = await fetch("/token", { method: "POST" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No line available.");
      if (device) device.destroy();
      device = new Twilio.Device(j.token, { codecPreferences: ["opus", "pcmu"], closeProtection: true });
      device.on("error", (e) => idle("Line error: " + (e.message || e.code)));
      call = await device.connect();
      dial.hidden = true;
      hang.hidden = false;
      say("Ringing the night desk…");
      call.on("accept", () => { say("Connected. Speak normally."); keys.classList.add("on"); });
      call.on("disconnect", () => idle("Call ended. Call again for a new case."));
      call.on("cancel", () => idle("Call cancelled."));
      call.on("error", (e) => idle("Line error: " + (e.message || e.code)));
    } catch (e) {
      idle(String(e.message || e));
    }
  };

  hang.onclick = () => { if (call) call.disconnect(); };
})();
