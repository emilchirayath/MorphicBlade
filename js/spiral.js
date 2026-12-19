// Change the collection name, product selection and display order in collection.json.
const featured = (shopData.collection.productIds || [])
  .map(id => EYEWEAR_COLLECTION.find(p => p.id === id))
  .filter(Boolean);
const restored = Math.max(0, featured.findIndex(p => p.id === history.state?.frame));
Object.assign(store, {
  eyewearMeshes: {}, targetSpiralProgress: restored, smoothSpiralProgress: restored, activeSpiralIndex: restored
});
store.selectedTints = store.selectedTints || {};

const tintMap = (typeof LENS_TINTS !== 'undefined' && LENS_TINTS) || window.LENS_TINTS || {};
const fallbackTint =
  Object.values(tintMap).find(t => t && t.hex) || { hex: 0x332A4A, emissive: 0x140f24 };

function resolveTint(product) {
  const key = store.selectedTints?.[product?.id] || product?.tints?.[0];
  return (key && tintMap[key]) || (product?.tints?.[0] && tintMap[product.tints[0]]) || fallbackTint;
}

const spiralLink = byId('spiral-product');
const fallback = byId('spiral-fallback');
const veilEl = document.getElementById('silk-veil-canvas');
const isVeilBlocking = () =>
  Boolean(veilEl && veilEl.style.display !== 'none' && veilEl.classList.contains('interactive'));
const isSpiralOpen = () => !document.hidden;
const activeFrame = () => featured[store.activeSpiralIndex];

