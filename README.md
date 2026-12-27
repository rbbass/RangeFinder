# RangeFinder

Web app that collects measurements from a Stabila LD 250 BT laser distance measurer on an iPad or iPhone. Each measurement is saved with its time, a label, and optionally a GPS location and photo, and can be exported as CSV.

Safari has no Web Bluetooth, so open the page in [Bluefy](https://apps.apple.com/app/id1492822055). The page must be served over HTTPS (GitHub Pages works).

## First-time setup

Stabila does not publish the LD 250 BT's data format, so the app learns it:

1. Close the Stabila app, turn on Bluetooth on the device, and tap **Connect**.
2. Take a measurement, type what the device shows, and tap **Match**.
3. Repeat with a clearly different distance.

If the app connects but finds no data service, look the device up in a Bluetooth scanner app such as LightBlue or nRF Connect. Paste its service UUIDs into **Device report > Extra service UUIDs** and reconnect. Web Bluetooth only shows a page the services it asks for by UUID.

## Data

Measurements stay in the browser on the device; nothing is uploaded. Clearing Bluefy's website data deletes them, so export regularly.

## Tests

`node --test test/*.test.js`
