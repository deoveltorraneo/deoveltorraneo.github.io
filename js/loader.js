/* global THREE */

window.bonesMap = {};

window.loadModel = function loadModel(scene, onLoaded) {
  const loader = new THREE.GLTFLoader();

  loader.load(
    'assets/models/human.glb',

    function onSuccess(gltf) {
      const model = gltf.scene;

      // Fix materials so the mesh is visible
      model.traverse(function (node) {
        if (node.isMesh || node.isSkinnedMesh) {
          node.visible       = true;
          node.frustumCulled = false;
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach(function (m) {
            if (!m) return;
            m.side        = THREE.DoubleSide;
            m.transparent = false;
            m.opacity     = 1.0;
            m.depthWrite  = true;
            m.depthTest   = true;
          });
        }
        if (node.isMesh) { node.castShadow = true; node.receiveShadow = true; }
      });

      // Mesh geometry is already ~1.74 units tall — no scaling needed.
      scene.add(model);
      const box    = new THREE.Box3().setFromObject(model);
      const c      = box.getCenter(new THREE.Vector3());
      const h      = box.max.y - box.min.y;
      model.position.sub(c);
      model.position.y += h * 0.5;

      window.currentModel  = model;
      window.bonesMap      = {};
      window.skinnedMeshes = [];

      model.traverse(function (node) {
        if (node.isBone) window.bonesMap[node.name] = node;
        if (node.isSkinnedMesh) {
          window.skinnedMeshes.push(node);
          node.frustumCulled = false;
        }
        if (node.isMesh) node.frustumCulled = false;
      });

      // Save T-pose quaternions so reset can restore exactly this state
      window.bonesRestPose = {};
      Object.keys(window.bonesMap).forEach((name) => {
        window.bonesRestPose[name] = window.bonesMap[name].quaternion.clone();
      });

      console.log('Bones:', Object.keys(window.bonesMap).length,
                  '| Meshes:', window.skinnedMeshes.length);
      console.log('Bone names:', Object.keys(window.bonesMap).join(', '));

      if (typeof onLoaded === 'function') onLoaded(window.bonesMap);
    },

    function onProgress(xhr) {
      if (xhr.total > 0) {
        const pct = Math.round(xhr.loaded / xhr.total * 100);
        const el  = document.getElementById('drop-label');
        if (el) el.textContent = 'Loading ' + pct + '%…';
      }
    },

    function onError(err) {
      console.error('LOAD ERROR:', err.message || err);
      if (typeof onLoaded === 'function') onLoaded(window.bonesMap);
    }
  );
};

var loadModel = window.loadModel;