function updateSpiralHUD(index) {
  const product = featured[index];
  if (!product) return;
  byId('hud-collection-title').textContent = shopData.collection.name;
  byId('hud-number').textContent = String(index + 1);
  spiralLink.href = pathForProduct(product.id);
  spiralLink.setAttribute('aria-label', 'View ' + product.name);
  if (!fallback.hidden) {
    fallback.href = spiralLink.href;
    fallback.setAttribute('aria-label', 'View ' + product.name);
    fallback.innerHTML = renderEyewearArtwork(product, resolveTint(product), 'w-64 sm:w-80 h-28 sm:h-36');
  }
  history.replaceState({ ...history.state, frame: product.id }, '');
}
function stepFrame(delta) {
  const next = Math.min(featured.length - 1, Math.max(0, Math.round(store.targetSpiralProgress) + delta));
  store.targetSpiralProgress = next;
  if (!fallback.hidden) {
    store.activeSpiralIndex = next;
    updateSpiralHUD(next);
  }
}
byId('hud-bag-btn').addEventListener('click', () => {
  const product = activeFrame();
  if (!product) return;
  addToBag(product.id, store.selectedTints[product.id]);
});
window.addEventListener('keydown', event => {
  if (anySecondaryModalOpen() || event.altKey || event.metaKey || event.ctrlKey) return;
  if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    stepFrame(['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1);
  }
});
function showStaticFrame() {
  // Keep the current collection browsable on devices without WebGL.
  byId('spiral-canvas').hidden = true;
  fallback.hidden = false;
  fallback.style.display = 'flex';
  updateSpiralHUD(store.activeSpiralIndex);
  let ready = true, startY = 0;
  fallback.addEventListener('wheel', event => {
    event.preventDefault();
    if (!ready || !event.deltaY) return;
    stepFrame(Math.sign(event.deltaY));
    ready = false;
    setTimeout(() => { ready = true; }, 220);
  }, { passive: false });
  fallback.addEventListener('touchstart', e => { startY = e.touches[0].clientY; }, { passive: true });
  fallback.addEventListener('touchend', e => {
    const dy = startY - e.changedTouches[0].clientY;
    if (Math.abs(dy) > 30) { e.preventDefault(); stepFrame(Math.sign(dy)); }
  }, { passive: false });
}
updateSpiralHUD(restored);

(function initSpiralEngine() {
  if (typeof THREE === 'undefined') {
    return showStaticFrame();
  }

  const state = window.MORPHIC_STATE || store;
  state.selectedTints = state.selectedTints || {};
  const spiralView = document.getElementById('spiral-view');
  const canvas = document.getElementById('spiral-canvas');

  function damp(current, target, lambda, dt) {
    return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
  }

  function createCapsuleGeometry(radius, length) {
    const group = new THREE.Group();
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 10));
    const topSphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8));
    topSphere.position.y = length / 2;
    const botSphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8));
    botSphere.position.y = -length / 2;
    group.add(cyl, topSphere, botSphere);
    return group;
  }

  function createEyewearPairMesh(product) {
    const rootGroup = new THREE.Group();
    const spinGroup = new THREE.Group();
    spinGroup.scale.setScalar(1.06);
    rootGroup.add(spinGroup);

    const assembly = new THREE.Group();
    spinGroup.add(assembly);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x3A3D40,
      metalness: 0.72,
      roughness: 0.28,
      transparent: true,
      opacity: 1
    });

    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x332A4A,
      metalness: 0.45,
      roughness: 0.32,
      transparent: true,
      opacity: 1
    });

    const tintKey = state.selectedTints[product.id] || product.tints?.[0];
    const initialTint = (tintKey && tintMap[tintKey]) || resolveTint(product);
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: initialTint.hex ?? fallbackTint.hex,
      emissive: initialTint.emissive ?? fallbackTint.emissive ?? 0x000000,
      emissiveIntensity: 0.34,
      roughness: 0.12,
      metalness: 0.18,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide
    });

    const isShield = product.shape === 'shield' || product.shape === 'wrap';

    if (isShield) {
      const shieldCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.78, 0.05, -0.22),
        new THREE.Vector3(-0.38, 0.13, 0.12),
        new THREE.Vector3(0, 0.15, 0.2),
        new THREE.Vector3(0.38, 0.13, 0.12),
        new THREE.Vector3(0.78, 0.05, -0.22)
      ]);
      const browGeo = new THREE.TubeGeometry(shieldCurve, 32, 0.022, 12, false);
      assembly.add(new THREE.Mesh(browGeo, accentMat));

      const visorShape = new THREE.Shape();
      visorShape.moveTo(-0.74, 0.08);
      visorShape.quadraticCurveTo(0, 0.18, 0.74, 0.08);
      visorShape.lineTo(0.68, -0.24);
      visorShape.quadraticCurveTo(0, -0.14, -0.68, -0.24);
      visorShape.closePath();

      const visorGeo = new THREE.ExtrudeGeometry(visorShape, {
        depth: 0.025,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.006,
        bevelSegments: 2
      });
      visorGeo.center();
      const visorMesh = new THREE.Mesh(visorGeo, lensMat);
      visorMesh.position.set(0, -0.02, 0.04);
      visorMesh.rotation.x = -0.06;
      assembly.add(visorMesh);

      [-1, 1].forEach((side) => {
        const templeCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 0.75, 0.05, -0.18),
          new THREE.Vector3(side * 0.84, 0.03, -0.65),
          new THREE.Vector3(side * 0.78, -0.22, -1.18),
          new THREE.Vector3(side * 0.72, -0.34, -1.38)
        ]);
        const templeGeo = new THREE.TubeGeometry(templeCurve, 24, 0.015, 10, false);
        assembly.add(new THREE.Mesh(templeGeo, frameMat));

        const tipGroup = createCapsuleGeometry(0.018, 0.14);
        tipGroup.traverse(c => { if (c.isMesh) c.material = accentMat; });
        tipGroup.position.set(side * 0.72, -0.34, -1.38);
        tipGroup.rotation.x = Math.PI * 0.42;
        assembly.add(tipGroup);
      });
    } else {
      const lensW = product.shape === 'oval' ? 0.56 : product.shape === 'slim' ? 0.62 : 0.58;
      const lensH = product.shape === 'oval' ? 0.42 : product.shape === 'slim' ? 0.26 : 0.36;
      const radius = product.shape === 'oval' ? 0.2 : product.shape === 'angular' ? 0.04 : 0.1;

      const rShape = new THREE.Shape();
      const hw = lensW / 2;
      const hh = lensH / 2;
      const r = Math.min(radius, hw * 0.9, hh * 0.9);
      rShape.moveTo(-hw + r, -hh);
      rShape.lineTo(hw - r, -hh);
      rShape.quadraticCurveTo(hw, -hh, hw, -hh + r);
      rShape.lineTo(hw, hh - r);
      rShape.quadraticCurveTo(hw, hh, hw - r, hh);
      rShape.lineTo(-hw + r, hh);
      rShape.quadraticCurveTo(-hw, hh, -hw, hh - r);
      rShape.lineTo(-hw, -hh + r);
      rShape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

      const rimPathPoints = rShape.getPoints(28).map(pt => new THREE.Vector3(pt.x, pt.y, 0));
      const rimCurve = new THREE.CatmullRomCurve3(rimPathPoints, true);
      const rimGeo = new THREE.TubeGeometry(rimCurve, 40, 0.018, 12, true);
      const singleLensGeo = new THREE.ExtrudeGeometry(rShape, {
        depth: 0.02,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.005,
        bevelSegments: 2
      });
      singleLensGeo.center();

      [-1, 1].forEach((side) => {
        const eyeGroup = new THREE.Group();
        eyeGroup.position.set(side * 0.44, 0, 0);
        eyeGroup.rotation.y = -side * 0.12;

        eyeGroup.add(new THREE.Mesh(singleLensGeo, lensMat));
        if (product.shape !== 'rimless') {
          eyeGroup.add(new THREE.Mesh(rimGeo, frameMat));
        }

        const padArm = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.09, 8), frameMat);
        padArm.position.set(-side * (hw * 0.85), -hh * 0.55, 0.03);
        padArm.rotation.z = side * 0.55;
        eyeGroup.add(padArm);

        const padMesh = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), accentMat);
        padMesh.scale.set(0.6, 1.3, 1.0);
        padMesh.position.set(-side * (hw * 0.72), -hh * 0.75, 0.06);
        eyeGroup.add(padMesh);

        const templeCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * hw, hh * 0.45, 0),
          new THREE.Vector3(side * (hw + 0.14), hh * 0.35, -0.45),
          new THREE.Vector3(side * (hw + 0.12), -0.22, -0.98),
          new THREE.Vector3(side * (hw + 0.08), -0.34, -1.24)
        ]);
        const templeGeo = new THREE.TubeGeometry(templeCurve, 24, 0.015, 10, false);
        eyeGroup.add(new THREE.Mesh(templeGeo, frameMat));

        const tipGroup = createCapsuleGeometry(0.018, 0.13);
        tipGroup.traverse(c => { if (c.isMesh) c.material = accentMat; });
        tipGroup.position.set(side * (hw + 0.08), -0.34, -1.24);
        tipGroup.rotation.x = Math.PI * 0.42;
        eyeGroup.add(tipGroup);

        assembly.add(eyeGroup);
      });

      const bridgeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.18, 0.04, 0.02),
        new THREE.Vector3(0, 0.11, 0.11),
        new THREE.Vector3(0.18, 0.04, 0.02)
      ]);
      const bridgeGeo = new THREE.TubeGeometry(bridgeCurve, 18, 0.019, 12, false);
      assembly.add(new THREE.Mesh(bridgeGeo, accentMat));
    }

    assembly.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(assembly);
    const modelCenter = new THREE.Vector3();
    box.getCenter(modelCenter);
    assembly.position.sub(modelCenter);

    return { rootGroup, spinGroup, lensMat, frameMat, accentMat };
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return showStaticFrame();
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 0.14, 6.2);

  const hemiLight = new THREE.HemisphereLight(0xFFFFFF, 0x332A4A, 1.35);
  hemiLight.position.set(0, 6, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xFFFFFF, 1.8);
  dirLight.position.set(3, 5, 5);
  scene.add(dirLight);

  const rimLight = new THREE.DirectionalLight(0x5B4C82, 1.2);
  rimLight.position.set(-4, -2, 3);
  scene.add(rimLight);

  const frontFill = new THREE.DirectionalLight(0xE9ECEF, 0.9);
  frontFill.position.set(0, 1, 6);
  scene.add(frontFill);

  const spiralGroup = new THREE.Group();
  scene.add(spiralGroup);

  featured.forEach((product) => {
    const entry = createEyewearPairMesh(product);
    state.eyewearMeshes[product.id] = entry;
    spiralGroup.add(entry.rootGroup);
  });

  const clock = new THREE.Clock();
  const maxIndex = Math.max(0, featured.length - 1);
  let isScrollingInput = false;
  let scrollReleaseTimer = null;
  let touchStartY = 0;
  let mobileScale = (window.innerWidth || document.documentElement.clientWidth) < 768 ? 0.7 : 1;

  function syncViewportSize() {
    const w = window.innerWidth || document.documentElement.clientWidth;
    const h = window.innerHeight || document.documentElement.clientHeight;
    mobileScale = w < 768 ? 0.7 : 1;
    if (w > 0 && h > 0) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
  }

  window.addEventListener('resize', syncViewportSize);

  spiralView.addEventListener('wheel', (e) => {
    if (!isSpiralOpen() || anySecondaryModalOpen() || isVeilBlocking()) return;
    e.preventDefault();
    isScrollingInput = true;
    clearTimeout(scrollReleaseTimer);
    scrollReleaseTimer = setTimeout(() => {
      isScrollingInput = false;
    }, 160);

    state.targetSpiralProgress = THREE.MathUtils.clamp(
      state.targetSpiralProgress + e.deltaY * 0.0035,
      0,
      maxIndex
    );
  }, { passive: false });

  spiralView.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length > 0) {
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });

  spiralView.addEventListener('touchmove', (e) => {
    if (!isSpiralOpen() || anySecondaryModalOpen() || isVeilBlocking() || !e.touches || e.touches.length === 0) return;
    e.preventDefault();
    isScrollingInput = true;
    clearTimeout(scrollReleaseTimer);
    scrollReleaseTimer = setTimeout(() => {
      isScrollingInput = false;
    }, 180);

    const currentY = e.touches[0].clientY;
    const deltaY = touchStartY - currentY;
    touchStartY = currentY;

    state.targetSpiralProgress = THREE.MathUtils.clamp(
      state.targetSpiralProgress + deltaY * 0.0055,
      0,
      maxIndex
    );
  }, { passive: false });

  let isDragging = false;
  let dragPrevX = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let manualSpinVelY = 0;
  const spiralRaycaster = new THREE.Raycaster();
  const spiralPointer = new THREE.Vector2();

  function hitFrontProduct(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return false;
    }
    spiralPointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    spiralPointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    camera.updateMatrixWorld();
    spiralGroup.updateMatrixWorld(true);
    spiralRaycaster.setFromCamera(spiralPointer, camera);
    const frontProd = featured[state.activeSpiralIndex];
    const frontEntry = frontProd && state.eyewearMeshes[frontProd.id];
    if (!frontEntry) return false;
    return spiralRaycaster.intersectObject(frontEntry.rootGroup, true).length > 0;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!isSpiralOpen() || anySecondaryModalOpen() || isVeilBlocking()) return;
    isDragging = true;
    dragPrevX = e.clientX;
    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    manualSpinVelY = 0;
  });

  window.addEventListener('pointermove', (e) => {
    if (!isSpiralOpen()) return;
    if (!isDragging) {
      canvas.style.cursor = (!anySecondaryModalOpen() && !isVeilBlocking() && hitFrontProduct(e.clientX, e.clientY)) ? 'pointer' : 'default';
      return;
    }
    const dx = e.clientX - dragPrevX;
    dragPrevX = e.clientX;

    const activeProd = featured[state.activeSpiralIndex];
    const activeEntry = activeProd && state.eyewearMeshes[activeProd.id];
    if (activeEntry) {
      activeEntry.spinGroup.rotation.y += dx * 0.01;
    }
    manualSpinVelY = dx * 0.0012;
  }, { passive: true });

  window.addEventListener('pointerup', (e) => {
    const movedDist = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
    const wasDragging = isDragging;
    isDragging = false;

    if (wasDragging && movedDist < 8 && isSpiralOpen() && !anySecondaryModalOpen() && !isVeilBlocking()) {
      if (hitFrontProduct(e.clientX, e.clientY)) {
        const frontProd = featured[state.activeSpiralIndex];
        if (frontProd) location.assign(pathForProduct(frontProd.id));
      }
    }
  });

  window.addEventListener('pointercancel', () => {
    isDragging = false;
  });

  function renderFrame(dt) {
    const dtScale = dt * 60;

    if (!isScrollingInput) {
      const nearestSlot = Math.max(0, Math.min(maxIndex, Math.round(state.targetSpiralProgress)));
      state.targetSpiralProgress = damp(state.targetSpiralProgress, nearestSlot, 4.2, dt);
    }

    state.smoothSpiralProgress = damp(state.smoothSpiralProgress, state.targetSpiralProgress, 6.4, dt);

    const nearestIdx = Math.round(state.smoothSpiralProgress);
    if (nearestIdx !== state.activeSpiralIndex && nearestIdx >= 0 && nearestIdx < featured.length) {
      state.activeSpiralIndex = nearestIdx;
      manualSpinVelY = 0;
      updateSpiralHUD(nearestIdx);
    }

    const viewportFit = Math.min(1.04, Math.max(0.72, camera.aspect / 1.45));
    const helixRadius = 1.92 * viewportFit * mobileScale;
    const angleStep = 1.08;
    const verticalStep = 1.42 * mobileScale;

    featured.forEach((product, i) => {
      const offset = i - state.smoothSpiralProgress;
      const absOffset = Math.abs(offset);
      const theta = offset * angleStep;
      const entry = state.eyewearMeshes[product.id];
      if (!entry) return;
      const root = entry.rootGroup;
      const spin = entry.spinGroup;

      root.position.x = Math.sin(theta) * helixRadius;
      root.position.y = -offset * verticalStep + 0.14;
      root.position.z = Math.cos(theta) * helixRadius;

      const frontness = (Math.cos(theta) + 1) * 0.5;
      const focus = Math.max(0, 1 - absOffset * 0.55);

      root.scale.setScalar((0.76 + focus * 0.34) * viewportFit * mobileScale);

      root.rotation.x = 0;
      root.rotation.y = theta;
      root.rotation.z = 0;

      const neighborFade = Math.max(0.14, (0.28 + frontness * 0.72) * Math.max(0.25, 1 - absOffset * 0.38));
      entry.frameMat.opacity = neighborFade;
      entry.accentMat.opacity = neighborFade;
      entry.lensMat.opacity = (0.3 + focus * 0.58) * neighborFade;

      spin.rotation.x = 0;
      spin.rotation.z = 0;

      if (absOffset < 0.45) {
        spin.rotation.y += manualSpinVelY * dtScale;
        if (!isDragging && Math.abs(manualSpinVelY) < 0.0005) {
          spin.rotation.y = damp(spin.rotation.y, 0, 5.0, dt);
        }
      } else {
        spin.rotation.y = damp(spin.rotation.y, 0, 8.0, dt);
      }
    });

    if (!isDragging) {
      manualSpinVelY *= Math.pow(0.88, dtScale);
    } else {
      manualSpinVelY = 0;
    }

    renderer.render(scene, camera);
  }

  function animateSpiral() {
    if (!isSpiralOpen()) { requestAnimationFrame(animateSpiral); return; }
    requestAnimationFrame(animateSpiral);
    const dt = Math.min(clock.getDelta(), 0.05);
    renderFrame(dt);
  }

  renderFrame(0.016);
  animateSpiral();
})();
