# RawQR

RawQR is a browser-based QR code scanner focused on displaying the exact encoded data. QR images are processed locally on the device; scanned content is not uploaded to a server.

## Features

- QR scanning through the device camera
- Camera selection and switching between available cameras
- Torch control on supported cameras
- Landscape and portrait preview modes
- Detection overlay, visual flash, and vibration feedback
- Local scan history with thumbnails and timestamps
- Duplicate protection without altering whitespace in raw data
- Individual deletion or complete history cleanup
- JSON export of the scan history
- Sharing through the device share sheet when supported
- Transfer of scanned content to the QR generator at `https://qr.pulse.one`
- Graceful handling of disconnected cameras and limited browser storage

## Privacy and security

Scanning and QR decoding happen entirely in the browser. Scan history is stored in `localStorage` and remains on the device unless it is explicitly exported, shared, or opened in the external QR generator.

The application uses a restrictive Content Security Policy, browser permission restrictions, integrity checks for CDN resources, and safe DOM rendering for stored scan data.

Bootstrap and jsQR are loaded from version-pinned CDNs. An internet connection is therefore required when these resources are not already cached. Loading these resources does not transmit scanned QR content.

## Requirements

- A current browser with camera access and Canvas support
- HTTPS in production, or `http://localhost` for local development
- A PHP-capable web server
- Camera permission granted by the user

Torch control and native sharing depend on browser and device support.

## Quick start

1. Serve the project through a PHP-capable web server.
2. Open `index.php` over HTTPS or through `http://localhost`.
3. Select a camera and choose **Start scanning**.
4. Point the camera at a QR code.

For local development, PHP's built-in server can be used:

```shell
php -S 127.0.0.1:8000
```

Then open `http://127.0.0.1:8000/` in the browser.

## Storage behavior

Up to 200 unique scans are retained. If browser storage becomes full, RawQR first omits the newest thumbnail and then removes the oldest entries as needed so the new raw value can still be saved. Exact duplicate values are not added again, while values that differ only by whitespace remain distinct.

Clearing site data in the browser also removes the scan history.

## Technology

- PHP entry point for response headers and asset cache-busting
- Vanilla JavaScript for camera handling, scanning, and history management
- Bootstrap 5.3.3 for styling
- jsQR 1.4.0 for QR detection
- Browser APIs: MediaDevices, Canvas, Web Share, Vibration, and localStorage

## Project structure

```text
index.php
assets/
  css/
    styles.css
  js/
    app.js
```

## Verification

The project can be checked with the following commands:

```shell
php -l index.php
node --check assets/js/app.js
```

## License

MIT License

Copyright (c) 2025 pulse.one

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
