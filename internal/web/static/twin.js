import * as THREE from './three.min.js';
import {warehouse} from './warehouse.js';
import {twinCamera} from './twin-camera.js';
import {twinLabels} from './twin-labels.js';
import {twinOutline} from './twin-outline.js';
import {readPosition, beltMoving} from './drawing.js';

const colors = {warning:0xe48d19, fault:0xec2847, offline:0x8c63d6, stale:0x7593ad, unknown:0x8090a2};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// World-space XZ radius around a pinned machine for subtle neighbor dimming.
const NEARBY_RADIUS2 = 120 * 120;

// Self-contained GLB. Contact shading uses vertex colors, not a second file.
export async function loadMachines(signal) {
  const response = await fetch('/machines.glb',{signal});
  if (!response.ok) throw new Error(`설비 모델: HTTP ${response.status}`);
  const gltf = await new THREE.GLTFLoader().parseAsync(await response.arrayBuffer(), '');
  return gltf.scene;
}

// The browser owns all 3D state. No display-side simulation, write channel,
// or secondary data source: positions come from the same snapshots as SVG.
export function mountTwin(root, canvas, context, machines, {hover, pick, failed}) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,5000);
  const renderer = new THREE.WebGLRenderer({canvas, context, alpha:true, antialias:true});
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0,0);
  // A small prefiltered studio gives metal faces reflections even in the
  // shaded rack aisles. Reuse one map across both lighting presets.
  const studio = new THREE.RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const reflections = pmrem.fromScene(studio,.035,.1,100,{size:128});
  scene.environment = reflections.texture;
  studio.dispose();
  pmrem.dispose();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const sky = new THREE.HemisphereLight(0xf7fbff,0x9ab1ce,1.85);
  const key = new THREE.DirectionalLight(0xfff5e7,2.12);
  key.position.set(-185,480,265);
  key.castShadow = true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-325,right:325,top:325,bottom:-325,near:50,far:1100});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = .45;
  key.shadow.bias = -.00035;
  const rim = new THREE.DirectionalLight(0xc4deff,.85);
  rim.position.set(170,155,-270);
  scene.add(sky,key,rim);
  const model = warehouse(scene,machines);
  const {assets} = model;
  for (const item of assets.values()) {
    item.start = item.group.position.clone();
    item.base = item.accent.color.clone();
    if (item.belt) item.beltOrigin = item.belt.position.x;
  }
  let disposed = false, frame = 0, width = 0, height = 0;
  let devices, primary, linked, filter, all, paused, dark, focusPending, pinned = null;
  const events = new AbortController();
  const {signal} = events;
  const controls = twinCamera(camera,canvas,invalidate);
  const labels = twinLabels(root);
  const outline = twinOutline(scene,assets);
  const resize = new ResizeObserver(() => {
    width = root.clientWidth;
    height = root.clientHeight;
    if (!width || !height || disposed) return;
    // Bound framebuffer cost on high-DPI and 4K operator displays.
    renderer.setPixelRatio(Math.min(devicePixelRatio,2,Math.sqrt(3600000/(width*height))));
    renderer.setSize(width,height,false);
    controls.resize(width,height);
    invalidate();
  });
  resize.observe(root);

  function invalidate() {
    if (!frame && !disposed) frame = requestAnimationFrame(render);
  }
  function render(now) {
    frame = 0;
    if (!width || !height || disposed || !devices) return;
    try {
      let more = controls.tick(now);
      for (const item of assets.values()) {
        if (!item.until) continue;
        const remaining = (item.until-now)/1150;
        if (remaining <= 0 || paused || reducedMotion.matches) {
          item.belt.visible = false;
          item.until = 0;
        } else {
          item.belt.visible = true;
          item.belt.position.x = item.beltOrigin + 18 - remaining*36;
          more = true;
        }
      }
      renderer.render(scene,camera);
      labels.project(camera,assets,width,height);
      if (focusPending) {
        const tag = root.querySelector(`.twin-tag[data-id="${CSS.escape(focusPending)}"]:not(.is-offscreen)`);
        if (tag) tag.focus({preventScroll:true});
        if (tag || !more) focusPending = null;
      }
      if (more) invalidate();
    } catch (error) {
      failed(error);
    }
  }

  function theme(night) {
    dark = night;
    model.theme(night);
    scene.environmentIntensity = night ? .42 : .65;
    renderer.toneMappingExposure = night ? 1.08 : 1.02;
    sky.intensity = night ? .88 : 1.12;
    key.intensity = night ? 1.65 : 2.25;
    key.color.setHex(night ? 0xc6dbff : 0xfff5e7);
    rim.intensity = night ? 1.72 : .98;
    renderer.shadowMap.needsUpdate = true;
    refresh();
  }
  function refresh() {
    if (!devices) return;
    const origin = assets.get(pinned)?.group.position;
    for (const [id,item] of assets) {
      const device = devices.get(id);
      // Only move quiet neighbours into the background. A hover never pins.
      const quiet = device.status === 'normal' || device.status === 'unknown';
      model.setDim(id, !!origin && quiet && id !== pinned && id !== linked && device.status !== filter &&
        item.group.position.distanceToSquared(origin) <= NEARBY_RADIUS2);
      const {accent} = item;
      const match = device.status === filter || id === linked;
      const tone = colors[device.status];
      if (tone) accent.color.setHex(tone);
      else accent.color.copy(item.base);
      if (filter && !match) accent.color.lerp(neutral,.78);
      if (match && !tone) accent.color.setHex(dark ? 0x75bbff : 0x185cd2);
      accent.emissive.copy(accent.color);
      accent.emissiveIntensity = match ? .55 : tone && !paused ? .16 : 0;
    }
    outline.update(devices,linked,filter,paused,dark);
    labels.update(devices,primary,linked,filter,all,paused);
    invalidate();
  }
  const neutral = new THREE.Color(0x8593a3);
  function highlight(id,status,showIDs,stopped,target) {
    const nextPinned = target ?? null;
    if (linked === id && filter === status && all === showIDs && paused === stopped && pinned === nextPinned) return;
    linked = id;
    filter = status;
    all = showIDs;
    paused = stopped;
    pinned = nextPinned;
    refresh();
  }
  function update(next, snapshot, alarm, visible) {
    const previous = devices;
    devices = next;
    primary = alarm;
    for (const [id,item] of assets) {
      const d = devices.get(id);
      const kind = item.fork ? 'crane' : id.startsWith('RGV-') ? 'rgv' : null;
      if (kind) {
        const pos = readPosition(kind,d,snapshot);
        const {position} = item.group;
        if (kind === 'crane') {
          position.z = pos ? 9-177*pos.ratio : item.start.z;
          item.fork.position.y = 14+(pos?.height || 0);
        } else {
          position.x = item.start.x + (pos ? 130*pos.ratio-65 : 0);
        }
        if (pos?.text !== item.position?.text) renderer.shadowMap.needsUpdate = true;
        item.position = pos;
      }
      if (item.belt) {
        if (!visible || !beltMoving(d,snapshot) || reducedMotion.matches) {
          item.until = 0;
          item.belt.visible = false;
        } else if (previous && previous.get(id).lastSuccess !== d.lastSuccess) {
          item.until = performance.now()+1150;
        }
      }
    }
    refresh();
  }

  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const hits = [];
  const pickable = [];
  scene.traverse(node => {
    if (node.isMesh && node.parent.visible) pickable.push(node);
  });
  function equipmentAt(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
    ray.setFromCamera(pointer,camera);
    hits.length = 0;
    ray.intersectObjects(pickable,false,hits);
    // Respect occlusion. A click on a rack must not select a crane behind it.
    for (let node = hits[0]?.object; node; node = node.parent) {
      if (node.userData.warehouseStatic) return null;
      if (assets.has(node.userData.id)) return node.userData.id;
    }
    return null;
  }
  let down, hovered = null, hoverFrame = 0, lastPointer;
  function point(id) {
    if (hovered === id) return;
    hovered = id;
    canvas.classList.toggle('pickable',!!id);
    hover(id);
  }
  canvas.addEventListener('pointerdown',e=>{
    focusPending = null;
    down = e.isPrimary && e.button === 0 ? [e.clientX,e.clientY] : null;
  },{signal});
  canvas.addEventListener('pointermove',e=>{
    if (down && Math.hypot(e.clientX-down[0],e.clientY-down[1]) > 5) down = null;
    if (e.buttons || e.pointerType === 'touch' || !width) return;
    lastPointer = e;
    if (!hoverFrame) hoverFrame = requestAnimationFrame(()=>{
      hoverFrame = 0;
      if (lastPointer && !down) point(equipmentAt(lastPointer));
    });
  },{signal});
  canvas.addEventListener('pointerleave',()=>{ lastPointer = null; point(null); },{signal});
  canvas.addEventListener('pointercancel',()=>{down = null;},{signal});
  canvas.addEventListener('pointerup',e=>{
    if (!down) return;
    down = null;
    const id = equipmentAt(e);
    if (id) {
      hovered = null;
      canvas.classList.remove('pickable');
      pick(id);
    }
  },{signal});
  canvas.addEventListener('webglcontextlost',()=>failed(new Error('WebGL context lost')),{signal});

  function focus(id) {
    const item = assets.get(id);
    if (!item) return;
    const center = item.group.position.clone();
    center.y = item.anchor.getWorldPosition(new THREE.Vector3()).y*.52;
    controls.focus(center);
    focusPending = id;
  }
  function dispose() {
    disposed = true;
    events.abort();
    resize.disconnect();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(hoverFrame);
    labels.dispose();
    outline.dispose();
    reflections.dispose();
    controls.dispose();
    const resources = new Set();
    scene.traverse(node=>{
      if (node.geometry) resources.add(node.geometry);
      if (node.isInstancedMesh) resources.add(node);
      if (!node.material) return;
      for (const material of [].concat(node.material)) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
        resources.add(material);
      }
    });
    for (const resource of resources) resource.dispose();
    key.shadow.dispose();
    renderer.dispose();
    if (!context.isContextLost()) renderer.forceContextLoss();
  }
  return {theme,update,highlight,focus,dispose,position:id=>assets.get(id)?.position,
    home() { focusPending = null; controls.home(); }, top:controls.top, step:controls.step, orbit:controls.orbit};
}
