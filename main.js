/* global THREE, loadModel, initControls, IKSystem */

// ── Scene setup ───────────────────────────────────────────────────────────────
const container = document.getElementById('canvas-container');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080818);
scene.fog = new THREE.FogExp2(0x080818, 0.005);

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 500);
camera.position.set(0, 1.5, 4);
camera.lookAt(0, 1, 0);
window.camera = camera;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.style.touchAction = 'none';
container.insertBefore(renderer.domElement, container.firstChild);

// ── Lights ────────────────────────────────────────────────────────────────────
scene.add(new THREE.AmbientLight(0x334466, 1.2));

const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(3, 5, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);

const fill = new THREE.DirectionalLight(0x4466ff, 0.4);
fill.position.set(-3, 2, -3);
scene.add(fill);

const rim = new THREE.PointLight(0x00ffcc, 0.5, 8);
rim.position.set(-1.5, 2.5, -2);
scene.add(rim);

// Floor
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(20, 20),
  new THREE.MeshStandardMaterial({ color: 0x0d0d22, roughness: 0.9 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const grid = new THREE.GridHelper(14, 28, 0x00ffcc, 0x111133);
grid.material.transparent = true;
grid.material.opacity = 0.18;
scene.add(grid);

// ── OrbitControls ─────────────────────────────────────────────────────────────
const orbitControls = new THREE.OrbitControls(camera, renderer.domElement);
orbitControls.enableDamping = true;
orbitControls.dampingFactor = 0.07;
orbitControls.target.set(0, 1, 0);
orbitControls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
window.orbitControls = orbitControls;

// ── Status helpers ────────────────────────────────────────────────────────────
function setStatus(msg, state) {
  // Update editor bottom-bar status
  const textEl = document.getElementById('status-text-editor');
  const dotEl  = document.getElementById('status-dot-editor');
  if (textEl) textEl.textContent = msg;
  if (dotEl) {
    dotEl.className = 'status-dot-sm';
    if (state && state !== 'idle') dotEl.classList.add(state);
  }
}
window.setStatus = setStatus;

function resetCamera() {
  camera.position.set(0, 1.5, 4);
  camera.fov = 45;
  camera.updateProjectionMatrix();
  orbitControls.target.set(0, 1, 0);
  orbitControls.minDistance = 0.5;
  orbitControls.maxDistance = 20;
  orbitControls.update();
}
window.resetCamera = resetCamera;

// ── Model ready — does NOT show editor (wizard controls that) ─────────────────
function onModelReady(bonesMap) {
  // Signal to wizard that 3D model is loaded
  window._modelReady = true;

  const count = Object.keys(bonesMap).length;
  if (count === 0) {
    console.warn('No skeleton found in model');
    return;
  }

  // Frame the camera nicely
  camera.position.set(0, 1.5, 4);
  camera.fov = 45;
  camera.updateProjectionMatrix();
  orbitControls.target.set(0, 1, 0);
  orbitControls.minDistance = 0.5;
  orbitControls.maxDistance = 20;
  orbitControls.update();

  // One frame delay so the renderer has settled all world matrices
  requestAnimationFrame(() => {
    IKSystem.init(scene, camera, renderer, orbitControls, bonesMap);
    // Compute actual bone segment directions from the model's rest pose.
    // Must run AFTER world matrices are current, BEFORE any applyPose call.
    if (typeof window.computeRestDirections === 'function') {
      window.computeRestDirections(bonesMap);
    }
  });

  // Pre-load pose detector in background
  initPoseDetection().catch((e) => console.warn('MoveNet init:', e));

  // Init editor controls (upload zone, sliders, etc.)
  initControls(bonesMap);
}

// ── Custom GLB drop loader ────────────────────────────────────────────────────
window.loadCustomGLB = function (url) {
  const loader = new THREE.GLTFLoader();
  loader.load(
    url,
    (gltf) => {
      if (window.currentModel) scene.remove(window.currentModel);

      const model = gltf.scene;
      model.traverse((n) => {
        if (n.isMesh || n.isSkinnedMesh) {
          n.frustumCulled = false;
          const mats = Array.isArray(n.material) ? n.material : [n.material];
          mats.forEach((m) => { if (m) m.side = THREE.DoubleSide; });
        }
        if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; }
      });

      const box    = new THREE.Box3().setFromObject(model);
      const height = box.max.y - box.min.y;
      if (height > 0) model.scale.setScalar(1.8 / height);

      const box2   = new THREE.Box3().setFromObject(model);
      const center = box2.getCenter(new THREE.Vector3());
      model.position.set(-center.x, -box2.min.y, -center.z);
      scene.add(model);

      window.currentModel  = model;
      window.bonesMap      = {};
      window.skinnedMeshes = [];

      model.traverse((n) => {
        if (n.isBone)        window.bonesMap[n.name] = n;
        if (n.isSkinnedMesh) { window.skinnedMeshes.push(n); n.frustumCulled = false; }
      });

      window.bonesRestPose = {};
      Object.keys(window.bonesMap).forEach((name) => {
        window.bonesRestPose[name] = window.bonesMap[name].quaternion.clone();
      });

      for (const id in IKSystem.tControls) {
        scene.remove(IKSystem.tControls[id]);
        scene.remove(IKSystem.targets[id]);
      }
      IKSystem.solvers    = {};
      IKSystem.targets    = {};
      IKSystem.tControls  = {};
      IKSystem.activeTCId = null;

      URL.revokeObjectURL(url);
      onModelReady(window.bonesMap);
      window.buildShapeKeySliders && window.buildShapeKeySliders();
      window.buildJointList && window.buildJointList();
      // computeRestDirections is called inside onModelReady via requestAnimationFrame
    },
    null,
    (err) => { console.error(err); setStatus('Load error', 'error'); }
  );
};

// ── Load default model ────────────────────────────────────────────────────────
loadModel(scene, (bonesMap) => {
  onModelReady(bonesMap);
  window.buildShapeKeySliders && window.buildShapeKeySliders();
});

// ── IK click handling ─────────────────────────────────────────────────────────
renderer.domElement.addEventListener('pointerdown', (e) => {
  const hit = IKSystem.handleClick(e);
  if (!hit && IKSystem.activeTCId) IKSystem.selectTarget(IKSystem.activeTCId);
});

// ── Global IK target visibility ───────────────────────────────────────────────
window.hideAllTargets = () => window.IKSystem.hideAll();
window.showAllTargets = () => window.IKSystem.showAll();

// ── Animation loop ────────────────────────────────────────────────────────────
function animate() {
  requestAnimationFrame(animate);
  IKSystem.update();
  if (window.skinnedMeshes) {
    window.skinnedMeshes.forEach((m) => { m.skeleton.update(); m.frustumCulled = false; });
  }
  orbitControls.update();
  renderer.render(scene, camera);
}
animate();

// ── Resize ────────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
