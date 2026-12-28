# RangeFinder

Web app that collects measurements from a Stabila LD 250 BT laser distance measurer on an iPad or iPhone. Each measurement is saved with its time, a label, and optionally a GPS location and photo, and can be exported as CSV.

Safari has no Web Bluetooth, so open the page in [Bluefy](https://apps.apple.com/app/id1492822055). The page must be served over HTTPS (GitHub Pages works).

## Use

Close the Stabila app, turn on Bluetooth on the laser, and tap **Connect**. Press the laser's button and each measurement is saved. **Measure** triggers the laser from the app (confirmed on an LD 250 BT).

## Bluetooth format

A device report from an LD 250 BT shows it uses the Leica DISTO service, `3ab10100-f831-4395-b29d-570977d5bf94`:

| Characteristic | Use |
| --- | --- |
| `3ab10101-...` | Distance in metres, little-endian 32-bit float (indicate) |
| `3ab10102-...` | Sent after each distance, `00 00` in every sample; probably the display unit |
| `3ab1010a-...` | State response, 4 bytes, `00 00 00 00` when idle. Stays zero even while the laser shows message 255, so message codes appear only on the laser's screen |
| `3ab10109-...` | Commands (write without response); `g` takes a measurement |

## Other devices

For a device with another format, open **Teach the app your device**, take a measurement, type what the device shows and tap **Match**. Repeat with a clearly different distance.

If the app connects but finds no data service, look the device up in a Bluetooth scanner app such as LightBlue or nRF Connect. Paste its service UUIDs into **Device report > Extra service UUIDs** and reconnect. Web Bluetooth only shows a page the services it asks for by UUID.

## Data

Measurements stay in the browser on the device; nothing is uploaded. Clearing Bluefy's website data deletes them, so export regularly.

## Tests

`node --test test/*.test.js`

## Native test app

`RangeFinderTest.swiftpm` is a small iPad app that checks whether the laser and Apple's RoomPlan room scanning both work from Swift Playground. Open the folder in Swift Playground on a LiDAR iPad and tap Run. It is a feasibility test, separate from the web app.
