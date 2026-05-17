/* global THREE */

// ─────────────────────────────────────────────────────────────────────────────
// computeRestDirections
// Reads actual world-space segment directions from the model's native rest pose
// (A-pose or T-pose). Must be called once after model loads, before applyPose.
// ─────────────────────────────────────────────────────────────────────────────
window.computeRestDirections = function computeRestDirections(bonesMap) {
  const worldDir = (pName, cName) => {
    const pa = bonesMap[pName], ch = bonesMap[cName];
    if (!pa || !ch) return null;
    pa.updateWorldMatrix(true, false);
    ch.updateWorldMatrix(true, false);
    const vp = new THREE.Vector3(), vc = new THREE.Vector3();
    pa.getWorldPosition(vp);
    ch.getWorldPosition(vc);
    const d = vc.sub(vp);
    return d.length() > 1e-6 ? d.normalize() : null;
  };

  window.restDirs = {
    // Limbs
    leftArm:      worldDir('mixamorigLeftArm',     'mixamorigLeftForeArm'),
    leftForeArm:  worldDir('mixamorigLeftForeArm', 'mixamorigLeftHand'),
    rightArm:     worldDir('mixamorigRightArm',    'mixamorigRightForeArm'),
    rightForeArm: worldDir('mixamorigRightForeArm','mixamorigRightHand'),
    leftUpLeg:    worldDir('mixamorigLeftUpLeg',   'mixamorigLeftLeg'),
    leftLeg:      worldDir('mixamorigLeftLeg',     'mixamorigLeftFoot'),
    rightUpLeg:   worldDir('mixamorigRightUpLeg',  'mixamorigRightLeg'),
    rightLeg:     worldDir('mixamorigRightLeg',    'mixamorigRightFoot'),
    // Full spine chain — including Spine2 (upper chest)
    spine:        worldDir('mixamorigHips',   'mixamorigSpine'),
    spine1:       worldDir('mixamorigSpine',  'mixamorigSpine1'),
    spine2:       worldDir('mixamorigSpine1', 'mixamorigSpine2'),
    neck:         worldDir('mixamorigSpine2', 'mixamorigNeck'),
  };

  console.log('[PoseForge] Rest dirs computed:', window.restDirs);
};

