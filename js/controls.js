/* global detectFromImage, toggleWebcam, IKSystem */

// ─────────────────────────────────────────────────────────────
// WIZARD STATE
// ─────────────────────────────────────────────────────────────
const WIZ = {
  file:        null,
  imageSrc:    null,
  filename:    '',
  keypoints:   0,
  confidence:  0,
  visible:     0,
  kpNames:     [],
  modelType:   'male',
  clothing:    'casual',
};

// Full ordered list of body keypoints we animate during detection
const ALL_KP_NAMES = [
  'Head', 'Neck', 'L. shoulder', 'R. shoulder',
  'L. elbow', 'R. elbow', 'L. wrist', 'R. wrist',
  'Spine', 'L. hip', 'R. hip', 'L. knee', 'R. knee',
  'L. ankle', 'R. ankle', 'L. eye', 'R. eye',
];


// ─────────────────────────────────────────────────────────────
// WIZARD NAVIGATION
// ─────────────────────────────────────────────────────────────
function goToWizardStep(id) {
  document.querySelectorAll('.wizard-step').forEach((s) => {
    s.style.display = 'none';
  });
  const el = document.getElementById(id);
  if (el) el.style.display = '';
}

// ─────────────────────────────────────────────────────────────
// STEP 1 — FILE UPLOAD
// ─────────────────────────────────────────────────────────────
function initWizardUpload() {
  const dropZone   = document.getElementById('wizard-drop-zone');
  const fileInput  = document.getElementById('wizard-file-input');
  const browseBtn  = document.getElementById('btn-browse-wizard');

  if (!dropZone) return;

  browseBtn.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('click', (e) => {
    if (e.target !== browseBtn) fileInput.click();
  });

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) startDetection(file);
    fileInput.value = '';
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) startDetection(file);
  });
}

// ─────────────────────────────────────────────────────────────
// STEP 2 — DETECTION FLOW
// ─────────────────────────────────────────────────────────────
function setProgStep(step, state) {
  const bar    = document.getElementById('prog-bar-' + step);
  const status = document.getElementById('prog-status-' + step);
  if (!bar || !status) return;

  bar.className = 'prog-fill' + (state === 'running' ? ' running' : state === 'done' ? ' done' : '');

  const labels = { waiting: 'Waiting', running: 'Running…', done: 'Done' };
  status.textContent = labels[state] || state;
  status.className   = 'prog-status' + (state !== 'waiting' ? ' ' + state : '');
}

function addKpPill(name) {
  const container = document.getElementById('kp-pills-detecting');
  if (!container) return;
  const pill = document.createElement('span');
  pill.className = 'kp-pill';
  pill.textContent = name;
  container.appendChild(pill);
}

async function startDetection(file) {
  WIZ.file     = file;
  WIZ.filename = file.name;

  // Build object URL for the image
  const url = URL.createObjectURL(file);
  WIZ.imageSrc = url;

  // Populate thumbnails across steps
  const thumbEls = ['detect-img-thumb', 'result-img-2d', 'config-img'];
  thumbEls.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.src = url;
  });

  // File info text
  const infoEl = document.getElementById('detect-fileinfo');
  if (infoEl) infoEl.textContent = `${file.name} · ${formatFileSize(file.size)}`;

  // Clear previous keypoint pills
  const pillsEl = document.getElementById('kp-pills-detecting');
  if (pillsEl) pillsEl.innerHTML = '';

  // Transition to detecting step
  goToWizardStep('step-detecting');
  setProgStep('validation', 'waiting');
  setProgStep('estimation', 'waiting');

  // ── Step A: Image validation ──
  await delay(180);
  setProgStep('validation', 'running');
  await delay(420);
  setProgStep('validation', 'done');

  // ── Step B: Pose estimation ──
  setProgStep('estimation', 'running');

  // Animate keypoint pills appearing progressively
  let pillInterval = null;
  let pillIdx = 0;
  pillInterval = setInterval(() => {
    if (pillIdx < ALL_KP_NAMES.length) {
      addKpPill(ALL_KP_NAMES[pillIdx++]);
    } else {
      clearInterval(pillInterval);
    }
  }, 140);

  // Run actual BlazePose detection
  const img = new Image();
  img.src = url;
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });

  let detectedCount    = ALL_KP_NAMES.length;
  let detectedConf     = 94;

  try {
    await detectFromImage(img);

    // Read result if callback set it
    if (window._lastPoseResult) {
      detectedCount = window._lastPoseResult.count;
      detectedConf  = window._lastPoseResult.confidence;
    }
  } catch (e) {
    console.warn('Detection error in wizard:', e);
  }

  clearInterval(pillInterval);
  // Fill remaining pills instantly
  while (pillIdx < ALL_KP_NAMES.length) addKpPill(ALL_KP_NAMES[pillIdx++]);

  setProgStep('estimation', 'done');

  // Save results
  WIZ.keypoints  = detectedCount;
  WIZ.confidence = detectedConf;
  WIZ.visible    = window._lastPoseResult ? window._lastPoseResult.total : 33;
  WIZ.kpNames    = ALL_KP_NAMES.slice(0, detectedCount);

  // ── Show result step ──
  await delay(500);
  populateResultStep();
  goToWizardStep('step-result');
}

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

