import * as THREE from './three.min.js';
import {warehouse} from './warehouse.js';
import {loadFinishes, workshopLight} from './warehouse-light.js';
import {twinCamera} from './twin-camera.js';
import {twinLabels} from './twin-labels.js';
import {twinOutline} from './twin-outline.js';
import {motionTracks} from './twin-motion.js';

const colors = {warning:0xe48d19, fault:0xec2847, offline:0x8c63d6, stale:0x7593ad, unknown:0x8090a2};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// World-space XZ radius around a pinned machine for subtle neighbor dimming.
const NEARBY_RADIUS2 = 120 * 120;

// Fetch only for the 3D view. A missing finish never hides the equipment.
export async function loadMachines(signal) {
  const [response, finishes] = await Promise.all([
    fetch('/machines.glb', {signal}), loadFinishes(signal),
  ]);
  if (!response.ok) throw new Error(`설비 모델: HTTP ${response.status}`);
  const gltf = await new THREE.GLTFLoader().parseAsync(await response.arrayBuffer(), '');
  return {machines: gltf.scene, finishes};
}

// The browser owns all 3D state. No display-side simulation, write channel,
// or secondary data source: positions come from the same snapshots as SVG.
export function mountTwin(root, canvas, context, {machines, finishes}, {hover, pick, failed}) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,5000);
  const renderer = new THREE.WebGLRenderer({canvas, context, alpha:true, antialias:true});
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0,0);
  const reflections = workshopLight(renderer, finishes.probe);
  scene.environment = reflections?.texture ?? null;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const sky = new THREE.HemisphereLight(0xf7fbff,0xa0a8b2);
  const key = new THREE.DirectionalLight();
  // Cross the home sight line so short shadows land beside the machinery,
  // rather than behind it where they are hidden from the operator.
  key.position.set(-242,485,165);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 1.4;
  Object.assign(key.shadow.camera,{left:-325,right:325,top:325,bottom:-325,near:50,far:1100});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = .26;
  key.shadow.bias = -.00035;
  const rim = new THREE.DirectionalLight(0xc4deff);
  rim.position.set(-165,190,-270);
  scene.add(sky,key,rim);
  const model = warehouse(scene, machines, finishes);
  const {assets} = model;
  const viewDirection = new THREE.Vector3();
  for (const item of assets.values()) {
    item.base = item.accent.color.clone();
  }
  const tracks = motionTracks(assets);
  let jobOwner, animate = true, autoFocus = true;
  let disposed = false, frame = 0, width = 0, height = 0;
  let devices, primary, linked, filter, all, paused, dark, focusPending, pinned = null;
  const events = new AbortController();
  const {signal} = events;
  const controls = twinCamera(camera,canvas,invalidate);
  const labels = twinLabels(root);
  const outline = twinOutline(scene,assets);
  function settle() {
    tracks.settle();
    controls.endVisit();
    invalidate();
  }
  reducedMotion.addEventListener('change',settle,{signal});
  document.addEventListener('visibilitychange',settle,{signal});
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
  // Cap shadow/AO work during travel, always refresh on arrival.
  let lastShadow = -Infinity, pendingShadow = false;
  function render(now) {
    frame = 0;
    if (!width || !height || disposed || !devices) return;
    try {
      const moving = tracks.tick(now);
      const more = controls.tick(now) || moving;
      if (tracks.takeDirty()) pendingShadow = true;
      const cut = model.cutaway(camera.getWorldDirection(viewDirection));
      if (cut || (pendingShadow && (!moving || now - lastShadow >= 100))) {
        if (!cut) model.updateContacts();
        pendingShadow = false;
        lastShadow = now;
        renderer.shadowMap.needsUpdate = true;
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
    scene.environmentIntensity = night ? .47 : .69;
    renderer.toneMappingExposure = night ? 1.04 : .98;
    // Keep the shadow side legible without flattening the reflected window light.
    sky.intensity = (night ? .78 : .91) + (reflections ? 0 : 1.45);
    key.intensity = night ? 1.95 : 2.85;
    key.color.setHex(night ? 0xc6dbff : 0xfff6ec);
    rim.intensity = night ? 1.16 : .78;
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
    labels.update(devices,primary,linked,filter,all,paused,paused ? null : jobOwner);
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
    if (paused) jobOwner = null;
    if (filter) controls.endVisit();
    pinned = nextPinned;
    refresh();
  }
  function update(next, snapshot, alarm, visible, job, fault) {
    devices = next;
    primary = alarm;
    jobOwner = job?.owner;
    const play = visible && !paused && !document.hidden && !reducedMotion.matches;
    tracks.update(devices, snapshot, performance.now(), play && animate);
    if (play && autoFocus && fault && !filter && !pinned && assets.has(fault)) {
      controls.visit(centerOf(assets.get(fault)), fault);
    }
    if (controls.visiting && (!play || devices.get(controls.visiting)?.status !== 'fault')) controls.endVisit();
    refresh();
  }
  function setMotion(enabled, automatic) {
    animate = enabled;
    autoFocus = automatic;
    if (!animate) tracks.settle();
    if (!autoFocus) controls.endVisit();
    invalidate();
  }

  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const hits = [];
  const pickable = [];
  // Include initially hidden loads. The ancestor visibility check below
  // keeps unloaded decks, cutaway walls and indicators out of hit testing.
  scene.traverseVisible(node => {
    if (node.isMesh) pickable.push(node);
  });
  for (const item of assets.values()) {
    item.load?.traverse(node => { if (node.isMesh) pickable.push(node); });
  }
  function equipmentAt(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
    ray.setFromCamera(pointer,camera);
    hits.length = 0;
    ray.intersectObjects(pickable,false,hits);
    // Raycaster ignores visibility. Skip cut walls, but a visible wall or
    // rack must still block selection of the equipment behind it.
    for (const hit of hits) {
      let node = hit.object;
      while (node?.visible) {
        if (node.userData.warehouseStatic) return null;
        if (assets.has(node.userData.id)) return node.userData.id;
        node = node.parent;
      }
      if (!node) return null;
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

  function centerOf(item) {
    const center = item.group.position.clone();
    center.y = item.anchor.position.y*.52;
    return center;
  }
  function focus(id) {
    const item = assets.get(id);
    if (!item) return;
    controls.focus(centerOf(item));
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
    reflections?.dispose();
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
  return {theme,update,highlight,focus,dispose,settle,setMotion,position:id=>assets.get(id)?.position,
    home() { focusPending = null; controls.home(); }, top:controls.top, step:controls.step, orbit:controls.orbit};
}
