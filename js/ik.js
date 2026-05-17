/* global THREE */

// ── CCD IK Solver ─────────────────────────────────────────────────────────────
class CCDIK {
  constructor(bones, maxAngle, iterations) {
    this.bones      = bones;
    this.maxAngle   = maxAngle;
    this.iterations = iterations;
    this.enabled    = true;
    this.origRots   = bones.map(b => b.quaternion.clone());
    this.targetPos  = new THREE.Vector3();
  }

  update() {
    if (!this.enabled) return;
    const effector = this.bones[this.bones.length - 1];
    for (let iter = 0; iter < this.iterations; iter++) {
      for (let i = this.bones.length - 2; i >= 0; i--) {
        const bone = this.bones[i];
        bone.updateWorldMatrix(true, true);
        const bPos = new THREE.Vector3(); bone.getWorldPosition(bPos);
        const ePos = new THREE.Vector3(); effector.getWorldPosition(ePos);
        const toE  = ePos.clone().sub(bPos).normalize();
        const toT  = this.targetPos.clone().sub(bPos).normalize();
        if (toE.dot(toT) > 0.9999) continue;

        const worldDelta = new THREE.Quaternion().setFromUnitVectors(toE, toT);
        const bwq        = new THREE.Quaternion(); bone.getWorldQuaternion(bwq);
        const parentWQ   = bwq.clone().multiply(bone.quaternion.clone().invert());
        const localDelta = parentWQ.clone().invert().multiply(worldDelta).multiply(parentWQ);
        const angle      = 2 * Math.acos(Math.min(1, Math.abs(localDelta.w)));

        if (angle > this.maxAngle) {
          const s = this.maxAngle / angle;
          localDelta.x *= s; localDelta.y *= s; localDelta.z *= s;
          localDelta.w = Math.sqrt(Math.max(0,
            1 - localDelta.x ** 2 - localDelta.y ** 2 - localDelta.z ** 2));
        }
        bone.quaternion.premultiply(localDelta).normalize();
        bone.updateWorldMatrix(true, true);
      }
    }
  }

  reset() {
    this.bones.forEach((b, i) => {
      b.quaternion.copy(this.origRots[i]);
      b.updateWorldMatrix(true, true);
    });
  }
}

// ── Global shortcuts for topbar buttons ──────────────────────────────────────
window.hideAllTargets = () => window.IKSystem.hideAll();
window.showAllTargets = () => window.IKSystem.showAll();

// ── Chain definitions (suffix only — prefix resolved at runtime) ──────────────
const CHAIN_DEFS = [
  { id: 'leftHand',  label: 'Left Hand',  color: 0x00ffcc, keys: ['LeftArm', 'LeftForeArm', 'LeftHand'],       maxAngle: 0.10, iters: 4 },
  { id: 'rightHand', label: 'Right Hand', color: 0x00ccff, keys: ['RightArm', 'RightForeArm', 'RightHand'],    maxAngle: 0.10, iters: 4 },
  { id: 'leftFoot',  label: 'Left Foot',  color: 0xff9900, keys: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],         maxAngle: 0.12, iters: 4 },
  { id: 'rightFoot', label: 'Right Foot', color: 0xff6600, keys: ['RightUpLeg', 'RightLeg', 'RightFoot'],      maxAngle: 0.12, iters: 4 },
  { id: 'head',      label: 'Head',       color: 0xff44aa, keys: ['Neck', 'Head'],                              maxAngle: 0.08, iters: 3 },
];

// Try both Mixamo naming conventions: "mixamorigLeftArm" and "mixamorig:LeftArm"
function resolveBone(boneMap, suffix) {
  return boneMap['mixamorig' + suffix] || boneMap['mixamorig:' + suffix] || null;
}

