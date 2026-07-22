<?php
// rawqr – Local Code Scanner (PHP entry for dynamic cache-busting)
// Send no-cache headers for the HTML document so updates are always fetched
header('Cache-Control: no-cache, no-store, must-revalidate');
header('Pragma: no-cache');
header('Expires: 0');
header("Content-Security-Policy: default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'none'");
header('Permissions-Policy: camera=(self)');
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');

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
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>rawqr – Local QR Scanner</title>
  <meta name="description" content="Scan QR codes in your browser. All processing happens locally.">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' fill='%23000'/%3E%3Cpath d='M10 10h30v30H10zM60 10h30v10H60zM60 25h10v15H60zM75 25h15v15H75zM10 60h10v30H10zM25 60h15v15H25zM60 60h30v30H60z' fill='%23fff'/%3E%3C/svg%3E">
  <!-- Bootstrap CSS -->
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" integrity="sha384-QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH" crossorigin="anonymous">
  <link href="assets/css/styles.css?v=<?= htmlspecialchars($cssV, ENT_QUOTES) ?>" rel="stylesheet">
</head>
<body>
<nav class="navbar navbar-expand-lg navbar-dark bg-dark">
  <div class="container-fluid">
    <a class="navbar-brand" href="#">rawqr</a>
    <span class="navbar-text text-secondary">Scan raw data from QR codes – local-only</span>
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
                <button id="startBtn" type="button" class="btn btn-primary">Start scanning</button>
                <button id="stopBtn" type="button" class="btn btn-outline-secondary" disabled>Stop</button>
                <button id="torchBtn" type="button" class="btn btn-outline-dark" disabled>Toggle torch</button>
                <div class="btn-group ms-auto" role="group" aria-label="Orientation">
                  <button id="btnLandscape" type="button" class="btn btn-outline-secondary active" title="Prefer landscape preview">Landscape</button>
                  <button id="btnPortrait" type="button" class="btn btn-outline-secondary" title="Prefer portrait preview">Portrait</button>
                </div>
              </div>
            </div>
          </div>

          <div id="videoWrapper" class="mt-3 position-relative video-wrapper landscape">
            <video id="preview" class="rounded border bg-black" title="Camera preview" playsinline></video>
            <canvas id="overlay" class="position-absolute top-0 start-0" aria-hidden="true"></canvas>
            <div id="flash" class="position-absolute top-0 start-0 scan-flash d-none" aria-hidden="true"></div>
          </div>

          <div id="status" class="form-text mt-2" role="status" aria-live="polite">Idle.</div>
        </div>
      </div>
    </div>

    <div class="col-12 col-lg-6">
      <div class="card shadow-sm">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span>Last scans</span>
          <div>
            <button id="exportBtn" type="button" class="btn btn-sm btn-outline-secondary me-2">Export JSON</button>
            <button id="clearAllBtn" type="button" class="btn btn-sm btn-outline-danger">Clear all</button>
          </div>
        </div>
        <div class="card-body">
          <div id="historyList" class="vstack gap-3"></div>
          <div id="noHistory" class="text-muted">No scans yet. Start the camera and scan a code to see it here.</div>
        </div>
      </div>
    </div>
  </div>
</main>


<!-- jsQR for QR-code scanning (QR-only) -->
<script src="https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js" integrity="sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx" crossorigin="anonymous"></script>

<script src="assets/js/app.js?v=<?= htmlspecialchars($jsV, ENT_QUOTES) ?>"></script>
</body>
</html>
