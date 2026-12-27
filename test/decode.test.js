const test = require("node:test"), assert = require("node:assert");
const D = require("../decode.js");
const f32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return b; };
const mm = (v) => { const b = new Uint8Array([0xaa, 7, 0, 0, 0, 0, 0x55]); new DataView(b.buffer).setUint32(2, v); return b; };
const text = (s) => new TextEncoder().encode(s);
const S = (metres, bytes) => ({ metres, tolerance: 0.0011, packets: [{ uuid: "battery", bytes: new Uint8Array([90]) }, { uuid: "x", bytes }] });

for (const [name, make] of [["float metres", f32], ["big-endian mm in a frame", (m) => mm(Math.round(m * 1000))], ["text", (m) => text(`D: ${m.toFixed(3)}m\r\n`)]])
  test("learns " + name, () => {
    const [rule] = D.learn([S(2.345, make(2.345)), S(11.02, make(11.02))]);
    assert.ok(rule);
    assert.ok(Math.abs(D.measure("x", make(7.891), rule) - 7.891) < 0.001);
    assert.equal(D.measure("other", make(7.891), rule), null);
  });
test("rejects data that does not match", () => assert.deepEqual(D.learn([S(2.345, f32(9)), S(3, f32(3))]), []));
test("reads the DISTO characteristic without learning", () => assert.ok(Math.abs(D.measure(D.DISTO_DISTANCE, f32(3.5), null) - 3.5) < 1e-6));
test("csv quotes labels", () => {
  const out = D.csv([{ id: 1, time: 0, label: 'a "b", c', metres: 1, gps: null, photo: null, source: "manual", raw: "" }]);
  assert.match(out, /1,1970-01-01T00:00:00.000Z,"a ""b"", c",1.0000,3.2808,,,,,manual,/);
});
test("decodes packets reported by a real LD 250 BT, with Bluefy's capitalised UUIDs", () => {
  const id = "3AB10101-F831-4395-B29D-570977D5BF94";
  for (const [hex, m] of [["cc 5d cb 3e", 0.3972], ["a8 c6 04 41", 8.2985], ["25 75 1e 40", 2.4759]])
    assert.equal(D.measure(id, D.fromHex(hex), null).toFixed(4), m.toFixed(4));
  assert.equal(D.measure("3AB10102-F831-4395-B29D-570977D5BF94", D.fromHex("00 00"), null), null);
  assert.equal(D.uuid("2A25"), "00002a25-0000-1000-8000-00805f9b34fb");
});

const IN = 0.0254;
test("shows feet and inches to the nearest 1/16", () => {
  for (const [inches, ft, inch] of [[139.5625, `11' 7 9/16"`, `139 9/16"`], [7.5, `7 1/2"`, `7 1/2"`], [0.25, `1/4"`, `1/4"`],
    [12, `1' 0"`, `12"`], [11.99, `1' 0"`, `12"`], [24.0625, `2' 1/16"`, `24 1/16"`], [15.03, `1' 3"`, `15"`]]) {
    assert.equal(D.format(inches * IN, "ft"), ft);
    assert.equal(D.format(inches * IN, "in"), inch);
  }
  assert.equal(D.format(3.5441, "m"), "3.544 m");
});
test("reads back everything it shows", () => {
  for (let n = 1; n < 3000; n++) for (const u of ["ft", "in"]) {
    const m = (n / 16) * IN;
    assert.ok(Math.abs(D.parse(D.format(m, u), u) - m) < 1e-9, D.format(m, u));
  }
});
test("parses typed distances", () => {
  const near = (s, u, inches) => assert.ok(Math.abs(D.parse(s, u) / IN - inches) < 1e-9, s);
  near("11.5", "ft", 138); near("7 9/16", "in", 7.5625); near("11\u2019 7 9/16\u201d", "ft", 139.5625);
  near("5'", "ft", 60); near("5 ft 3 in", "ft", 63); near("3,5", "in", 3.5);
  assert.ok(Math.abs(D.parse("3,5", "m") - 3.5) < 1e-9);
  for (const [s, u] of [["7 9/16", "ft"], ["11 7 9/16", "ft"], ["1/0", "in"], ["", "ft"], ['"', "in"], ["7 1/2", "m"], ["abc", "in"]])
    assert.ok(Number.isNaN(D.parse(s, u)), s + u);
});

test("recognises message codes in each likely format", () => {
  const state = "3AB1010A-F831-4395-B29D-570977D5BF94", dist = "3AB10101-F831-4395-B29D-570977D5BF94";
  for (const code of Object.keys(D.MESSAGES).map(Number)) {
    const le = new Uint8Array(4); new DataView(le.buffer).setUint32(0, code, true);
    for (const b of [text("E" + code), text(code + "\0"), le, le.slice().reverse(), f32(code)])
      assert.equal(D.messageCode(state, b), code);
    assert.equal(D.messageCode(dist, f32(code)), code);
    assert.equal(D.measure(dist, f32(code), null), null);
  }
  assert.equal(Object.keys(D.MESSAGES).length, 10);
  for (const hex of ["00 00 00 00", "01 00 00 00", "45 31 32 33"]) assert.equal(D.messageCode(state, D.fromHex(hex)), null);
  for (const hex of ["cc 5d cb 3e", "a8 c6 04 41"]) assert.equal(D.messageCode(dist, D.fromHex(hex)), null);
  assert.equal(D.messageCode("3AB10102-F831-4395-B29D-570977D5BF94", D.fromHex("ff 00")), null);
});
