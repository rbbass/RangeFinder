// Turns raw Bluetooth packets into metres. The Stabila LD 250 BT uses the Leica DISTO
// service, which is built in. For any other device a decoder is learned: the user types what the device displays and we keep every
// interpretation of the packet that agrees, across at least two different readings.
(function (root) {
  const DISTO_DISTANCE = "3ab10101-f831-4395-b29d-570977d5bf94";
  // Bluefy reports UUIDs in capitals and shortens standard ones ("180F").
  const uuid = (u) => {
    u = String(u).toLowerCase();
    return /^[0-9a-f]{4}$/.test(u) ? `0000${u}-0000-1000-8000-00805f9b34fb` : u;
  };
  const DISTO_STATE = "3ab1010a-f831-4395-b29d-570977d5bf94";
  // Message codes from the Stabila LD 250 BT manual: [cause, correction]
  const MESSAGES = {
    204: ["Calculation error", "Perform measurement again."],
    240: ["Data transfer error", "Repeat procedure."],
    252: ["Temperature too high", "Let device cool down."],
    253: ["Temperature too low", "Warm device up."],
    254: ["Battery voltage too low for measurements", "Change batteries."],
    255: ["Received signal too weak, measuring time too long", "Change target surface (e.g. white paper)."],
    256: ["Received signal too high", "Change target surface (e.g. white paper)."],
    257: ["Too much background light", "Shadow target area."],
    258: ["Measurement outside of measuring range", "Correct range."],
    260: ["Laser beam interrupted", "Repeat measurement."],
  };
  const UNITS = { m: 1, ft: 0.3048, in: 0.0254 };
  const MIN_M = 0.01, MAX_M = 200;
  const plausible = (v) => Number.isFinite(v) && v >= MIN_M && v <= MAX_M;

  const READERS = {
    f32: [4, (d, o, le) => d.getFloat32(o, le)],
    f64: [8, (d, o, le) => d.getFloat64(o, le)],
    u16: [2, (d, o, le) => d.getUint16(o, le)],
    u32: [4, (d, o, le) => d.getUint32(o, le)],
  };
  // Metres per count: integers are normally sent as cm, mm or a fraction of a mm.
  const SCALES = {
    f32: [1, 0.001, 0.3048, 0.0254], f64: [1, 0.001, 0.3048, 0.0254],
    u16: [0.01, 0.001, 0.0001], u32: [0.001, 0.0001, 0.00001, 0.000001],
  };
  const TEXT_SCALES = [1, 0.001, 0.3048, 0.0254];

  const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
  const fromHex = (s) => Uint8Array.from((s.match(/[0-9a-f]{2}/gi) || []).map((x) => parseInt(x, 16)));
  const textNumbers = (b) => {
    const s = Array.from(b, (x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : " ")).join("");
    return (s.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => parseFloat(x.replace(",", ".")));
  };

  function decode(rule, bytes) {
    let v;
    if (rule.type === "text") v = textNumbers(bytes)[rule.index];
    else {
      if (bytes.length !== rule.length) return null;
      v = READERS[rule.type][1](view(bytes), rule.offset, rule.le);
    }
    v *= rule.scale;
    return plausible(v) ? v : null;
  }

  function candidates(bytes, metres, tolerance) {
    const out = [], near = (v) => plausible(v) && Math.abs(v - metres) <= tolerance;
    textNumbers(bytes).forEach((n, index) => TEXT_SCALES.forEach((scale) => {
      if (near(n * scale)) out.push({ type: "text", index, scale });
    }));
    for (const type in READERS) {
      const [size, read] = READERS[type];
      for (let offset = 0; offset + size <= bytes.length; offset++)
        for (const le of [true, false])
          for (const scale of SCALES[type])
            if (near(read(view(bytes), offset, le) * scale))
              out.push({ type, offset, le, scale, length: bytes.length });
    }
    return out;
  }

  // samples: [{metres, tolerance, packets: [{uuid, bytes}]}] -> rules matching all of them
  function learn(samples) {
    let rules = null;
    for (const s of samples) {
      const found = new Map();
      for (const p of s.packets)
        for (const c of candidates(p.bytes, s.metres, s.tolerance)) {
          const r = { uuid: p.uuid, ...c };
          found.set(JSON.stringify(r), r);
        }
      rules = rules ? new Map([...rules].filter(([k]) => found.has(k))) : found;
    }
    return rules ? [...rules.values()] : [];
  }

  function measure(id, bytes, rule) {
    if (rule) return uuid(rule.uuid) === uuid(id) ? decode(rule, bytes) : null;
    if (uuid(id) === DISTO_DISTANCE && bytes.length >= 4) {
      const v = view(bytes).getFloat32(0, true);
      return plausible(v) ? v : null;
    }
    return null;
  }

  // How the laser sends message codes is undocumented, so accept a known code as text
  // ("E255"), a whole-packet integer or a float. No code is a possible distance (50 m range).
  function messageCode(id, bytes) {
    id = uuid(id);
    if (id !== DISTO_STATE && id !== DISTO_DISTANCE) return null;
    const d = view(bytes), found = [];
    if (id === DISTO_STATE) {
      const text = String.fromCharCode(...bytes).match(/^\D{0,2}(\d{3})\D*$/);
      if (text) found.push(Number(text[1]));
      if (bytes.length === 2) found.push(d.getUint16(0, true), d.getUint16(0, false));
      if (bytes.length === 4) found.push(d.getUint32(0, true), d.getUint32(0, false));
    }
    if (bytes.length === 4) found.push(d.getFloat32(0, true));
    const code = found.find((n) => Object.hasOwn(MESSAGES, n));
    return code === undefined ? null : code;
  }

  // Metres stay decimal; feet and inches are shown to the nearest 1/16 inch.
  function format(metres, unit) {
    if (unit === "m") return metres.toFixed(3) + " m";
    const total = Math.round((metres / UNITS.in) * 16);
    const feet = unit === "ft" ? Math.floor(total / 192) : 0;
    const rest = total - feet * 192, whole = Math.floor(rest / 16);
    let top = rest % 16, bottom = 16;
    while (top && top % 2 === 0) { top /= 2; bottom /= 2; }
    const inches = !top ? `${whole}` : whole ? `${whole} ${top}/${bottom}` : `${top}/${bottom}`;
    return (feet ? `${feet}' ` : "") + inches + '"';
  }

  // Accepts a plain number in the chosen unit, or for feet and inches: 11' 7 9/16", 7 9/16"
  function parse(text, unit) {
    const s = text.trim().replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201c\u201d\u2033]|''/g, '"');
    if (/^\d*[.,]?\d+$/.test(s)) return parseFloat(s.replace(",", ".")) * UNITS[unit];
    if (unit === "m") return NaN;
    const p = s.match(/^(?:(\d+(?:\.\d+)?)\s*(?:'|ft))?\s*(?:(\d+(?:\.\d+)?)(?![\d.]*\/))?\s*(?:(\d+)\/(\d+))?\s*("|in)?$/i);
    if (!p || (!p[1] && !p[2] && !p[3]) || (p[5] && !p[2] && !p[3])) return NaN;
    // In feet, a fraction with no mark could mean feet or inches, so refuse to guess.
    if (unit === "ft" && !p[1] && !p[5]) return NaN;
    if (p[3] && !(Number(p[4]) > 0)) return NaN;
    return Number(p[1] || 0) * UNITS.ft + (Number(p[2] || 0) + (p[3] ? p[3] / p[4] : 0)) * UNITS.in;
  }

  function csv(records) {
    const cell = (v) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const rows = records.map((r) => [
      r.id, new Date(r.time).toISOString(), r.label, r.metres.toFixed(4),
      (r.metres / UNITS.ft).toFixed(4), r.gps && r.gps.lat, r.gps && r.gps.lon,
      r.gps && Math.round(r.gps.accuracy), r.photo ? "photo-" + r.id + ".jpg" : "", r.source, r.raw,
    ]);
    const head = ["id", "time_utc", "label", "distance_m", "distance_ft", "latitude", "longitude",
      "gps_accuracy_m", "photo_file", "source", "raw_packet"];
    return [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  const api = { uuid, MESSAGES, messageCode, DISTO_STATE, UNITS, MIN_M, MAX_M, plausible, toHex, fromHex, decode, learn, measure, format, parse, csv, DISTO_DISTANCE };
  if (typeof module !== "undefined") module.exports = api; else root.Decode = api;
})(this);
