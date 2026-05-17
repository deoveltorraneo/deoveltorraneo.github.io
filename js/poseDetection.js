/* global Pose, THREE */

// ── State ─────────────────────────────────────────────────────────────────────
let holistic     = null;  // instance of @mediapipe/pose Pose
let webcamActive = false;
let webcamStream = null;
let animFrameId  = null;
let isProcessing = false;
let _sourceEl    = null;  // current image or video element being processed

const video         = document.getElementById('webcam-video');
const overlayCanvas = document.getElementById('pose-canvas');
const ctx           = overlayCanvas.getContext('2d');

// ── Initialize MediaPipe Holistic ─────────────────────────────────────────────
async function initPoseDetection() {
  if (holistic) return;
  setStatusSafe('Loading MediaPipe Holistic…', 'idle');

  // @mediapipe/pose: lighter than Holistic, same 33-landmark output, more stable WASM
  holistic = new Pose({
    locateFile: (file) =>
      `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`,
  });

  holistic.setOptions({
    modelComplexity:        1,   // 0=lite 1=full 2=heavy
    smoothLandmarks:        true,
    enableSegmentation:     false,
    minDetectionConfidence: 0.5,
    minTrackingConfidence:  0.5,
  });

  holistic.onResults(onHolisticResults);
  await holistic.initialize();

  console.log('[PoseForge] MediaPipe Pose ready');
  setStatusSafe('Ready — upload an image or start webcam', 'idle');
}

// ── Static image detection ────────────────────────────────────────────────────
async function detectFromImage(imageElement) {
  if (!holistic) await initPoseDetection();
  setStatusSafe('Detecting pose…', 'idle');
  _sourceEl = imageElement;
  // send() resolves after onHolisticResults fires
  await holistic.send({ image: imageElement });
}

// ── Holistic results handler ──────────────────────────────────────────────────
function onHolisticResults(results) {
  syncCanvasSize();
  const cw = overlayCanvas.width;
  const ch = overlayCanvas.height;
  ctx.clearRect(0, 0, cw, ch);

  // @mediapipe/pose always uses these documented property names
  const lm2D = results.poseLandmarks;
  const lm3D = results.poseWorldLandmarks;

  if (!lm2D || !lm3D) {
    setStatusSafe('No person detected', 'error');
    window._lastPoseResult = { count: 0, confidence: 0 };
    return;
  }

  // Detection stats
  const valid   = lm2D.filter((lm) => (lm.visibility ?? 1) > 0.3).length;
  const avgConf = Math.round(
    lm2D.reduce((s, lm) => s + (lm.visibility ?? 1), 0) / lm2D.length * 100
  );
  window._lastPoseResult = { count: valid, confidence: avgConf, total: lm2D.length };

  drawSkeleton2D(lm2D, cw, ch);

  setStatusSafe('Pose detected', 'detected');
}

// ── Webcam ────────────────────────────────────────────────────────────────────
async function toggleWebcam() {
  if (!holistic) await initPoseDetection();
  if (webcamActive) { stopWebcam(); return; }

  try {
    webcamStream = await navigator.mediaDevices.getUserMedia({ video: true });
    if (!video) { console.warn('[PoseForge] No video element'); return; }
    video.srcObject = webcamStream;
    await new Promise((r) => { video.onloadedmetadata = r; });
    video.play();
    webcamActive = true;
    _sourceEl    = video;
    setStatusSafe('Webcam active', 'active');
    runWebcamLoop();
  } catch (err) {
    console.error('[PoseForge] Webcam error:', err);
    setStatusSafe('Webcam access denied', 'error');
  }
}

async function runWebcamLoop() {
  if (!webcamActive) return;

  if (!isProcessing && video?.videoWidth > 0) {
    isProcessing = true;
    try {
      await holistic.send({ image: video });
    } catch (e) { /* skip frame on error */ }
    isProcessing = false;
  }

  if (webcamActive) animFrameId = requestAnimationFrame(runWebcamLoop);
}

function stopWebcam() {
  webcamActive = false;
  if (animFrameId)  { cancelAnimationFrame(animFrameId); animFrameId = null; }
  if (webcamStream) { webcamStream.getTracks().forEach((t) => t.stop()); webcamStream = null; }
  if (video) video.srcObject = null;

  syncCanvasSize();
  ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  setStatusSafe('Webcam stopped', 'idle');
}

