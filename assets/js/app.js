/* rawqr - Offline multi-format code scanner
 * Uses Bootstrap, jQuery, native BarcodeDetector API with jsQR fallback (no ZXing)
 * All processing is local; persists history in localStorage
 */
(function(){
  const STORAGE_KEY = 'rawqr.history.v2';

  // BarcodeDetector format values (lowercase), as per spec/implementations
  const BD_FORMATS = [
    'qr_code','aztec','data_matrix','pdf417',
    'code_128','code_39','code_93','codabar','itf',
    'ean_13','ean_8','upc_a','upc_e'
  ];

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
    importFile: document.getElementById('importFile'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    flash: document.getElementById('flash'),
    videoWrapper: document.getElementById('videoWrapper'),
    btnLandscape: document.getElementById('btnLandscape'),
    btnPortrait: document.getElementById('btnPortrait')
  };

  let currentDeviceId = null;
  let devices = [];
  let lastSaved = { text: null, format: null, ts: 0 };
  let running = false;
  let stream = null; // current MediaStream
  let rafId = null;
  let detector = null; // BarcodeDetector instance or null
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

  function populateFormats(){
    // QR-only mode: no formats selector
  }

  function niceFormat(name){
    return String(name).replace(/_/g,' ').toLowerCase().replace(/\b\w/g, c=>c.toUpperCase());
  }

  async function listCameras(){
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error('Camera enumeration not supported');
      const all = await navigator.mediaDevices.enumerateDevices();
      devices = all.filter(d => d.kind === 'videoinput').map(d => ({ deviceId: d.deviceId, label: d.label }));
      log.info('cameras found:', devices.length, devices);
      const select = $(els.cameraSelect);
      select.empty();
      devices.forEach((d, idx) => {
        const label = d.label || `Camera ${idx+1}`;
        select.append(new Option(label, d.deviceId));
      });
      if (!devices.length) {
        setStatus('No video input devices found.');
      }
      // Try to choose back camera by default
      const back = devices.find(d => /back|rear/i.test(d.label));
      currentDeviceId = (back || devices[0])?.deviceId || null;
      if (currentDeviceId) select.val(currentDeviceId);
      // enable/disable controls based on availability
      els.startBtn.disabled = false; // keep Start enabled to allow permission prompt even if none listed yet
      els.flipBtn.disabled = devices.length < 2;
      torchOn = false; setTorchUI(); els.torchBtn.disabled = true;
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

  function getSelectedFormats(){
    return ['qr_code'];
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

    if (!currentDeviceId){ await listCameras(); }
    if (running) { log.info('already running - ignoring start'); return; }

    running = true;
    els.startBtn.disabled = true;
    els.stopBtn.disabled = false;

    // Start camera
    setStatus('Starting camera...');
    try {
      // Prefer selected device; otherwise ask for any camera (ideally back)
      const videoConstraints = currentDeviceId
        ? { deviceId: { exact: currentDeviceId }, focusMode: 'continuous' }
        : { facingMode: { ideal: 'environment' }, focusMode: 'continuous', width: { ideal: 1280 } };
      log.info('starting getUserMedia with constraints', videoConstraints);
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      els.video.srcObject = stream;
      await els.video.play();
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
        const select = $(els.cameraSelect);
        select.empty();
        devices.forEach((d, idx) => {
          const label = d.label || `Camera ${idx+1}`;
          select.append(new Option(label, d.deviceId));
        });
        // Prefer the actual device in use
        if (settings.deviceId) {
          currentDeviceId = settings.deviceId;
        } else if (!currentDeviceId && devices[0]) {
          currentDeviceId = devices[0].deviceId;
        }
        if (currentDeviceId) select.val(currentDeviceId);
      } catch (e2) {
        console.warn('Post-permission enumerateDevices failed', e2);
      }

      updateTorchAvailability();
    } catch (e) {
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
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
      try { if (stream) { stream.getTracks().forEach(t=>t.stop()); stream = null; } } catch {}
      return;
    }

    // Prepare detector if available
    const wantFormats = getSelectedFormats();
    let supported = [];
    if (window.BarcodeDetector && typeof window.BarcodeDetector.getSupportedFormats === 'function'){
      try { supported = await window.BarcodeDetector.getSupportedFormats(); } catch {}
    }
    detector = (window.BarcodeDetector) ? new window.BarcodeDetector({ formats: wantFormats }) : null;
    log.info('detector setup', { hasBarcodeDetector: !!window.BarcodeDetector, selectedFormats: wantFormats, supportedFormats: supported });

    if (!detector) {
      setStatus('BarcodeDetector not supported. Falling back to QR-only (jsQR).');
    } else {
      setStatus('Scanning... Point your camera at a QR code.');
    }

    // Kick off loop
    loop();
  }

  function stop(){
    log.info('stop called');
    try {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      detector = null;
      if (stream) {
        stream.getTracks().forEach(t=>t.stop());
        stream = null;
      }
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
    const supportsTorch = !!(caps && 'torch' in caps);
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
    if (!('torch' in caps)) { log.info('toggleTorch: unsupported'); els.torchBtn.disabled = true; setTorchUI(); setStatus('Torch not supported on this camera.'); return; }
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

    // Prepare cover mapping from video space -> element space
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
    const video = els.video;
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 480;
    const scale = Math.min(200 / Math.max(w,h), 1);
    const cw = Math.round(w*scale), ch = Math.round(h*scale);
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    ctx.drawImage(video, 0, 0, cw, ch);
    return c.toDataURL('image/jpeg', 0.8);
  }

  function playScanEffect(){
    try {
      const el = els.flash;
      if (!el) return;
      el.classList.remove('d-none');
      // restart animation
      el.classList.remove('play');
      // force reflow to restart animation reliably
      // eslint-disable-next-line no-unused-expressions
      void el.offsetWidth;
      el.classList.add('play');
      const onEnd = () => {
        el.classList.remove('play');
        el.classList.add('d-none');
        el.removeEventListener('animationend', onEnd);
      };
      el.addEventListener('animationend', onEnd);
    } catch (e) { /* ignore */ }
  }

  function handleDetection(text, format, points){
    if (!text) return;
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
    persistEntry(entry);
    lastSaved = { text, format: badge, ts: now };
    renderHistory();
    setStatus(`Scanned ${badge}: ${truncate(text, 120)}`);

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

    if (detector){
      // Use native detector directly on the <video>
      detector.detect(els.video).then(results => {
        if (results && results.length){
          // Choose the first result
          const r = results[0];
          const text = r.rawValue || r.raw_text || '';
          const points = r.cornerPoints || r.corners || [];
          handleDetection(text, r.format || 'unknown', points);
        }
      }).catch(()=>{/* ignore frame without code */});
    } else if (window.jsQR){
      // jsQR fallback (QR only)
      const canvas = jsqrCanvas;
      const ctx = canvas.getContext('2d');
      canvas.width = w; canvas.height = h;
      ctx.drawImage(els.video, 0, 0, w, h);
      const imageData = ctx.getImageData(0,0,w,h);
      const qr = window.jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (qr && qr.data){
        const loc = qr.location;
        const pts = loc ? [loc.topLeftCorner, loc.topRightCorner, loc.bottomRightCorner, loc.bottomLeftCorner] : [];
        handleDetection(qr.data, 'qr_code', pts);
      }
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
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }

  function saveHistory(arr){
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(arr)); } catch {}
  }

  function persistEntry(entry){
    const arr = loadHistory();
    // Prevent duplicates: same data and same format (case-insensitive on format, exact data match after trim)
    const dataNorm = String(entry.data || '').trim();
    const fmtNorm = String(entry.format || '').toUpperCase();
    const exists = arr.some(x => String(x.data || '').trim() === dataNorm && String(x.format || '').toUpperCase() === fmtNorm);
    if (exists) {
      return;
    }
    arr.unshift(entry);
    if (arr.length > 200) arr.length = 200;
    saveHistory(arr);
  }

  function deleteEntry(id){
    const arr = loadHistory().filter(x => x.id !== id);
    saveHistory(arr);
  }

  function clearAll(){
    localStorage.removeItem(STORAGE_KEY);
  }

  function renderHistory(){
    const arr = loadHistory();
    const list = $(els.historyList);
    list.empty();
    if (!arr.length){
      els.noHistory.style.display = '';
      return;
    }
    els.noHistory.style.display = 'none';
    arr.forEach(item => {
      const date = new Date(item.ts);
      const row = $(
        `<div class="d-flex align-items-start">
           <img class="thumb rounded border me-3" alt="thumb" src="${item.image}">
           <div class="flex-grow-1">
             <div class="d-flex align-items-center gap-2">
               <span class="badge text-bg-secondary badge-format">${item.format}</span>
               <span class="text-muted small">${date.toLocaleString()}</span>
             </div>
             <pre class="code mt-1">${escapeHtml(item.data)}</pre>
           </div>
           <div class="ms-3 d-flex flex-column gap-2">
             <button class="btn btn-sm btn-outline-success" data-action="exportqr" data-id="${item.id}" title="Open at qr.pulse.one">Generate QR</button>
             <button class="btn btn-sm btn-outline-primary" data-action="share" data-id="${item.id}">Share</button>
             <button class="btn btn-sm btn-outline-danger" data-action="delete" data-id="${item.id}">Delete</button>
           </div>
         </div>`
      );
      list.append(row);
    });
  }

  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[ch]));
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

  async function shareText(text, item){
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
    const dev = devices.find(d=>d.deviceId===id);
    log.info('camera selection changed', { deviceId: id, label: dev?.label || '' });
    currentDeviceId = id;
    if (running){
      stop();
      await start();
    }
  }

  function flipCamera(){
    if (!devices.length) { log.warn('flipCamera: no devices'); setStatus('No cameras available to flip.'); return; }
    if (!currentDeviceId) { currentDeviceId = devices[0].deviceId; }
    const isBack = devices.find(d=>d.deviceId===currentDeviceId && /back|rear/i.test(d.label));
    let target = null;
    if (isBack) {
      target = devices.find(d=>/front|user/i.test(d.label)) || devices[0];
    } else {
      target = devices.find(d=>/back|rear/i.test(d.label)) || devices[0];
    }
    if (!target) { log.warn('flipCamera: no target'); return; }
    log.info('flipCamera', { from: currentDeviceId, to: target.deviceId, toLabel: target.label });
    $(els.cameraSelect).val(target.deviceId);
    onCameraChange(target.deviceId);
  }

  function bindUI(){
    log.info('bindUI init');
    populateFormats();
    listCameras();

    $(els.startBtn).on('click', start);
    $(els.stopBtn).on('click', stop);
    $(els.torchBtn).on('click', toggleTorch);
    $(els.flipBtn).on('click', flipCamera);
    $(els.cameraSelect).on('change', function(){ onCameraChange(this.value); });
    $(els.clearAllBtn).on('click', function(){
      if (confirm('Remove all scanned items?')){ clearAll(); renderHistory(); }
    });
    $(els.exportBtn).on('click', exportJson);

    // Orientation controls
    if (els.btnLandscape && els.btnPortrait){
      $(els.btnLandscape).on('click', function(){ orientationLocked = true; setOrientation('landscape'); });
      $(els.btnPortrait).on('click', function(){ orientationLocked = true; setOrientation('portrait'); });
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

    $(els.historyList).on('click', 'button[data-action=delete]', function(){
      const id = this.getAttribute('data-id');
      deleteEntry(id); renderHistory();
    });
    $(els.historyList).on('click', 'button[data-action=share]', async function(){
      const id = this.getAttribute('data-id');
      const item = loadHistory().find(x => x.id === id);
      if (item) { await shareText(item.data, item); }
      else { setStatus('Item not found for sharing.'); }
    });
    $(els.historyList).on('click', 'button[data-action=exportqr]', function(){
      const id = this.getAttribute('data-id');
      const item = loadHistory().find(x => x.id === id);
      if (!item) { setStatus('Item not found for QR export.'); return; }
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
  }

  $(document).ready(function(){
    try {
      installGlobalErrorHandlers();
      const support = {
        isSecureContext: !!window.isSecureContext,
        mediaDevices: !!navigator.mediaDevices,
        getUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
        enumerateDevices: !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices),
        BarcodeDetector: !!window.BarcodeDetector
      };
      if (window.BarcodeDetector && typeof window.BarcodeDetector.getSupportedFormats === 'function'){
        window.BarcodeDetector.getSupportedFormats().then(list=>{
          log.info('features', { ...support, barcodeFormats: list });
        }).catch(()=>{
          log.info('features', support);
        });
      } else {
        log.info('features', support);
      }
      bindUI();
      setStatus('Idle. Select camera, then press Start.');
    } catch (e) { log.error('init error', e); }
  });
})();
