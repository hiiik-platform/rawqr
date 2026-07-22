/* rawqr - Local QR code scanner
 * Uses Bootstrap and jsQR (no ZXing)
 * All processing is local; persists history in localStorage
 */
(function(){
  const STORAGE_KEY = 'rawqr.history.v2';
  const SCAN_INTERVAL_MS = 100;


  // Simple prefixed logger
  const LOG_PREFIX = '[rawqr]';
  const log = {
    info: (...a) => console.info(LOG_PREFIX, ...a),
    warn: (...a) => console.warn(LOG_PREFIX, ...a),
    error: (...a) => console.error(LOG_PREFIX, ...a),
    debug: (...a) => console.debug(LOG_PREFIX, ...a)
  };

  const els = {
    video: document.getElementById('preview'),
    overlay: document.getElementById('overlay'),
    status: document.getElementById('status'),
    cameraSelect: document.getElementById('cameraSelect'),
    startBtn: document.getElementById('startBtn'),
    stopBtn: document.getElementById('stopBtn'),
    torchBtn: document.getElementById('torchBtn'),
    flipBtn: document.getElementById('flipCameraBtn'),
    historyList: document.getElementById('historyList'),
    noHistory: document.getElementById('noHistory'),
    exportBtn: document.getElementById('exportBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    flash: document.getElementById('flash'),
    videoWrapper: document.getElementById('videoWrapper'),
    btnLandscape: document.getElementById('btnLandscape'),
    btnPortrait: document.getElementById('btnPortrait')
  };

  let currentDeviceId = null;
  let devices = [];
  let cameraListPromise = null;
  let lastSaved = { text: null, format: null, ts: 0 };
  let running = false;
  let stream = null; // current MediaStream
  let rafId = null;
  let lastFrameProcessedAt = 0;
  let cameraOperationId = 0;
  let torchOn = false;
  let orientation = 'landscape';
  let orientationLocked = false; // set to true after user clicks an orientation button

  function setStatus(msg){ els.status.textContent = msg; try { log.info('status:', msg); } catch {} }

  // Orientation helpers
  function isMobileDevice(){
    try {
      return /Mobi|Android|iPhone|iPad|iPod|Windows Phone/i.test(navigator.userAgent) || (navigator.maxTouchPoints||0) > 1;
    } catch { return false; }
  }
  function isPortraitMode(){
    try { return window.matchMedia && window.matchMedia('(orientation: portrait)').matches; } catch { return window.innerHeight > window.innerWidth; }
  }
  function setOrientation(mode){
    if (!els.videoWrapper) return;
    orientation = (mode === 'portrait') ? 'portrait' : 'landscape';
    els.videoWrapper.classList.toggle('landscape', orientation === 'landscape');
    els.videoWrapper.classList.toggle('portrait', orientation === 'portrait');
    if (els.btnLandscape && els.btnPortrait){
      els.btnLandscape.classList.toggle('active', orientation === 'landscape');
      els.btnPortrait.classList.toggle('active', orientation === 'portrait');
    }
    clearOverlay();
    log.info('orientation set', orientation);
  }
  function autoPreferOrientation(){
    if (!orientationLocked && isMobileDevice() && isPortraitMode()){
      setOrientation('landscape');
    }
  }
  function handleResize(){
    autoPreferOrientation();
    clearOverlay();
  }

  async function refreshCameraList(){
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error('Camera enumeration not supported');
      const all = await navigator.mediaDevices.enumerateDevices();
      const previousDeviceId = currentDeviceId;
      devices = all.filter(d => d.kind === 'videoinput').map(d => ({ deviceId: d.deviceId, label: d.label }));
      log.info('cameras found:', devices.length, devices);
      const select = els.cameraSelect;
      select.replaceChildren();
      devices.forEach((d, idx) => {
        const label = d.label || `Camera ${idx+1}`;
        select.appendChild(new Option(label, d.deviceId));
      });
      if (!devices.length) {
        setStatus('No video input devices found.');
      }
      // Try to choose back camera by default
      const previous = devices.find(d => d.deviceId === previousDeviceId);
      const back = devices.find(d => /back|rear|environment/i.test(d.label));
      currentDeviceId = (previous || back || devices[0])?.deviceId || null;
      if (currentDeviceId) select.value = currentDeviceId;
      // enable/disable controls based on availability
      els.startBtn.disabled = false; // keep Start enabled to allow permission prompt even if none listed yet
      els.flipBtn.disabled = devices.length < 2;
      if (!running) {
        torchOn = false;
        els.torchBtn.disabled = true;
        setTorchUI();
      }
      // If labels are missing (common before permission), hint the user
      const hasLabels = devices.some(d => d.label);
      if (!hasLabels && devices.length) {
        setStatus('Camera access not yet granted. Click Start to grant permission and see camera names.');
      }
    } catch (e) {
      log.error('enumerate devices failed', e);
      setStatus('Could not enumerate cameras. Grant camera permission and reload.');
    }
  }

  function stopTracks(mediaStream){
    try {
      mediaStream?.getTracks?.().forEach(track => track.stop());
    } catch (e) {
      log.error('failed to stop media stream', e);
    }
  }

  function listCameras(){
    if (cameraListPromise) return cameraListPromise;
    cameraListPromise = refreshCameraList().finally(() => { cameraListPromise = null; });
    return cameraListPromise;
  }

  async function acquireCameraStream(operationId){
    const fallbackConstraints = { facingMode: { ideal: 'environment' }, focusMode: 'continuous' };
    const videoConstraints = currentDeviceId
      ? { deviceId: { exact: currentDeviceId }, focusMode: 'continuous' }
      : fallbackConstraints;

    log.info('starting getUserMedia with constraints', videoConstraints);
    try {
      return await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
    } catch (e) {
      const selectedCameraUnavailable = currentDeviceId &&
        (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError');
      if (!selectedCameraUnavailable) throw e;
      if (!running || operationId !== cameraOperationId) throw e;

      log.warn('selected camera is unavailable; retrying with default camera', e);
      currentDeviceId = null;
      return navigator.mediaDevices.getUserMedia({ video: fallbackConstraints, audio: false });
    }
  }


  async function start(){
    // Basic support checks before changing state
    log.info('start clicked', { isSecureContext: window.isSecureContext, hasMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) });
    if (!window.isSecureContext) {
      setStatus('Camera access requires a secure context. Please use HTTPS or http://localhost.');
      els.startBtn.disabled = true;
      els.stopBtn.disabled = true;
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function'){
      setStatus('This browser does not support camera access (getUserMedia).');
      els.startBtn.disabled = true;
      els.stopBtn.disabled = true;
      return;
    }
    if (typeof window.jsQR !== 'function') {
      setStatus('The QR scanning library could not be loaded. Check your connection and reload.');
      return;
    }

    if (!currentDeviceId){ await listCameras(); }
    if (running) { log.info('already running - ignoring start'); return; }

    running = true;
    const operationId = ++cameraOperationId;
    lastFrameProcessedAt = 0;
    els.startBtn.disabled = true;
    els.stopBtn.disabled = false;

    // Start camera
    setStatus('Starting camera...');
    try {
      const acquiredStream = await acquireCameraStream(operationId);
      if (!running || operationId !== cameraOperationId) {
        stopTracks(acquiredStream);
        return;
      }

      stream = acquiredStream;
      els.video.srcObject = acquiredStream;
      await els.video.play();
      if (!running || operationId !== cameraOperationId) {
        stopTracks(acquiredStream);
        if (stream === acquiredStream) stream = null;
        els.video.srcObject = null;
        return;
      }
      try {
        log.info('video started', { videoWidth: els.video.videoWidth, videoHeight: els.video.videoHeight });
      } catch {}

      // After permission, re-enumerate to get labels and active deviceId
      try {
        const tracks = stream.getVideoTracks();
        const activeTrack = tracks && tracks[0];
        const settings = activeTrack?.getSettings?.() || {};
        const all = await navigator.mediaDevices.enumerateDevices();
        devices = all.filter(d => d.kind === 'videoinput').map(d => ({ deviceId: d.deviceId, label: d.label }));
        els.flipBtn.disabled = devices.length < 2;
        const select = els.cameraSelect;
        select.replaceChildren();
        devices.forEach((d, idx) => {
          const label = d.label || `Camera ${idx+1}`;
          select.appendChild(new Option(label, d.deviceId));
        });
        // Prefer the actual device in use
        if (settings.deviceId) {
          currentDeviceId = settings.deviceId;
        } else if (!currentDeviceId && devices[0]) {
          currentDeviceId = devices[0].deviceId;
        }
        if (currentDeviceId) select.value = currentDeviceId;
      } catch (e2) {
        console.warn('Post-permission enumerateDevices failed', e2);
      }

      const activeTrack = acquiredStream.getVideoTracks?.()[0];
      activeTrack?.addEventListener?.('ended', () => {
        if (!running || operationId !== cameraOperationId) return;
        stop();
        setStatus('The active camera was disconnected.');
        listCameras();
      }, { once: true });
      updateTorchAvailability();
    } catch (e) {
      if (operationId !== cameraOperationId) return;
      console.error(e);
      let msg = 'Failed to start camera.';
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
        msg = 'Camera permission denied. Please allow access and try again.';
      } else if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) {
        msg = 'No suitable camera was found on this device.';
      } else if (e && e.message) {
        msg = 'Failed to start camera: ' + e.message;
      }
      setStatus(msg);
      running = false;
      lastFrameProcessedAt = 0;
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
      stopTracks(stream);
      stream = null;
      els.video.srcObject = null;
      return;
    }

    // Using jsQR-only scanning
    setStatus('Scanning... Point your camera at a QR code.');

    // Kick off loop
    loop();
  }

  function stop(){
    log.info('stop called');
    cameraOperationId++;
    try {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      stopTracks(stream);
      stream = null;
      els.video.pause();
      els.video.srcObject = null;
    } catch (e) {
      log.error('stop error', e);
    } finally {
      running = false;
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
      els.torchBtn.disabled = true;
      torchOn = false; setTorchUI();
      setStatus('Stopped.');
      clearOverlay();
    }
  }

  function clearOverlay(){
    const ctx = els.overlay.getContext('2d');
    ctx.clearRect(0,0,els.overlay.width = els.overlay.clientWidth, els.overlay.height = els.overlay.clientHeight);
  }

  function setTorchUI(){
    try {
      els.torchBtn.classList.toggle('active', !!torchOn);
      els.torchBtn.setAttribute('aria-pressed', !!torchOn);
      els.torchBtn.title = els.torchBtn.disabled ? 'Torch not supported on this camera' : (torchOn ? 'Torch on' : 'Torch off');
    } catch {}
  }

  function updateTorchAvailability(){
    const track = stream?.getVideoTracks?.()[0];
    const caps = track?.getCapabilities?.();
    const supportsTorch = caps?.torch === true;
    els.torchBtn.disabled = !supportsTorch;
    if (supportsTorch) {
      const settings = track.getSettings?.() || {};
      torchOn = !!settings.torch;
      setTorchUI();
      log.info('torch supported; initial state:', torchOn);
    } else {
      torchOn = false;
      setTorchUI();
      log.info('torch not supported on this camera');
    }
    return supportsTorch;
  }

  async function toggleTorch(){
    const track = stream?.getVideoTracks?.()[0];
    if (!track) { log.warn('toggleTorch: no active track'); setStatus('No active camera. Start scanning first.'); return; }
    const caps = track.getCapabilities?.() || {};
    if (caps.torch !== true) { log.info('toggleTorch: unsupported'); els.torchBtn.disabled = true; setTorchUI(); setStatus('Torch not supported on this camera.'); return; }
    const desired = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: desired }] });
      torchOn = desired;
      setTorchUI();
      setStatus(torchOn ? 'Torch enabled.' : 'Torch disabled.');
      log.info('torch toggled', { torchOn });
    } catch (e) {
      log.error('Torch toggle failed', e);
      setStatus('Failed to toggle torch: ' + (e && e.message ? e.message : 'unknown error'));
    }
  }

  function drawOverlayFromPoints(points){
    const ctx = els.overlay.getContext('2d');
    const { videoWidth, videoHeight } = els.video;
    const ow = els.overlay.width = els.overlay.clientWidth;
    const oh = els.overlay.height = els.overlay.clientHeight;

    // Video intrinsic dimensions (media pixels)
    const vw = videoWidth || 1;
    const vh = videoHeight || 1;

    // Prepare contain mapping from video space -> element space
    const scale = Math.min(ow / vw, oh / vh);
    const renderedW = vw * scale;
    const renderedH = vh * scale;
    const offsetX = (ow - renderedW) / 2;
    const offsetY = (oh - renderedH) / 2;

    // Auto-detect incoming coordinate space
    // - 'normalized': 0..1 range
    // - 'video': within [0..vw] x [0..vh]
    // - 'element': within [0..ow] x [0..oh]
    let mode = 'video';
    if (points && points.length){
      let maxX = -Infinity, maxY = -Infinity;
      for (const p of points){
        const px = (p.x ?? p[0] ?? p.col) || 0;
        const py = (p.y ?? p[1] ?? p.row) || 0;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      if (maxX <= 1.2 && maxY <= 1.2) {
        mode = 'normalized';
      } else if (maxX <= vw * 1.1 && maxY <= vh * 1.1) {
        mode = 'video';
      } else if (maxX <= ow * 1.1 && maxY <= oh * 1.1) {
        mode = 'element';
      } else {
        // Fallback: if wildly out of bounds, assume element space to avoid double offsets
        mode = 'element';
      }
    }

    const mapPoint = (px, py) => {
      if (mode === 'element') {
        return { x: px, y: py };
      } else if (mode === 'normalized') {
        // convert 0..1 to video pixels, then to element via cover mapping
        const vx = px * vw;
        const vy = py * vh;
        return { x: offsetX + vx * scale, y: offsetY + vy * scale };
      }
      // mode === 'video'
      return { x: offsetX + px * scale, y: offsetY + py * scale };
    };

    ctx.clearRect(0,0,ow,oh);
    ctx.strokeStyle = 'rgba(0, 255, 0, 0.9)';
    ctx.fillStyle = 'rgba(0, 255, 0, 0.25)';
    ctx.lineWidth = 2;

    if (points && points.length) {
      ctx.beginPath();
      points.forEach((p,i)=>{
        const px = (p.x ?? p[0] ?? p.col) || 0;
        const py = (p.y ?? p[1] ?? p.row) || 0;
        const m = mapPoint(px, py);
        const x = m.x, y = m.y;
        if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
        ctx.fillRect(x-2,y-2,4,4);
      });
      ctx.closePath();
      ctx.stroke();
    }
  }

  function captureThumbnail(){
    try {
      const video = els.video;
      const w = video.videoWidth || 640;
      const h = video.videoHeight || 480;
      const scale = Math.min(200 / Math.max(w,h), 1);
      const cw = Math.max(1, Math.round(w*scale)), ch = Math.max(1, Math.round(h*scale));
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const ctx = c.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(video, 0, 0, cw, ch);
      return c.toDataURL('image/jpeg', 0.8);
    } catch (e) {
      log.warn('thumbnail capture failed', e);
      return '';
    }
  }

  function playScanEffect(){
    try {
      const el = els.flash;
      if (!el) return;
      el.classList.remove('d-none');
      // restart animation
      el.classList.remove('play');
      // force reflow to restart animation reliably
      void el.offsetWidth;
      el.classList.add('play');
      const onEnd = () => {
        el.classList.remove('play');
        el.classList.add('d-none');
        el.removeEventListener('animationend', onEnd);
      };
      el.addEventListener('animationend', onEnd);
    } catch { /* ignore */ }
  }

  function handleDetection(text, format, points){
    if (typeof text !== 'string') return;
    drawOverlayFromPoints(points);

    const now = Date.now();
    const badge = formatToBadge(format);
    if (lastSaved.text === text && lastSaved.format === badge && (now - lastSaved.ts) < 2000) {
      return;
    }

    try { log.info('detected', { format: badge, text: truncate(text, 120) }); } catch {}
    const entry = {
      id: cryptoRandomId(),
      ts: now,
      format: badge,
      data: text,
      image: captureThumbnail()
    };
    const persistence = persistEntry(entry);
    lastSaved = { text, format: badge, ts: now };
    renderHistory();
    if (!persistence.saved && !persistence.duplicate) {
      setStatus(`Scanned ${badge}, but the history could not be saved.`);
    } else if (persistence.removedEntries > 0) {
      setStatus(`Scanned ${badge}. Storage was full, so ${persistence.removedEntries} older entr${persistence.removedEntries === 1 ? 'y was' : 'ies were'} removed.`);
    } else {
      setStatus(`Scanned ${badge}: ${truncate(text, 120)}`);
    }

    // Optical and haptic feedback
    playScanEffect();
    try { if (navigator.vibrate) navigator.vibrate(80); } catch {}
  }

  function formatToBadge(fmt){
    return String(fmt || 'unknown').toUpperCase();
  }

  function loop(){
    if (!running) return;
    rafId = requestAnimationFrame(loop);

    const w = els.video.videoWidth|0;
    const h = els.video.videoHeight|0;
    if (!w || !h) return; // wait until ready
    const frameTime = performance.now();
    if (frameTime - lastFrameProcessedAt < SCAN_INTERVAL_MS) return;
    lastFrameProcessedAt = frameTime;

    if (!window.jsQR) return;

    try {
      // jsQR (QR only)
      const canvas = jsqrCanvas;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context is unavailable');
      canvas.width = w; canvas.height = h;
      ctx.drawImage(els.video, 0, 0, w, h);
      const imageData = ctx.getImageData(0,0,w,h);
      const qr = window.jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (qr && typeof qr.data === 'string'){
        const loc = qr.location;
        const pts = loc ? [loc.topLeftCorner, loc.topRightCorner, loc.bottomRightCorner, loc.bottomLeftCorner] : [];
        handleDetection(qr.data, 'qr_code', pts);
      }
    } catch (e) {
      log.error('scan frame failed', e);
      stop();
      setStatus('Scanning stopped because the camera frame could not be processed.');
    }
  }

  // Reusable canvas for jsQR processing
  const jsqrCanvas = document.createElement('canvas');

  function truncate(s, n){ return (s && s.length>n) ? s.slice(0,n-1)+'…' : s; }

  function cryptoRandomId(){
    const a = (self.crypto || window.crypto);
    if (a && a.getRandomValues){
      const arr = new Uint32Array(4); a.getRandomValues(arr);
      return Array.from(arr, x => x.toString(16).padStart(8,'0')).join('');
    }
    return String(Date.now()) + Math.random().toString(16).slice(2);
  }

  function loadHistory(){
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : [];
    } catch { return []; }
  }

  function saveHistory(arr){
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
      return { saved: true, quotaExceeded: false };
    } catch (e) {
      log.warn('failed to save history', e);
      const quotaExceeded = e?.name === 'QuotaExceededError' || e?.code === 22 || e?.code === 1014;
      return { saved: false, quotaExceeded };
    }
  }

  function persistEntry(entry){
    const arr = loadHistory();
    // Prevent exact duplicates while preserving whitespace in raw QR data.
    const dataNorm = String(entry.data ?? '');
    const fmtNorm = String(entry.format || '').toUpperCase();
    const exists = arr.some(x => String(x.data ?? '') === dataNorm && String(x.format || '').toUpperCase() === fmtNorm);
    if (exists) {
      return { saved: false, duplicate: true, removedEntries: 0 };
    }
    arr.unshift(entry);
    if (arr.length > 200) arr.length = 200;
    let saveResult = saveHistory(arr);
    if (saveResult.saved) return { saved: true, duplicate: false, removedEntries: 0 };
    if (!saveResult.quotaExceeded) return { saved: false, duplicate: false, removedEntries: 0 };

    // Thumbnails take most of the storage. Keep the scan even when its image does not fit.
    arr[0] = { ...entry, image: '' };
    saveResult = saveHistory(arr);
    if (saveResult.saved) return { saved: true, duplicate: false, removedEntries: 0 };
    if (!saveResult.quotaExceeded) return { saved: false, duplicate: false, removedEntries: 0 };

    let removedEntries = 0;
    while (arr.length > 1) {
      arr.pop();
      removedEntries++;
      saveResult = saveHistory(arr);
      if (saveResult.saved) return { saved: true, duplicate: false, removedEntries };
      if (!saveResult.quotaExceeded) break;
    }
    return { saved: false, duplicate: false, removedEntries: 0 };
  }

  function deleteEntry(id){
    const arr = loadHistory().filter(x => String(x.id || '') !== id);
    return saveHistory(arr).saved;
  }

  function clearAll(){
    try {
      localStorage.removeItem(STORAGE_KEY);
      return true;
    } catch (e) {
      log.warn('failed to clear history', e);
      return false;
    }
  }

  function createActionButton(action, id, label, classes, title){
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn btn-sm ${classes}`;
    button.dataset.action = action;
    button.dataset.id = id;
    button.textContent = label;
    if (title) button.title = title;
    return button;
  }

  function renderHistory(){
    const arr = loadHistory();
    const list = els.historyList;
    list.replaceChildren();
    if (!arr.length){
      els.noHistory.style.display = '';
      return;
    }
    els.noHistory.style.display = 'none';
    arr.forEach(item => {
      const id = String(item?.id || '');
      const date = new Date(item?.ts);
      const row = document.createElement('div');
      row.className = 'history-entry d-flex align-items-start';

      if (typeof item?.image === 'string' && item.image.length <= 1000000 && /^data:image\/(?:jpeg|png|webp);base64,/i.test(item.image)) {
        const image = document.createElement('img');
        image.className = 'thumb rounded border me-3';
        image.alt = 'Scan thumbnail';
        image.src = item.image;
        row.appendChild(image);
      }

      const content = document.createElement('div');
      content.className = 'flex-grow-1 overflow-hidden';
      const meta = document.createElement('div');
      meta.className = 'd-flex align-items-center gap-2';
      const badge = document.createElement('span');
      badge.className = 'badge text-bg-secondary badge-format';
      badge.textContent = String(item?.format || 'UNKNOWN');
      const timestamp = document.createElement('span');
      timestamp.className = 'text-muted small';
      timestamp.textContent = Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
      meta.append(badge, timestamp);

      const data = document.createElement('pre');
      data.className = 'code mt-1';
      data.textContent = String(item?.data ?? '');
      content.append(meta, data);

      const actions = document.createElement('div');
      actions.className = 'history-actions ms-3 d-flex flex-column gap-2';
      actions.append(
        createActionButton('exportqr', id, 'Generate QR', 'btn-outline-success', 'Open at qr.pulse.one'),
        createActionButton('share', id, 'Share', 'btn-outline-primary'),
        createActionButton('delete', id, 'Delete', 'btn-outline-danger')
      );
      if (!id) actions.querySelectorAll('button').forEach(button => { button.disabled = true; });

      row.append(content, actions);
      list.appendChild(row);
    });
  }

  function exportJson(){
    const arr = loadHistory();
    const blob = new Blob([JSON.stringify(arr, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `rawqr-export-${new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function shareText(text){
    try {
      if (navigator.share) {
        await navigator.share({ title: 'rawqr scan', text });
        setStatus('Shared successfully.');
        return;
      }
      // No clipboard fallback: honor requirement to only use the mobile share mechanism
      setStatus('Sharing is not supported in this browser. Please use a mobile browser with sharing support.');
    } catch (e) {
      log.error('navigator.share failed', e);
      setStatus('Sharing failed or was canceled.');
    }
  }

  function buildPulseUrl(data){
    const base = 'https://qr.pulse.one/';
    const params = new URLSearchParams();
    params.set('data', data || '');
    params.set('imageFormat', 'PNG');
    params.set('errorCorrection', 'MEDIUM');
    params.set('version', '');
    params.set('foregroundColor', '#000000');
    params.set('backgroundColor', '#ffffff');
    params.set('boxSize', '');
    params.set('border', '');
    return base + '?' + params.toString();
  }

  function installGlobalErrorHandlers(){
    try {
      window.addEventListener('error', (e)=>{
        log.error('window error', e?.message || e);
      });
      window.addEventListener('unhandledrejection', (e)=>{
        log.error('unhandled rejection', e?.reason || e);
      });
    } catch {}
  }

  async function onCameraChange(id){
    if (!id || id === currentDeviceId) return;
    const dev = devices.find(d=>d.deviceId===id);
    log.info('camera selection changed', { deviceId: id, label: dev?.label || '' });
    currentDeviceId = id;
    if (running){
      stop();
      await start();
    }
  }

  function flipCamera(){
    if (devices.length < 2) { log.warn('flipCamera: fewer than two devices'); setStatus('No other camera is available.'); return; }
    if (!currentDeviceId) { currentDeviceId = devices[0].deviceId; }
    const currentIndex = Math.max(0, devices.findIndex(d => d.deviceId === currentDeviceId));
    const current = devices[currentIndex];
    const isBack = /back|rear|environment/i.test(current?.label || '');
    const isFront = /front|user|face/i.test(current?.label || '');
    let target = null;
    if (isBack) {
      target = devices.find(d=>/front|user|face/i.test(d.label));
    } else if (isFront) {
      target = devices.find(d=>/back|rear|environment/i.test(d.label));
    }
    target ||= devices[(currentIndex + 1) % devices.length];
    log.info('flipCamera', { from: currentDeviceId, to: target.deviceId, toLabel: target.label });
    els.cameraSelect.value = target.deviceId;
    onCameraChange(target.deviceId);
  }

  function bindUI(){
    log.info('bindUI init');
    listCameras();

    els.startBtn.addEventListener('click', start);
    els.stopBtn.addEventListener('click', stop);
    els.torchBtn.addEventListener('click', toggleTorch);
    els.flipBtn.addEventListener('click', flipCamera);
    els.cameraSelect.addEventListener('change', function(){ onCameraChange(this.value); });
    els.clearAllBtn.addEventListener('click', function(){
      if (confirm('Remove all scanned items?')){
        if (clearAll()) renderHistory();
        else setStatus('The scan history could not be cleared.');
      }
    });
    els.exportBtn.addEventListener('click', exportJson);

    // Orientation controls
    if (els.btnLandscape && els.btnPortrait){
      els.btnLandscape.addEventListener('click', function(){ orientationLocked = true; setOrientation('landscape'); });
      els.btnPortrait.addEventListener('click', function(){ orientationLocked = true; setOrientation('portrait'); });
      // Initialize button states based on current orientation
      setOrientation(orientation);
    }
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    if (els.video){
      els.video.addEventListener('loadedmetadata', ()=>{ clearOverlay(); });
    }
    // Prefer landscape if on a mobile device in portrait mode
    autoPreferOrientation();

    els.historyList.addEventListener('click', async function(event){
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('button[data-action]');
      if (!button || !els.historyList.contains(button)) return;
      const id = button.dataset.id;
      const action = button.dataset.action;
      if (action === 'delete') {
        if (deleteEntry(id)) renderHistory();
        else setStatus('The history entry could not be deleted.');
        return;
      }

      const item = loadHistory().find(x => String(x.id || '') === id);
      if (!item) { setStatus('History entry not found.'); return; }
      if (action === 'share') {
        await shareText(item.data);
        return;
      }
      if (action !== 'exportqr') return;

      try {
        const url = buildPulseUrl(item.data);
        const a = document.createElement('a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        document.body.appendChild(a); a.click(); a.remove();
        setStatus('Opened QR generator in a new tab.');
      } catch (e) {
        log.error('export to qr.pulse.one failed', e);
        setStatus('Failed to open qr generator.');
      }
    });

    renderHistory();

    navigator.mediaDevices?.addEventListener?.('devicechange', listCameras);
  }

  function initialize(){
    try {
      installGlobalErrorHandlers();
      const support = {
        isSecureContext: !!window.isSecureContext,
        mediaDevices: !!navigator.mediaDevices,
        getUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
        enumerateDevices: !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices)
      };
      log.info('features', support);
      bindUI();
      setStatus('Idle. Select camera, then press Start.');
    } catch (e) { log.error('init error', e); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