// ── 2D skeleton overlay (fallback before model loads) ────────────────────────
const POSE_CONNECTIONS = [
  [11, 13], [13, 15],
  [12, 14], [14, 16],
  [11, 12],
  [11, 23], [12, 24],
  [23, 24],
  [23, 25], [25, 27],
  [24, 26], [26, 28],
];
const KEY_INDICES = new Set([11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]);

function drawSkeleton2D(landmarks, cw, ch) {
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth   = 2.5;
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur  = 8;

  POSE_CONNECTIONS.forEach(([a, b]) => {
    const la = landmarks[a], lb = landmarks[b];
    if (!la || !lb) return;
    if ((la.visibility ?? 1) < 0.3 || (lb.visibility ?? 1) < 0.3) return;
    ctx.beginPath();
    ctx.moveTo(la.x * cw, la.y * ch);
    ctx.lineTo(lb.x * cw, lb.y * ch);
    ctx.stroke();
  });

  ctx.shadowBlur = 0;
  landmarks.forEach((lm, i) => {
    if ((lm.visibility ?? 1) < 0.3) return;
    ctx.fillStyle = KEY_INDICES.has(i) ? '#ff4081' : 'rgba(255,255,255,0.4)';
    ctx.beginPath();
    ctx.arc(lm.x * cw, lm.y * ch, KEY_INDICES.has(i) ? 5 : 3, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ── 3D skeleton overlay (projected from Three.js bone world positions) ────────
const BONE_SEGMENTS = [
  ['mixamorigNeck',        'mixamorigLeftArm'],
  ['mixamorigNeck',        'mixamorigRightArm'],
  ['mixamorigLeftArm',     'mixamorigLeftForeArm'],
  ['mixamorigLeftForeArm', 'mixamorigLeftHand'],
  ['mixamorigRightArm',    'mixamorigRightForeArm'],
  ['mixamorigRightForeArm','mixamorigRightHand'],
  ['mixamorigHips',        'mixamorigLeftUpLeg'],
  ['mixamorigHips',        'mixamorigRightUpLeg'],
  ['mixamorigLeftUpLeg',   'mixamorigLeftLeg'],
  ['mixamorigLeftLeg',     'mixamorigLeftFoot'],
  ['mixamorigRightUpLeg',  'mixamorigRightLeg'],
  ['mixamorigRightLeg',    'mixamorigRightFoot'],
];
const BONE_JOINTS = [
  'mixamorigNeck', 'mixamorigHead',
  'mixamorigLeftArm',     'mixamorigRightArm',
  'mixamorigLeftForeArm', 'mixamorigRightForeArm',
  'mixamorigLeftHand',    'mixamorigRightHand',
  'mixamorigHips',
  'mixamorigLeftUpLeg',   'mixamorigRightUpLeg',
  'mixamorigLeftLeg',     'mixamorigRightLeg',
  'mixamorigLeftFoot',    'mixamorigRightFoot',
];

function drawSkeleton3D(cw, ch) {
  const cam = window.camera;
  const bm  = window.bonesMap;
  if (!cam || !bm) return;

  const project = (name) => {
    const bone = bm[name];
    if (!bone) return null;
    bone.updateWorldMatrix(true, false);
    const v = new THREE.Vector3();
    bone.getWorldPosition(v);
    v.project(cam);
    if (v.z > 1) return null;
    return { x: (v.x + 1) * 0.5 * cw, y: (-v.y + 1) * 0.5 * ch };
  };

  const pts = {};
  BONE_JOINTS.forEach((n) => { pts[n] = project(n); });

  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth   = 2.5;
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur  = 8;

  BONE_SEGMENTS.forEach(([a, b]) => {
    const pa = pts[a], pb = pts[b];
    if (!pa || !pb) return;
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  });

  ctx.shadowBlur = 0;
  BONE_JOINTS.forEach((n) => {
    const p = pts[n];
    if (!p) return;
    ctx.fillStyle = '#ff4081';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function syncCanvasSize() {
  const c = document.getElementById('canvas-container');
  if (!c) return;
  overlayCanvas.width  = c.clientWidth;
  overlayCanvas.height = c.clientHeight;
}

function setStatusSafe(msg, state) {
  if (typeof window.setStatus === 'function') window.setStatus(msg, state);
}
