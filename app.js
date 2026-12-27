"use strict";
const $ = (id) => document.getElementById(id);
const D = window.Decode;

// Web Bluetooth only reveals services named in advance, so list the likely ones.
const short = D.uuid;
const DISTO_COMMAND = "3ab10109-f831-4395-b29d-570977d5bf94";
const SERVICES = [
  "3ab10100-f831-4395-b29d-570977d5bf94", // Leica DISTO, also used by the Stabila LD 250 BT
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e", // Nordic UART
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // Microchip/ISSC UART
  ...["ffe0", "fff0", "ffb0", "ff00", "fee0", "fee7", "180a", "180f"].map(short),
];

const pref = {
  get(k, d) { try { const v = localStorage.getItem("rf." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("rf." + k, JSON.stringify(v)); } catch (e) { say("Could not save settings: " + e.message, true); } },
};
let unit = pref.get("unit", "m"), rule = pref.get("rule", null);
let records = [], device = null, packets = [], samples = [], fix = null, watch = null, photoFor = null;
let last = { key: "", at: 0 };
let builtIn = false, command = null, readings = 0, faults = 0;
let stateChar = null, stateSeen = null, stateRead = null;
const logLines = [];

function say(text, bad) { $("msg").textContent = text; $("msg").className = bad ? "bad" : ""; }
function log(text) {
  logLines.push(new Date().toISOString().slice(11, 23) + " " + text);
  if (logLines.length > 1000) logLines.shift();
  $("log").value = logLines.join("\n");
}
const show = (m) => D.format(m, unit);
const EXAMPLE = { m: "3.532", ft: "11' 7 1/16\"", in: "139 1/16" };
function unitHints() {
  for (const id of ["manual", "shown"]) {
    $(id).inputMode = unit === "m" ? "decimal" : "text"; // the number pad has no / or '
    $(id).placeholder = "e.g. " + EXAMPLE[unit];
  }
}
const parse = (s) => D.parse(s, unit);

// ---- storage
const dbReady = new Promise((ok, no) => {
  const r = indexedDB.open("rangefinder", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("records", { keyPath: "id" });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function store(mode, fn) {
  const tx = (await dbReady).transaction("records", mode), req = fn(tx.objectStore("records"));
  return new Promise((ok, no) => { tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
async function save(rec) {
  try { await store("readwrite", (s) => s.put(rec)); return true; }
  catch (e) { say("NOT SAVED: " + (e && e.message) + ". Export your data now.", true); return false; }
}

// ---- records
async function addRecord(metres, source, raw) {
  const fresh = $("gps").checked && fix && Date.now() - fix.time < 60000;
  const time = Date.now();
  const id = Math.max(time, records.length ? records[0].id + 1 : 0);
  const rec = { id, time, label: $("label").value.trim(), metres, source, raw: raw || "",
    gps: fresh ? { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy } : null, photo: null };
  records.unshift(rec);
  $("big").textContent = show(metres);
  render();
  if (await save(rec)) say("Saved " + show(metres) + ($("gps").checked && !fresh ? " without location (no recent GPS fix)" : "") + ".");
}
function el(tag, props, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
function render() {
  $("count").textContent = records.length;
  $("list").replaceChildren(...records.map((r) => {
    const where = r.gps ? ` · ${r.gps.lat.toFixed(5)}, ${r.gps.lon.toFixed(5)} (±${Math.round(r.gps.accuracy)} m)` : "";
    const label = el("input", { value: r.label, placeholder: "Label", onchange: () => { r.label = label.value.trim(); save(r); } });
    label.setAttribute("aria-label", "Label");
    const row = el("div", { className: "row" }, label,
      el("button", { textContent: r.photo ? "Replace photo" : "Add photo", onclick: () => { photoFor = r; $("camera").value = ""; $("camera").click(); } }),
      el("button", { textContent: "Delete", className: "del", onclick: () => remove(r) }));
    if (r.photo) row.prepend(el("img", { src: r.photo, alt: "Photo of this measurement" }));
    return el("div", { className: "rec" }, el("b", { textContent: show(r.metres) }),
      el("div", { className: "dim", textContent: new Date(r.time).toLocaleString() + where }), row);
  }));
}
async function remove(r) {
  if (!confirm("Delete " + show(r.metres) + "?")) return;
  try { await store("readwrite", (s) => s.delete(r.id)); records = records.filter((x) => x !== r); render(); }
  catch (e) { say("Could not delete: " + e.message, true); }
}
$("clear").onclick = async () => {
  const n = records.length;
  if (!n) { say("Nothing to clear."); return; }
  if (!confirm(`Delete all ${n} measurement${n === 1 ? "" : "s"} and their photos? This cannot be undone.`)) return;
  try { await store("readwrite", (s) => s.clear()); records = []; $("big").textContent = "--"; render(); say("All measurements cleared."); }
  catch (e) { say("Could not clear: " + e.message, true); }
};

// ---- photos
$("camera").onchange = async () => {
  const file = $("camera").files[0], rec = photoFor;
  if (!file || !rec) return;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("unreadable image")); i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el("canvas", { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    rec.photo = c.toDataURL("image/jpeg", 0.8);
    render();
    if (await save(rec)) say("Photo saved.");
  } catch (e) { say("Could not add the photo: " + e.message, true); }
  finally { URL.revokeObjectURL(url); }
};

// ---- GPS
$("gps").onchange = () => {
  if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
  fix = null;
  if (!$("gps").checked) { $("gpsState").textContent = ""; return; }
  if (!navigator.geolocation) { $("gpsState").textContent = "This browser has no location support."; return; }
  $("gpsState").textContent = "Waiting for location…";
  watch = navigator.geolocation.watchPosition((p) => {
    fix = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, time: Date.now() };
    $("gpsState").textContent = `Location ready, accurate to about ${Math.round(fix.accuracy)} m.`;
  }, (e) => { $("gpsState").textContent = "No location: " + e.message; }, { enableHighAccuracy: true, maximumAge: 5000 });
};

// ---- Bluetooth
function showMessage(code) {
  const [cause, fix] = D.MESSAGES[code];
  $("alertTitle").textContent = "Laser message " + code;
  $("alertCause").textContent = cause;
  $("alertFix").textContent = fix;
  $("alert").hidden = false;
  say("No measurement was saved.", true);
}
$("alertClose").onclick = () => { $("alert").hidden = true; };
$("codeRows").append(...Object.entries(D.MESSAGES).map(([code, [cause, fix]]) =>
  el("tr", {}, ...[code, cause, fix].map((t) => el("td", { textContent: t })))));

function onPacket(rawUuid, value) {
  const uuid = D.uuid(rawUuid);
  const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
  const hex = D.toHex(bytes), key = uuid + hex, now = Date.now();
  if (uuid === D.DISTO_STATE) stateSeen = hex;
  const repeat = key === last.key && now - last.at < 300;
  last = { key, at: now };
  const metres = D.measure(uuid, bytes, builtIn ? null : rule);
  const code = builtIn && metres === null ? D.messageCode(uuid, bytes) : null;
  log(`DATA ${uuid} [${hex}]` + (code === null ? "" : ` = message ${code}`) + (metres === null ? "" : ` = ${metres.toFixed(4)} m`) + (repeat ? " (repeat)" : ""));
  if (repeat) return;
  if (code !== null) { faults++; showMessage(code); return; }
  packets.push({ uuid, bytes });
  if (packets.length > 50) packets.shift();
  if (metres !== null) { readings++; $("alert").hidden = true; addRecord(metres, "bluetooth", hex); }
  else if (!rule && !builtIn) say("Data received. Type what the device shows, then tap Match.");
}
// One shared function, so reconnecting never registers a second listener.
const onValue = (ev) => {
  // readValue() also fires this event; checkState handles the value it reads itself.
  if (stateRead && D.uuid(ev.target.uuid) === D.DISTO_STATE) return;
  onPacket(ev.target.uuid, ev.target.value);
};
// The laser does not announce message codes, so also read its state channel regularly.
async function checkState() {
  const c = stateChar;
  if (!c || stateRead || $("measure").disabled) return;
  stateRead = c.readValue();
  try {
    const v = await stateRead, hex = D.toHex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (c === stateChar && hex !== stateSeen) { log("STATE changed when read"); onPacket(c.uuid, v); }
  } catch (e) { if (c === stateChar) { stateChar = null; log("State check stopped: " + e.message); } }
  finally { stateRead = null; }
}
setInterval(checkState, 2000);
async function findServices(server, wanted) {
  try { const all = await server.getPrimaryServices(); if (all.length) return all; }
  catch (e) { log("Listing services failed: " + e.message); }
  const out = [];
  for (const u of wanted) { if (!server.connected) break; try { out.push(await server.getPrimaryService(u)); } catch { /* not on this device */ } }
  return out;
}
async function measureNow() {
  const before = readings + faults, waiting = () => readings + faults === before && command;
  const bytes = new TextEncoder().encode("g"); // DISTO "measure distance"
  $("measure").disabled = true;
  try {
    say("Measuring…");
    if (stateRead) await stateRead.catch(() => {}); // one Bluetooth operation at a time
    if (command.writeValueWithoutResponse) await command.writeValueWithoutResponse(bytes);
    else await command.writeValue(bytes);
    log("SENT g");
    for (let i = 0; i < 60 && waiting(); i++) await new Promise((r) => setTimeout(r, 100));
    if (waiting()) {
      $("codes").open = true;
      say("No reading came back. If the laser shows a number, find it under Laser message codes. Otherwise try again.", true);
    }
  } catch (e) { log("Measure failed: " + e.message); say("Could not trigger the laser: " + e.message, true); }
  finally { $("measure").disabled = false; }
}
$("measure").onclick = measureNow;
async function connect() {
  if (device && device.gatt.connected) { device.gatt.disconnect(); return; }
  if (!navigator.bluetooth) { say("This browser has no Web Bluetooth. Open this page in the Bluefy app.", true); return; }
  const extra = ($("extra").value.toLowerCase().match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b[0-9a-f]{4}\b/g) || [])
    .map((u) => (u.length === 4 ? short(u) : u));
  const wanted = [...new Set([...SERVICES, ...extra])];
  $("connect").disabled = true;
  try {
    say("Choose the Stabila in the list.");
    const chosen = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: wanted });
    if (device !== chosen) {
      device = chosen;
      chosen.addEventListener("gattserverdisconnected", () => {
        command = null; stateChar = null; $("measure").hidden = true;
        $("connect").textContent = "Connect"; log("Disconnected"); say("Disconnected. Tap Connect to reconnect.", true);
      });
    }
    say("Connecting…");
    log("Device: " + (device.name || "unnamed"));
    const server = await device.gatt.connect();
    let listening = 0;
    builtIn = false; command = null; stateChar = null; stateSeen = null;
    let state = null;
    for (const s of await findServices(server, wanted)) {
      log("Service " + s.uuid);
      let chars = [];
      try { chars = await s.getCharacteristics(); } catch (e) { log("  characteristics failed: " + e.message); }
      for (const c of chars) {
        const p = c.properties, can = ["read", "write", "writeWithoutResponse", "notify", "indicate"].filter((k) => p[k]);
        const id = D.uuid(c.uuid);
        if (id === DISTO_COMMAND) command = c;
        log(`  ${c.uuid} (${can.join(", ")})`);
        // Skip the serial number (2a25): this report is meant to be shared.
        if (p.read && id !== short("2a25")) {
          try { const v = await c.readValue(); const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
            if (id === D.DISTO_STATE) { state = c; stateSeen = D.toHex(b); }
            log(`    value [${D.toHex(b)}] "${String.fromCharCode(...b).replace(/[^ -~]/g, ".")}"`); }
          catch (e) { log("    read failed: " + e.message); }
        }
        if (p.notify || p.indicate) {
          try {
            c.addEventListener("characteristicvaluechanged", onValue);
            await c.startNotifications();
            if (id !== short("2a19")) listening++;
            if (id === D.DISTO_DISTANCE) builtIn = true;
          } catch (e) { log("    listen failed: " + e.message); }
        }
      }
    }
    if (!device.gatt.connected) throw new Error("the device disconnected during setup");
    $("connect").textContent = "Disconnect";
    if (builtIn && state) { stateChar = state; log("Checking the state channel every 2 seconds"); }
    $("measure").hidden = !(builtIn && command);
    $("setup").open = listening > 0 && !builtIn && !rule;
    ruleState();
    if (listening) say("Connected. Take a measurement.");
    else say("Connected, but no known data service was found. See the setup steps in the README, then use Device report.", true);
  } catch (e) {
    log("Connect failed: " + e.name + ": " + e.message);
    if (device && device.gatt.connected) device.gatt.disconnect();
    say(e.name === "NotFoundError" ? "No device chosen." : "Could not connect: " + e.message, true);
  } finally { $("connect").disabled = false; }
}
$("connect").onclick = connect;

// ---- learning the format
function ruleState() {
  $("ruleState").textContent = builtIn ? "This device is recognised, so there is nothing to teach." : rule ? "Format learned. New measurements are saved automatically."
    : samples.length ? `${samples.length} reading matched. Now measure a clearly different distance.` : "Format not learned yet.";
}
$("match").onclick = () => {
  const metres = parse($("shown").value);
  if (!D.plausible(metres)) { say("Type the distance like this: " + EXAMPLE[unit], true); return; }
  if (!packets.length) { say("No data has arrived since the last match. Take a measurement first.", true); return; }
  if (samples.some((s) => Math.abs(s.metres - metres) < 0.05)) { say("That is too close to an earlier reading. Measure a different distance.", true); return; }
  const sample = { metres, tolerance: unit === "m" ? 0.0011 : 0.0016, packets };
  const found = D.learn([...samples, sample]);
  log(`MATCH ${metres.toFixed(4)} m against ${packets.length} packets: ${found.length} candidates ${JSON.stringify(found.slice(0, 5))}`);
  packets = [];
  if (!found.length) { say("No match. Check the number and units, then measure again. If it keeps failing, copy the Device report.", true); return; }
  samples.push(sample);
  $("shown").value = "";
  if (samples.length >= 2) { rule = found[0]; pref.set("rule", rule); samples = []; say("Format learned. Take a third measurement to check it."); }
  else say("First reading matched. Now measure a clearly different distance.");
  ruleState();
};
$("forget").onclick = () => { rule = null; samples = []; packets = []; pref.set("rule", null); ruleState(); say("Starting over. Take a measurement."); };

// ---- export
async function send(files) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); return; }
    catch (e) { if (e.name === "AbortError") return; log("Share failed: " + e.message); }
  }
  for (const f of files) {
    const a = el("a", { href: URL.createObjectURL(f), download: f.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
}
$("csv").onclick = () => {
  if (!records.length) { say("Nothing to export yet."); return; }
  send([new File(["\ufeff" + D.csv([...records].reverse())], "measurements.csv", { type: "text/csv" })]);
};
$("photos").onclick = () => {
  const files = records.filter((r) => r.photo).map((r) =>
    new File([Uint8Array.from(atob(r.photo.split(",")[1]), (c) => c.charCodeAt(0))], `photo-${r.id}.jpg`, { type: "image/jpeg" }));
  if (files.length) send(files); else say("No photos to export yet.");
};
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("log").value); say("Report copied."); }
  catch { $("log").focus(); $("log").select(); say("Report selected. Use Copy from the menu."); }
};

// ---- start
$("add").onclick = () => {
  const m = parse($("manual").value);
  if (!D.plausible(m)) { say("Type a distance like this: " + EXAMPLE[unit], true); return; }
  $("manual").value = ""; addRecord(m, "manual");
};
$("unit").value = unit;
unitHints();
$("unit").onchange = () => { unit = $("unit").value; pref.set("unit", unit); unitHints(); if (records.length) $("big").textContent = show(records[0].metres); render(); };
$("extra").value = pref.get("extra", "");
$("extra").onchange = () => pref.set("extra", $("extra").value);
ruleState();
if (!navigator.bluetooth) say("This browser has no Web Bluetooth. Open this page in the Bluefy app.", true);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
store("readonly", (s) => s.getAll()).then((all) => {
  const have = new Set(records.map((r) => r.id));
  records = [...records, ...all.filter((r) => !have.has(r.id))].sort((a, b) => b.id - a.id); render();
}).catch((e) => say("Storage is unavailable, so measurements will not be kept: " + (e && e.message), true));
