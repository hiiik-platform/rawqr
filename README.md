# RawQR

Local-only QR code scanner for the browser. No server processing, no uploads — everything runs on your device. Scan QR codes, view the raw data, keep a local history, and export or share as needed.

Project home and issue tracker: https://github.com/pulseone-cp/RawQR

## Features
- Camera selection and flip between available cameras
- QR-only scanning using native BarcodeDetector (when available) with jsQR fallback
- Torch/flashlight toggle on supported devices
- Visual overlay and scan flash effect when a code is detected
- Local history (stored in your browser) with thumbnail, timestamp, and data
- Remove single entries or clear all
- Export history as JSON
- Share scanned content using the device share sheet (where supported)
- Open scanned data in the QR generator at https://qr.pulse.one

## Privacy
RawQR runs entirely in your browser. No scanned data is sent to any server by this app. History is saved in your localStorage and stays on your device unless you choose to export or share it.

## Quick start
1. Serve the project via any static/PHP-capable server (camera access usually requires HTTPS or http://localhost).  
2. Open `index.php` in your browser.  
3. Select a camera and press “Start scanning.”

Notes:
- Many browsers require HTTPS or localhost for camera access.
- Torch control is only available on devices/cameras that support it.

## Tech stack
- Bootstrap 5 and jQuery for UI
- Native `BarcodeDetector` API for QR (when available)
- [jsQR](https://github.com/cozmo/jsQR) fallback for QR detection

## Development
- Main entry: `index.php` (adds cache-busting for local assets)
- Assets: `assets/js/app.js`, `assets/css/styles.css`

## Contributing
Issues and pull requests are welcome! Please open an issue first to discuss major changes.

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
