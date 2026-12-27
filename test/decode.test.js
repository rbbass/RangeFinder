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