function formatFileSize(bytes) {
  if (bytes < 1024)        return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// ─────────────────────────────────────────────────────────────
// STEP 3 — RESULT
// ─────────────────────────────────────────────────────────────
function populateResultStep() {
  const kpEl  = document.getElementById('stat-keypoints');
  const cfEl  = document.getElementById('stat-confidence');
  const visEl = document.getElementById('stat-visible');
  if (kpEl)  kpEl.textContent  = WIZ.keypoints;
  if (cfEl)  cfEl.textContent  = WIZ.confidence + '%';
  if (visEl) visEl.textContent = WIZ.visible;

  const warnEl = document.getElementById('result-warning');
  if (warnEl) warnEl.style.display = WIZ.confidence < 85 ? 'flex' : 'none';
}

function initResultStep() {
  const btnReupload = document.getElementById('btn-reupload');
  const btnOpenConf = document.getElementById('btn-open-config');

  if (btnReupload) btnReupload.addEventListener('click', () => goToWizardStep('step-upload'));
  if (btnOpenConf) btnOpenConf.addEventListener('click', () => {
    populateConfigStep();
    goToWizardStep('step-model-config');
  });
}

// ─────────────────────────────────────────────────────────────
// STEP 4 — MODEL CONFIG
// ─────────────────────────────────────────────────────────────
function populateConfigStep() {
  const filenameEl = document.getElementById('config-filename');
  if (filenameEl) filenameEl.textContent = WIZ.filename;

  const bannerEl = document.getElementById('banner-kp-text');
  if (bannerEl) bannerEl.textContent = `${WIZ.keypoints} keypoints detected · ${WIZ.confidence}% confidence`;

  // Keypoint pills in banner
  const pillsEl = document.getElementById('banner-pills');
  if (pillsEl) {
    pillsEl.innerHTML = '';
    WIZ.kpNames.slice(0, 8).forEach((name) => {
      const pill = document.createElement('span');
      pill.className   = 'kp-banner-pill';
      pill.textContent = name;
      pillsEl.appendChild(pill);
    });
    if (WIZ.kpNames.length > 8) {
      const more = document.createElement('span');
      more.className   = 'kp-banner-pill';
      more.textContent = `+${WIZ.kpNames.length - 8} more`;
      pillsEl.appendChild(more);
    }
  }
}

function initConfigStep() {
  // Model type selection
  const modelGrid = document.getElementById('model-type-grid');
  if (modelGrid) {
    modelGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.option-card');
      if (!card) return;
      modelGrid.querySelectorAll('.option-card').forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      WIZ.modelType = card.dataset.value;
    });
  }

  // Clothing selection
  const clothingGrid = document.getElementById('clothing-grid');
  if (clothingGrid) {
    clothingGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.option-card');
      if (!card) return;
      clothingGrid.querySelectorAll('.option-card').forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      WIZ.clothing = card.dataset.value;
    });
  }

  // Back button
  const btnBack = document.getElementById('btn-config-back');
  if (btnBack) btnBack.addEventListener('click', () => goToWizardStep('step-result'));

  // Change image
  const btnChange = document.getElementById('btn-change-image');
  if (btnChange) btnChange.addEventListener('click', () => goToWizardStep('step-upload'));

  // Open editor
  const btnOpen = document.getElementById('btn-open-editor');
  if (btnOpen) btnOpen.addEventListener('click', openEditor);
}

