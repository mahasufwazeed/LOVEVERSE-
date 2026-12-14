const element = (id) => document.getElementById(id);
const file = element('file');
const status = element('status');
const stage = document.querySelector('main');
const light = element('light');
const choose = element('choose');
choose.onclick = () => file.click();
// Reload to release the previous renderer, GPU context and model data.
element('reset').onclick = () => location.reload();

async function showGLB(canvas, bytes) {
  const THREE = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const { createLightingRig, createViewerStage, DEFAULT_LIGHTING } = await import(
    './vendor/lighting.js'
  );
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (!/^(blob:|data:)/i.test(url)) throw Error('Please export a self-contained GLB.');
    return url;
  });
  const gltf = await new GLTFLoader(manager).parseAsync(bytes, '');
  const model = gltf.scene;
  const bounds = new THREE.Box3().setFromObject(model, true);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  if (!(sphere.radius > 0 && Number.isFinite(sphere.radius))) throw Error('No visible geometry.');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.add(model);
  const rig = createLightingRig(scene, renderer);
  rig.fit(model);
  const floor = createViewerStage(scene, stage);
  floor.fit(bounds);
  floor.setVisible(true);
  const slider = light.querySelector('input');
  slider.oninput = () => rig.apply({ ...DEFAULT_LIGHTING, azimuth: Number(slider.value) });
  slider.oninput();
  light.hidden = false;
  const camera = new THREE.PerspectiveCamera(42, 1, sphere.radius / 100, sphere.radius * 100);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(sphere.center);
  controls.minDistance = sphere.radius * 0.25;
  controls.maxDistance = sphere.radius * 25;
  function resize() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const angle = Math.atan(Math.tan((Math.PI * camera.fov) / 360) * Math.min(camera.aspect, 1));
    camera.position.copy(sphere.center);
    camera.position.z += (1.1 * sphere.radius) / Math.sin(angle);
    controls.update();
  }
  resize();
  new ResizeObserver(resize).observe(stage);
  const mixer = new THREE.AnimationMixer(model);
  if (gltf.animations.length) mixer.clipAction(gltf.animations[0]).play();
  renderer.setAnimationLoop(() => {
    mixer.setTime(performance.now() / 1000);
    renderer.render(scene, camera);
  });
  return 'Drag to orbit. Pinch or scroll to zoom.';
}

async function showFlat(canvas, bytes) {
  const { parseK2DBundle } = await import('./vendor/k2d/engine.js?v=10.3.18');
  const { model, payloadBase } = parseK2DBundle(bytes);
  const [width, height] = model.size || [];
  if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192)) {
    throw Error('Invalid canvas dimensions.');
  }
  const scale = Math.min(1, 2048 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.style.objectFit = 'contain';
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  let count = 0;
  for (const layer of model.layers) {
    if (layer.hidden || layer.opacity === 0) continue;
    const start = payloadBase + layer.off;
    const bitmap = await createImageBitmap(
      new Blob([bytes.slice(start, start + layer.len)], {
        type: layer.mime || 'image/webp',
      })
    );
    try {
      ctx.globalAlpha = layer.opacity ?? 1;
      ctx.drawImage(bitmap, layer.x, layer.y, layer.w, layer.h);
      count++;
    } finally {
      bitmap.close();
    }
  }
  if (!count) throw Error('No visible layers.');
  return 'Flat preview • Original layers without motion or masks.';
}

async function showForge(canvas, bytes) {
  if (!navigator.gpu)
    throw Error('K2D needs WebGPU. Open this page over HTTPS in a supported browser.');
  const { K2DStagePlayer } = await import('./vendor/k2d/k2d_stage_player.js');
  const player = await K2DStagePlayer.fromBytes(canvas, new Uint8Array(bytes));
  let x = 0,
    y = 0,
    last = performance.now();
  canvas.onpointermove = (event) => {
    const box = canvas.getBoundingClientRect();
    x = ((event.clientX - box.left) / box.width) * 2 - 1;
    y = 1 - ((event.clientY - box.top) / box.height) * 2;
  };
  canvas.onpointerleave = () => {
    x = y = 0;
  };
  function frame(now) {
    player.setParameter('ParamAngleX', x * 18);
    player.setParameter('ParamAngleY', y * 12);
    player.setParameter('ParamEyeBallX', x);
    player.setParameter('ParamEyeBallY', y);
    player.update(Math.min(0.05, (now - last) / 1000));
    player.draw();
    last = now;
    if (canvas.isConnected) requestAnimationFrame(frame);
  }
  frame(last);
  element('flat').hidden = false;
  element('flat').onclick = async () => {
    element('flat').hidden = true;
    const still = document.createElement('canvas');
    canvas.replaceWith(still);
    player.dispose();
    try {
      status.textContent = await showFlat(still, bytes);
    } catch (error) {
      status.textContent = 'Flat preview unavailable. ' + error.message;
    }
  };
  return 'Move your finger or pointer to guide the face.';
}

file.onchange = async () => {
  const item = file.files[0];
  if (!item) return;
  file.value = '';
  if (!/\.(glb|k2d)$/i.test(item.name) || item.size > 64 * 1024 * 1024) {
    status.textContent = 'Choose a .glb or .k2d file up to 64 MB.';
    return;
  }
  choose.disabled = true;
  status.textContent = 'Opening model…';
  let canvas = document.createElement('canvas');
  stage.append(canvas);
  try {
    const bytes = await item.arrayBuffer();
    const format = new TextDecoder().decode(bytes.slice(0, 4));
    const isGLB = /\.glb$/i.test(item.name);
    if (format !== (isGLB ? 'glTF' : 'K2D1'))
      throw Error('File header does not match the model type.');
    let hint;
    if (isGLB) {
      hint = await showGLB(canvas, bytes);
    } else {
      try {
        hint = await showForge(canvas, bytes);
      } catch {
        const still = document.createElement('canvas');
        canvas.replaceWith(still);
        canvas = still;
        hint = await showFlat(canvas, bytes);
      }
    }
    stage.querySelector('section').hidden = true;
    status.textContent = item.name + ' • ' + hint;
    choose.hidden = true;
    element('reset').hidden = false;
  } catch (error) {
    canvas.remove();
    light.hidden = true;
    choose.disabled = false;
    status.textContent = 'Could not preview. ' + error.message;
  }
};