// ─────────────────────────────────────────────────────────────────────────────
// applyPose — geometry-first retargeting pipeline
//
// Coordinate convention (MediaPipe poseWorldLandmarks):
//   +X = camera right = person's LEFT when facing camera  → negate X
//   +Y = up (same as Three.js)                            → keep as-is
//   +Z = away from camera (positive depth = further away) → negate, scale 0.35
//
// Three.js scene: X+=model's right, Y+=up, Z+=toward camera
//
// Pipeline:
//   1. updateWorldMatrix once before solving
//   2. Hips: lateral tilt (Z-axis) + body yaw (Y-axis from hip vector)
//   3. Spine/Spine1/Spine2: pointBone toward shoulder midpoint direction
//   4. Neck: light lean from shoulder direction
//   5. Head: nose + ear landmarks for tilt, nod, turn
//   6. Arms: pointBone with 0.85/0.75 dampening
//   7. Legs: pointBone with 0.90/0.85 dampening
// ─────────────────────────────────────────────────────────────────────────────
window.applyPose = function applyPose(lm2D, lm3D, bonesMap, _srcW, _srcH, alpha) {
  if (!lm2D || !lm3D || !bonesMap) return;
  alpha = (alpha != null) ? alpha : 0.3;

  const rest  = window.bonesRestPose || {};
  const rd    = window.restDirs      || {};
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ── 1. Update all world matrices once before any solving ───────────────────
  const hipsRoot = bonesMap['mixamorigHips'];
  if (hipsRoot) hipsRoot.updateWorldMatrix(true, true);

  // ── 2. Extract landmark positions with correct coordinate conversion ────────
  // MediaPipe poseWorldLandmarks coordinate system:
  //   X+ = camera right  →  negate to get model's right
  //   Y+ = up            →  keep (same as Three.js)
  //   Z+ = away from cam →  negate for Three.js +Z=toward camera, scale 0.35
  //        (0.35 reduces single-camera depth noise while preserving enough
  //         depth for body orientation, hip yaw, and forearm twist)
  const p3 = (i) => {
    const lm = lm3D[i];
    if (!lm || (lm.visibility ?? 1) < 0.2) return null;
    return new THREE.Vector3(-lm.x, lm.y, -lm.z * 0.35);
  };

  // Body landmarks
  const lSh  = p3(11), lEl = p3(13), lWr = p3(15);
  const rSh  = p3(12), rEl = p3(14), rWr = p3(16);
  const lHip = p3(23), lKn = p3(25), lAn = p3(27);
  const rHip = p3(24), rKn = p3(26), rAn = p3(28);
  // Face landmarks for real head tracking
  const nose = p3(0), lEar = p3(7), rEar = p3(8);

  const dir3 = (a, b) => {
    if (!a || !b) return null;
    const v = b.clone().sub(a);
    return v.length() > 1e-6 ? v.normalize() : null;
  };

  // ── 3. pointBone ──────────────────────────────────────────────────────────
  // Rotates boneName so its rest-world direction aligns with targetDir.
  // Correctly handles A-pose via localAxis = restQ⁻¹ · parentWQ⁻¹ · restWorldDir.
  // dampening: 1.0 = full detected angle, 0.85 = pulls 15% back toward rest.
  const pointBone = (boneName, restWorldDir, targetDir, dampening = 1.0) => {
    if (!targetDir || !restWorldDir) return;
    const bone  = bonesMap[boneName];
    const restQ = rest[boneName];
    if (!bone || !restQ) return;

    const parentWQ = new THREE.Quaternion();
    if (bone.parent) {
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(parentWQ);
    }
    const parentInv = parentWQ.clone().invert();

    const rLocal    = restWorldDir.clone().applyQuaternion(parentInv).normalize();
    const tLocal    = targetDir.clone().applyQuaternion(parentInv).normalize();
    if (!isFinite(tLocal.x) || tLocal.lengthSq() < 0.01) return;

    const localAxis = rLocal.clone().applyQuaternion(restQ.clone().invert()).normalize();
    if (!isFinite(localAxis.x) || localAxis.lengthSq() < 0.01) return;

    if (localAxis.dot(tLocal) > 0.9998) {
      bone.quaternion.slerp(restQ, alpha);
      bone.updateWorldMatrix(false, false);
      return;
    }

    // Pull target direction toward rest by (1 - dampening) to reduce extremes
    const dampedTarget = dampening < 1.0
      ? tLocal.clone().lerp(localAxis, 1.0 - dampening).normalize()
      : tLocal;

    const newQ = new THREE.Quaternion().setFromUnitVectors(localAxis, dampedTarget);
    bone.quaternion.slerp(newQ, alpha);
    bone.updateWorldMatrix(false, false);
  };

  // ── 4. Hips — lateral tilt + body yaw ─────────────────────────────────────
  if (lHip && rHip) {
    const bone  = bonesMap['mixamorigHips'];
    const restQ = rest['mixamorigHips'];
    if (bone && restQ) {
      // Lateral tilt (Z-axis rotation) from hip height difference
      const tilt  = clamp((lHip.y - rHip.y) * 1.6, -0.45, 0.45);
      const tiltQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt);

      // Body yaw (Y-axis) from hip lateral direction in XZ plane.
      // hipVec = right_hip - left_hip; for front-facing person this is (+X, 0, 0).
      // atan2(z, x) gives the angle of the hip axis from X, which is the body's yaw.
      const hipVec = rHip.clone().sub(lHip);
      const yaw    = clamp(Math.atan2(hipVec.z, hipVec.x), -0.7, 0.7);
      const yawQ   = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);

      bone.quaternion.slerp(restQ.clone().multiply(tiltQ).multiply(yawQ), alpha);
      bone.updateWorldMatrix(false, true);
    }
  }

  // ── 5. Spine chain (Spine → Spine1 → Spine2) ──────────────────────────────
  // Drive the spine toward the hip-midpoint → shoulder-midpoint direction.
  // Distribute across three bones with decreasing influence (natural S-curve).
  const UP = new THREE.Vector3(0, 1, 0);

  if (lHip && rHip && lSh && rSh) {
    const hipC = lHip.clone().add(rHip).multiplyScalar(0.5);
    const shC  = lSh.clone().add(rSh).multiplyScalar(0.5);
    const sDir = dir3(hipC, shC);

    if (sDir) {
      // Each bone gets a fraction of the lean; Y always stays dominant (> 0.3)
      // to prevent the torso collapsing flat
      const mkTarget = (xFrac, yMin, zFrac) =>
        new THREE.Vector3(sDir.x * xFrac, Math.max(yMin, sDir.y), sDir.z * zFrac).normalize();

      pointBone('mixamorigSpine',  rd.spine  || UP, mkTarget(0.60, 0.30, 0.50));
      pointBone('mixamorigSpine1', rd.spine1 || UP, mkTarget(0.50, 0.35, 0.40));
      pointBone('mixamorigSpine2', rd.spine2 || UP, mkTarget(0.40, 0.40, 0.30));
    }
  }

  // ── 6. Neck — light lean following chest direction ─────────────────────────
  if (lSh && rSh) {
    const bone  = bonesMap['mixamorigNeck'];
    const restQ = rest['mixamorigNeck'];
    if (bone && restQ) {
      const tilt  = clamp((lSh.y - rSh.y) * 0.35, -0.25, 0.25);
      const tiltQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt);
      bone.quaternion.slerp(restQ.clone().multiply(tiltQ), alpha);
      bone.updateWorldMatrix(false, false);
    }
  }

  // ── 7. Head — nose + ear landmark tracking ────────────────────────────────
  // Uses real face landmarks instead of shoulder-proxy for accurate head pose.
  // Tilt:  left ear height vs right ear height  → Z-axis rotation
  // Nod:   nose height vs ear midpoint height    → X-axis rotation
  // Turn:  left ear depth vs right ear depth     → Y-axis rotation (needs Z≠0)
  const headBone  = bonesMap['mixamorigHead'];
  const headRestQ = rest['mixamorigHead'];
  if (headBone && headRestQ) {
    let headQ;
    if (nose && lEar && rEar) {
      const earMid  = lEar.clone().add(rEar).multiplyScalar(0.5);
      const earTilt = clamp((lEar.y - rEar.y) * 1.2,   -0.40,  0.40);
      const headNod = clamp((nose.y - earMid.y) * 2.5,  -0.40,  0.30);
      const headTurn = clamp((lEar.z - rEar.z) * 2.0,  -0.50,  0.50);

      const tiltQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), earTilt);
      const nodQ  = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), headNod);
      const turnQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), headTurn);
      headQ = headRestQ.clone().multiply(tiltQ).multiply(nodQ).multiply(turnQ);
    } else if (lSh && rSh) {
      // Fallback: shoulder tilt proxy
      const tilt = clamp((lSh.y - rSh.y) * 0.45, -0.30, 0.30);
      headQ = headRestQ.clone().multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt)
      );
    }
    if (headQ) {
      headBone.quaternion.slerp(headQ, alpha);
      headBone.updateWorldMatrix(false, false);
    }
  }

  // ── 8. Arms ───────────────────────────────────────────────────────────────
  // 0.85 upper arm: keeps extreme raises from over-rotating
  // 0.75 forearm: reduces wrist-twist artifacts from depth ambiguity
  const L = new THREE.Vector3(-1, 0, 0);
  const R = new THREE.Vector3( 1, 0, 0);

  pointBone('mixamorigLeftArm',      rd.leftArm      || L, dir3(lSh, lEl), 0.85);
  pointBone('mixamorigLeftForeArm',  rd.leftForeArm  || L, dir3(lEl, lWr), 0.75);
  pointBone('mixamorigRightArm',     rd.rightArm     || R, dir3(rSh, rEl), 0.85);
  pointBone('mixamorigRightForeArm', rd.rightForeArm || R, dir3(rEl, rWr), 0.75);

  // ── 9. Legs ───────────────────────────────────────────────────────────────
  const D = new THREE.Vector3(0, -1, 0);

  pointBone('mixamorigLeftUpLeg',  rd.leftUpLeg  || D, dir3(lHip, lKn), 0.90);
  pointBone('mixamorigLeftLeg',    rd.leftLeg    || D, dir3(lKn,  lAn), 0.85);
  pointBone('mixamorigRightUpLeg', rd.rightUpLeg || D, dir3(rHip, rKn), 0.90);
  pointBone('mixamorigRightLeg',   rd.rightLeg   || D, dir3(rKn,  rAn), 0.85);
};