// ── IKSystem ──────────────────────────────────────────────────────────────────
window.IKSystem = {
  solvers:    {},
  targets:    {},
  tControls:  {},
  activeTCId: null,
  tcMode:     'translate',
  _camera:    null,

  init(scene, camera, renderer, orbitControls, bonesMap) {
    this._scene   = scene;
    this._camera  = camera;
    this._renderer = renderer;
    this._orbit   = orbitControls;

    const listEl = document.getElementById('ik-target-list');
    if (listEl) listEl.innerHTML = '';

    for (const def of CHAIN_DEFS) {
      const boneObjs = def.keys.map(k => resolveBone(bonesMap, k)).filter(Boolean);
      if (boneObjs.length < 2) {
        console.warn('IK: skipping', def.id, '— found only', boneObjs.length, 'bones');
        continue;
      }

      // Place sphere at effector world position
      const effector = boneObjs[boneObjs.length - 1];
      effector.updateWorldMatrix(true, false);
      const wp = new THREE.Vector3(); effector.getWorldPosition(wp);

      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.025, 20, 20),
        new THREE.MeshStandardMaterial({
          color:    def.color,
          emissive: new THREE.Color(def.color).multiplyScalar(0.3),
        })
      );
      sphere.position.copy(wp);
      sphere.userData.ikId = def.id;
      scene.add(sphere);
      this.targets[def.id] = sphere;

      // CCD solver — target position is the sphere's live position
      const solver = new CCDIK(boneObjs, def.maxAngle, def.iters);
      solver.targetPos = sphere.position;
      this.solvers[def.id] = solver;

      // TransformControls attached to sphere
      const tc = new THREE.TransformControls(camera, renderer.domElement);
      tc.attach(sphere);
      tc.setMode('translate');
      tc.size    = window.innerWidth < 640 ? 0.8 : 0.55;
      tc.visible = false;
      scene.add(tc);
      this.tControls[def.id] = tc;

      tc.addEventListener('dragging-changed', (e) => {
        orbitControls.enabled = !e.value;
      });
      sphere.userData.onClick = () => this.selectTarget(def.id);

      // Side-panel button
      if (listEl) {
        const colorHex = '#' + def.color.toString(16).padStart(6, '0');
        const btn = document.createElement('button');
        btn.className  = 'btn-secondary ik-target-btn';
        btn.id         = 'ik-btn-' + def.id;
        btn.innerHTML  = `<span class="ik-dot" style="background:${colorHex}"></span>${def.label}`;
        btn.onclick    = () => this.selectTarget(def.id);
        listEl.appendChild(btn);
      }
    }
  },

  selectTarget(id) {
    if (this.activeTCId) {
      if (this.tControls[this.activeTCId]) this.tControls[this.activeTCId].visible = false;
      document.getElementById('ik-btn-' + this.activeTCId)?.classList.remove('active');
      document.getElementById('joint-ik-' + this.activeTCId)?.classList.remove('active');
    }
    if (this.activeTCId === id) { this.activeTCId = null; return; }
    this.activeTCId = id;
    if (this.tControls[id]) {
      this.tControls[id].visible = true;
      this.tControls[id].setMode(this.tcMode);
    }
    document.getElementById('ik-btn-' + id)?.classList.add('active');
    document.getElementById('joint-ik-' + id)?.classList.add('active');
  },

  toggleMode() {
    this.tcMode = this.tcMode === 'translate' ? 'rotate' : 'translate';
    for (const id in this.tControls) this.tControls[id].setMode(this.tcMode);
    const btn = document.getElementById('btn-ik-mode');
    if (btn) btn.textContent = this.tcMode === 'translate' ? 'Move / Rotate' : 'Rotate / Move';
  },

  resetAll() {
    for (const id in this.solvers) {
      this.solvers[id].reset();
      const bones = this.solvers[id].bones;
      const eff   = bones[bones.length - 1];
      eff.updateWorldMatrix(true, false);
      const wp = new THREE.Vector3(); eff.getWorldPosition(wp);
      this.targets[id].position.copy(wp);
    }
    if (this.activeTCId) this.selectTarget(this.activeTCId); // deselect
  },

  update() {
    for (const id in this.solvers) this.solvers[id].update();
  },

  hideAll() {
    for (const id in this.targets)   this.targets[id].visible   = false;
    for (const id in this.tControls) this.tControls[id].visible = false;
  },

  showAll() {
    for (const id in this.targets) this.targets[id].visible = true;
    if (this.activeTCId && this.tControls[this.activeTCId])
      this.tControls[this.activeTCId].visible = true;
  },

  // After applyPose sets bone rotations, move IK targets to match effector world
  // positions so the CCD solver has nothing to fight against next frame.
  syncTargetsToEffectors() {
    for (const id in this.solvers) {
      const bones = this.solvers[id].bones;
      const eff   = bones[bones.length - 1];
      eff.updateWorldMatrix(true, false);
      const wp = new THREE.Vector3();
      eff.getWorldPosition(wp);
      if (this.targets[id]) this.targets[id].position.copy(wp);
    }
  },

  // Returns true if an IK target was hit (caller should skip orbit deselect)
  handleClick(event) {
    for (const id in this.tControls) {
      if (this.tControls[id].dragging) return false;
    }
    if (!this._camera || !this._renderer) return false;

    const rect   = this._renderer.domElement.getBoundingClientRect();
    const mouse  = new THREE.Vector2(
      ((event.clientX - rect.left)  / rect.width)  * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(mouse, this._camera);

    const hits = raycaster.intersectObjects(Object.values(this.targets), true);
    if (hits.length > 0) {
      let obj = hits[0].object;
      while (obj && !obj.userData.ikId) obj = obj.parent;
      if (obj && obj.userData.ikId) {
        obj.userData.onClick();
        return true;
      }
    }
    return false;
  },
};