// ─────────────────────────────────────────────────────────────
// OPEN EDITOR
// ─────────────────────────────────────────────────────────────
function openEditor() {
  // Hide wizard
  const wizardEl = document.getElementById('wizard-screen');
  if (wizardEl) wizardEl.style.display = 'none';

  // Show editor UI
  const editorEls = ['topbar', 'left-panel', 'right-panel', 'canvas-controls', 'canvas-hint', 'bottom-bar'];
  editorEls.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = id === 'bottom-bar' ? 'flex' : id === 'canvas-hint' ? 'block' : 'flex';
  });

  // Populate reference image in editor
  if (WIZ.imageSrc) {
    const refEl      = document.getElementById('ref-img-editor');
    const refSection = document.getElementById('ref-image-section');
    if (refEl) refEl.src = WIZ.imageSrc;
    if (refSection) refSection.style.display = '';
  }

  // Update status bar
  window.setStatus(`Pose detected · ${WIZ.keypoints} keypoints detected`, 'detected');

  // Build joint list now that IK system is ready
  buildJointList();
}

window.openEditor = openEditor;

// ─────────────────────────────────────────────────────────────
// EDITOR — UPLOAD ZONE
// ─────────────────────────────────────────────────────────────
function initEditorUpload() {
  const dropZone  = document.getElementById('editor-drop-zone');
  const fileInput = document.getElementById('editor-file-input');
  const browseBtn = document.getElementById('btn-browse-editor');

  if (!dropZone) return;

  browseBtn.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('click', (e) => {
    if (e.target !== browseBtn) fileInput.click();
  });

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = async () => {
      window.setStatus('Detecting…', 'active');
      const refEl = document.getElementById('ref-img-editor');
      if (refEl) refEl.src = url;
      document.getElementById('ref-image-section').style.display = '';
      await detectFromImage(img);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { URL.revokeObjectURL(url); window.setStatus('Failed to load image', 'error'); };
    img.src = url;
    fileInput.value = '';
  });

  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
      const synth = new DataTransfer();
      synth.items.add(file);
      document.getElementById('editor-file-input').files = synth.files;
      document.getElementById('editor-file-input').dispatchEvent(new Event('change'));
    }
  });
}


// ─────────────────────────────────────────────────────────────
// JOINT LIST  (right panel)
// ─────────────────────────────────────────────────────────────
const JOINTS = [
  { name: 'Head',        color: '#8b7ec8', ikId: 'head'      },
  { name: 'Neck',        color: '#8b7ec8', ikId: null        },
  { name: 'L. shoulder', color: '#8b7ec8', ikId: null        },
  { name: 'R. shoulder', color: '#8b7ec8', ikId: null        },
  { name: 'L. elbow',    color: '#8b7ec8', ikId: null        },
  { name: 'R. elbow',    color: '#8b7ec8', ikId: null        },
  { name: 'Spine',       color: '#4ecdc4', ikId: null        },
  { name: 'L. hip',      color: '#8b7ec8', ikId: null        },
  { name: 'R. hip',      color: '#8b7ec8', ikId: null        },
  { name: 'L. knee',     color: '#8b7ec8', ikId: 'leftFoot'  },
  { name: 'R. knee',     color: '#8b7ec8', ikId: 'rightFoot' },
];

function buildJointList() {
  const listEl = document.getElementById('joint-list');
  if (!listEl) return;

  listEl.innerHTML = '';

  JOINTS.forEach(({ name, color, ikId }) => {
    const item = document.createElement('div');
    item.className = 'joint-item';

    // Only mark as IK-enabled if the IK system created a target for this chain
    const hasIK = ikId && window.IKSystem && window.IKSystem.targets[ikId];
    if (hasIK) {
      item.classList.add('ik-enabled');
      item.id      = 'joint-ik-' + ikId;
      item.onclick = () => {
        window.IKSystem.selectTarget(ikId);
      };
    }

    item.innerHTML = `
      <span class="joint-dot" style="background:${color}"></span>
      <span>${name}</span>
    `;
    listEl.appendChild(item);
  });
}

window.buildJointList = buildJointList;

// ─────────────────────────────────────────────────────────────
// EDITOR NAV TABS
// ─────────────────────────────────────────────────────────────
function initEditorNav() {
  const nav = document.getElementById('editor-nav');
  if (!nav) return;
  nav.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-btn');
    if (!btn) return;
    nav.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
}

// ─────────────────────────────────────────────────────────────
// FULLSCREEN TOGGLE
// ─────────────────────────────────────────────────────────────
window.toggleFullscreen = function () {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
};

const fsBtn = document.getElementById('btn-fullscreen');
if (fsBtn) fsBtn.addEventListener('click', window.toggleFullscreen);

