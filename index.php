<?php
// rawqr – Offline Code Scanner (PHP entry for dynamic cache-busting)
// Send no-cache headers for the HTML document so updates are always fetched
header('Cache-Control: no-cache, no-store, must-revalidate');
header('Pragma: no-cache');
header('Expires: 0');

function asset_version(string $relativePath): string {
    $full = __DIR__ . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relativePath);
    if (is_file($full)) {
        $hash = @sha1_file($full) ?: '';
        $mtime = @filemtime($full) ?: time();
        $hashShort = $hash ? substr($hash, 0, 10) : 'nohash';
        return $hashShort . '-' . $mtime;
    }
    // Fallback to current time if file missing (avoids 304 cache)
    return (string) time();
}

$cssV = asset_version('assets/css/styles.css');
$jsV  = asset_version('assets/js/app.js');
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>rawqr – Offline QR Scanner</title>
  <meta name="description" content="Scan QR codes in your browser. All processing happens locally.">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' fill='%23000'/%3E%3Cpath d='M10 10h30v30H10zM60 10h30v10H60zM60 25h10v15H60zM75 25h15v15H75zM10 60h10v30H10zM25 60h15v15H25zM60 60h30v30H60z' fill='%23fff'/%3E%3C/svg%3E">
  <!-- Bootstrap CSS -->
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" crossorigin="anonymous">
  <link href="assets/css/styles.css?v=<?= htmlspecialchars($cssV, ENT_QUOTES) ?>" rel="stylesheet">
</head>
<body>
<nav class="navbar navbar-expand-lg navbar-dark bg-dark">
  <div class="container-fluid">
    <a class="navbar-brand" href="#">rawqr</a>
    <span class="navbar-text text-secondary">Scan raw data from QR codes – local-only</span>
    <div class="ms-auto d-flex align-items-center">
      <a class="btn btn-outline-light btn-sm" href="https://github.com/pulseone-cp/RawQR" target="_blank" rel="noopener noreferrer" title="View on GitHub">
        <!-- GitHub mark SVG -->
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" class="bi bi-github me-1" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.62 7.62 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>
        </svg>
        GitHub
      </a>
    </div>
  </div>
</nav>

<main class="container my-4">
  <div class="row g-4">
    <div class="col-12 col-lg-6">
      <div class="card shadow-sm">
        <div class="card-header">Scanner</div>
        <div class="card-body">
          <div class="row g-3 align-items-end">
            <div class="col-12 col-md-6">
              <label for="cameraSelect" class="form-label">Camera</label>
              <div class="input-group">
                <select class="form-select" id="cameraSelect" aria-label="Select camera"></select>
                <button id="flipCameraBtn" class="btn btn-outline-secondary" type="button" title="Flip camera">Flip</button>
              </div>
            </div>
            <div class="col-12">
              <div class="btn-toolbar gap-2 flex-wrap" role="toolbar">
                <button id="startBtn" class="btn btn-primary">Start scanning</button>
                <button id="stopBtn" class="btn btn-outline-secondary" disabled>Stop</button>
                <button id="torchBtn" class="btn btn-outline-dark" disabled>Toggle torch</button>
                <div class="btn-group ms-auto" role="group" aria-label="Orientation">
                  <button id="btnLandscape" type="button" class="btn btn-outline-secondary active" title="Prefer landscape preview">Landscape</button>
                  <button id="btnPortrait" type="button" class="btn btn-outline-secondary" title="Prefer portrait preview">Portrait</button>
                </div>
              </div>
            </div>
          </div>

          <div id="videoWrapper" class="mt-3 position-relative video-wrapper landscape">
            <video id="preview" class="rounded border bg-black" playsinline></video>
            <canvas id="overlay" class="position-absolute top-0 start-0"></canvas>
            <div id="flash" class="position-absolute top-0 start-0 scan-flash d-none"></div>
          </div>

          <div id="status" class="form-text mt-2">Idle.</div>
        </div>
      </div>
    </div>

    <div class="col-12 col-lg-6">
      <div class="card shadow-sm">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span>Last scans</span>
          <div>
            <button id="exportBtn" class="btn btn-sm btn-outline-secondary me-2">Export JSON</button>
            <button id="clearAllBtn" class="btn btn-sm btn-outline-danger">Clear all</button>
          </div>
        </div>
        <div class="card-body">
          <div id="historyList" class="vstack gap-3"></div>
          <div id="noHistory" class="text-muted">No scans yet. Start the camera and scan a code to see it here.</div>
          <input id="importFile" type="file" accept="application/json" class="d-none">
        </div>
      </div>
    </div>
  </div>
</main>


<!-- jQuery -->
<script src="https://code.jquery.com/jquery-3.7.1.min.js" crossorigin="anonymous"></script>
<!-- Bootstrap JS -->
<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js" crossorigin="anonymous"></script>
<!-- jsQR for QR-code fallback when BarcodeDetector is unavailable -->
<script src="https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js"></script>

<script src="assets/js/app.js?v=<?= htmlspecialchars($jsV, ENT_QUOTES) ?>"></script>
</body>
</html>