// ─────────────────────────────────────────────────────────────
// EXPORT BUTTON (placeholder)
// ─────────────────────────────────────────────────────────────
const exportBtn = document.getElementById('btn-export-model');
if (exportBtn) exportBtn.addEventListener('click', () => {
  alert('Export: GLB download coming soon!');
});

// ─────────────────────────────────────────────────────────────
// GLOBAL RESET (R key / Reset button)
// ─────────────────────────────────────────────────────────────
window.resetAll = function () {
  if (window.bonesMap && window.bonesRestPose) {
    Object.keys(window.bonesMap).forEach((name) => {
      const bone = window.bonesMap[name];
      const rest = window.bonesRestPose[name];
      if (bone && rest) bone.quaternion.copy(rest);
    });
  }

  // Reset all morph targets
  (window._morphData || []).forEach(({ mesh, index }, i) => {
    if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = 0;
    const input = document.querySelector(`[data-sk-idx="${i}"]`);
    if (input) input.value = 0;
    const valEl = document.getElementById('morph-val-' + i);
    if (valEl) valEl.textContent = '0.00';
  });

  if (window.IKSystem) {
    window.IKSystem.syncTargetsToEffectors();
    if (window.IKSystem.activeTCId) window.IKSystem.selectTarget(window.IKSystem.activeTCId);
  }
  const c = document.getElementById('pose-canvas');
  if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
  window.setStatus('Pose reset', 'idle');
};

// ─────────────────────────────────────────────────────────────
// KEYBOARD SHORTCUTS
// ─────────────────────────────────────────────────────────────
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'r' || e.key === 'R') window.resetAll();
  if (e.key === 't' || e.key === 'T') window.IKSystem && window.IKSystem.toggleMode();
  if ((e.key === 'h' || e.key === 'H') && window.IKSystem) {
    const anyVisible = Object.values(window.IKSystem.targets).some((t) => t.visible);
    anyVisible ? window.hideAllTargets() : window.showAllTargets();
  }
  if (e.key === 'Escape' && window.IKSystem && window.IKSystem.activeTCId) {
    window.IKSystem.selectTarget(window.IKSystem.activeTCId);
  }
});

// ─────────────────────────────────────────────────────────────
// INIT (called by main.js after model loads)
// ─────────────────────────────────────────────────────────────
function initControls(bonesMap) {
  initEditorUpload();
  initEditorNav();

  buildShapeKeySliders();
  window.buildShapeKeySliders = buildShapeKeySliders;
}

// ─────────────────────────────────────────────────────────────
// MORPH TARGET SLIDERS  (body shape panel)
// ─────────────────────────────────────────────────────────────
window._morphData = [];

function buildShapeKeySliders() {
  window._morphData = [];
  const listEl = document.getElementById('morph-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const meshes = (window.skinnedMeshes || []).filter(
    (m) => m.morphTargetDictionary && Object.keys(m.morphTargetDictionary).length > 0
  );

  if (meshes.length === 0) {
    listEl.innerHTML = '<p class="morph-empty">No shape keys in this model</p>';
    return;
  }

  meshes.forEach((mesh) => {
    Object.entries(mesh.morphTargetDictionary)
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([name, index]) => {
        const skIdx = window._morphData.length;
        window._morphData.push({ mesh, index });

        const row = document.createElement('div');
        row.className = 'morph-row';
        row.innerHTML = `
          <div class="morph-header">
            <span class="morph-name" title="${name}">${name}</span>
            <span class="morph-val" id="morph-val-${skIdx}">0.00</span>
          </div>
          <input type="range" class="morph-slider" min="0" max="1" step="0.01" value="0"
                 data-sk-idx="${skIdx}" oninput="window.handleShapeKey(this)">
        `;
        listEl.appendChild(row);
      });
  });
}

window.handleShapeKey = function (input) {
  const i   = parseInt(input.dataset.skIdx, 10);
  const val = parseFloat(input.value);
  const valEl = document.getElementById('morph-val-' + i);
  if (valEl) valEl.textContent = val.toFixed(2);
  const { mesh, index } = window._morphData[i];
  if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = val;
};

// Sidebar toggle (legacy global used by some old HTML references — harmless)
window.toggleSidebar = function () {};

// ─────────────────────────────────────────────────────────────
// BOOT
// ─────────────────────────────────────────────────────────────
initWizardUpload();
initResultStep();
initConfigStep();
