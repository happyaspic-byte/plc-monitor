import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from '../internal/web/static/three.min.js';
import {warehouse} from '../internal/web/static/warehouse.js';
import {addPalletLoad} from '../internal/web/static/pallet-loads.js';
import {twinOutline} from '../internal/web/static/twin-outline.js';
import {MACHINE_SPECS} from '../internal/web/static/machine-layout.js';

async function loadModels() {
  const path = process.env.PLC_MODEL_FILE || new URL('../internal/web/static/machines.glb',import.meta.url);
  const glb = await readFile(path);
  const data = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  return (await new THREE.GLTFLoader().parseAsync(data, '')).scene;
}

test('near walls cut away independently and plan view restores both sides', async () => {
  const scene = new THREE.Scene();
  const {assets,cutaway} = warehouse(scene, await loadModels());
  const rear = scene.getObjectByName('hall-rear');
  const west = scene.getObjectByName('hall-west');
  for (const wall of [rear, west]) {
    const b = new THREE.Box3().setFromObject(wall);
    assert.ok(Math.abs(b.min.y) < .01 && b.max.y > 70 && b.max.y < 100);
    assert.ok(b.min.x >= -210 && b.min.z >= -194 && b.max.x <= 210 && b.max.z <= 194);
    assert.ok(wall === rear ? b.max.z < -186 : b.max.x < -202, 'leave the machine lanes open');
  }
  const view = (x,z) => {
    cutaway(new THREE.Vector3(x,-1,z).normalize());
    assert.ok([...assets.values()].every(a => a.group.visible));
    return [rear.visible, west.visible];
  };
  assert.deepEqual(view(-1,-1), [true,true]);
  assert.deepEqual(view(1,-1), [true,false]);
  assert.deepEqual(view(1,1), [false,false]);
  assert.deepEqual(view(-1,1), [false,true]);
  assert.deepEqual(view(0,0), [true,true]);
});

test('occlusion follows moving equipment and cut walls without ghost footprints', async () => {
  const scene = new THREE.Scene();
  const {assets, updateContacts, cutaway} = warehouse(scene, await loadModels());
  const {data, width, height} = scene.getObjectByName('floor').material.aoMap.image;
  const light = (x,z) => data[(height/2 - 1 - z) * width + width/2 + x];
  const crane = assets.get('STC-01').group;
  const shuttle = assets.get('RGV-01').group;
  const {x, z} = crane.position;
  const {x: sx, z: sz} = shuttle.position;
  assert.ok(light(x,z) < light(x,z-70));
  assert.ok(light(sx,sz) < light(sx+60,sz));
  crane.position.z -= 70;
  shuttle.position.x += 60;
  updateContacts();
  assert.ok(light(x,z) > light(x,z-70));
  assert.ok(light(sx,sz) > light(sx+60,sz));
  const rear = light(0,-190);
  const west = light(-208,-70);
  cutaway(new THREE.Vector3(1,-1,-1).normalize());
  assert.ok(light(-208,-70) > west);
  assert.equal(light(0,-190),rear);
  cutaway(new THREE.Vector3(-1,-1,1).normalize());
  assert.ok(light(0,-190) > rear);
  assert.equal(light(-208,-70),west);
});

test('mixed loads fit between uprights and below the next shelf beam', () => {
  const heights = new Set();
  for (let variant = 0; variant < 4; variant++) {
    for (let seed = 0; seed < 36; seed++) {
      const bounds = new THREE.Box3();
      const builder = {box(material,w,h,d,x,y,z) {
        const part = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(x,y,z), new THREE.Vector3(w,h,d));
        bounds.union(part);
      }};
      addPalletLoad(builder, {}, {variant,seed,w:16.2,d:15.2,offsetX:.44,offsetZ:.44});
      assert.ok(bounds.max.x < 9 && bounds.max.z < 8.7, 'load clears frame at maximum offset');
      assert.ok(bounds.min.y === 0 && bounds.max.y < 12.6, 'stack stands on the deck and clears beam');
      heights.add(Math.round(bounds.max.y));
    }
  }
  assert.ok(heights.size >= 3, 'distinct height profiles');
});

test('embedded models retain independent alarms and movable parts after loading', async () => {
  const models = await loadModels();
  const scene = new THREE.Scene();
  const {assets,theme} = warehouse(scene,models);
  assert.deepEqual([...assets.keys()].sort(), ['BAR-01','CNV-01','CNV-02','CNV-03','CNV-04','GTR-01',
    'PLC-01','PLC-02','RGV-01','RGV-02','STC-01','STC-02','STC-03','STC-04']);
  const conveyor = assets.get('CNV-02');
  const crane = assets.get('STC-01');
  const colors = new Map([...assets].map(([id,a])=>[id,a.accent.color.getHex()]));
  conveyor.accent.color.setHex(0xec2847);
  theme(true);
  for (const [id,asset] of assets) {
    let lit = false;
    asset.group.traverseVisible(node => {if (node.isMesh && node.material === asset.accent) lit = true;});
    assert.ok(lit, `${id}: no visible indicator`);
    assert.equal(asset.accent.color.getHex(),id === 'CNV-02' ? 0xec2847 : colors.get(id));
    if (id.startsWith('CNV-')) assert.equal(asset.belt.visible,false);
  }
  // Blender's Z-up import/export must leave the runtime's Y-up lift axis intact.
  assert.equal(crane.fork.position.y, 14);
  const mast = new THREE.Box3().setFromObject(crane.group);
  assert.ok(mast.max.y > 100 && mast.max.y < 110, 'crane height in warehouse units');
  const guard = scene.getObjectByName('safety-guards');
  assert.equal(guard.parent, scene.getObjectByName('warehouse'));
  assert.equal(assets.has('safety-guards'), false);
  const fence = new THREE.Box3().setFromObject(guard);
  assert.ok(Math.abs(fence.min.y) < 0.1 && fence.max.y < 20, 'upright guards rest on the floor');
  const oldZ = crane.group.position.z;
  crane.group.position.z -= 5;
  scene.updateMatrixWorld();
  assert.equal(crane.anchor.matrixWorld.elements[14],oldZ-5);
  assert.equal(crane.fork.matrixWorld.elements[14],oldZ-5);
});

test('per-asset dimming isolates materials and restores without touching shared surfaces', async () => {
  const models = await loadModels();
  const scene = new THREE.Scene();
  const {assets,theme,setDim} = warehouse(scene,models);
  const materialsOf = asset => {
    const set = new Set();
    asset.group.traverse(node => {
      if (!node.isMesh) return;
      for (const material of [].concat(node.material)) {
        if (material !== asset.accent) set.add(material);
      }
    });
    return set;
  };
  const conveyor = assets.get('CNV-02');
  const crane = assets.get('STC-01');
  const conveyorMaterials = materialsOf(conveyor);
  const craneMaterials = materialsOf(crane);
  const steel = [...conveyorMaterials].find(material => material.name === 'painted-blue-steel');
  assert.ok(steel, 'conveyor uses painted steel');
  assert.ok([...conveyorMaterials].every(material => !craneMaterials.has(material)), 'equipment materials are not shared across assets');
  const floor = scene.getObjectByName('floor');
  const floorLight = floor.material.color.getHex();
  const original = steel.color.clone();
  const indicator = conveyor.accent.color.getHex();
  const other = [...craneMaterials].find(m => m.name === steel.name);
  setDim('CNV-02',true);
  assert.ok(steel.color.r < original.r && steel.color.r > 0);
  assert.equal(steel.transparent,false, 'no see-through parts');
  assert.ok(other.color.equals(original));
  assert.equal(conveyor.accent.color.getHex(), indicator);
  assert.equal(floor.material.color.getHex(),floorLight);

  theme(true);
  assert.ok(steel.color.r < other.color.r, 'keep dimming after theme change');
  setDim('CNV-02',false);
  assert.ok(steel.color.equals(other.color), 'restore current palette, not the previous theme');
  theme(false);
  assert.ok(steel.color.equals(original));
});

test('authored finishes survive selection and theme changes without early texture disposal', async () => {
  const models = await loadModels();
  const conveyor = models.getObjectByName('CNV-02');
  const body = conveyor.getObjectByProperty('name', 'CNV-02-painted-blue-steel');
  assert.ok(body.material.vertexColors && body.geometry.hasAttribute('color'), 'baked occlusion is active');
  const occlusion = body.geometry.getAttribute('color');
  let min = 1, max = 0;
  for (let i = 0; i < occlusion.count; ++i) {
    min = Math.min(min, occlusion.getX(i));
    max = Math.max(max, occlusion.getX(i));
  }
  assert.ok(min < max && min > 0, 'contacts have shading without blacking out the frame');
  const normalMap = new THREE.Texture();
  let disposed = false;
  normalMap.addEventListener('dispose', () => { disposed = true; });
  body.material = new THREE.MeshPhysicalMaterial({
    name: 'painted-blue-steel', color: 0x39668a, roughness: 0.31, metalness: 0.12,
    clearcoat: 0.6, normalMap, vertexColors: true,
  });
  const color = body.material.color.clone();
  const {theme, setDim} = warehouse(new THREE.Scene(), models, {steel: {width: 1, height: 1}});
  setDim('CNV-02', true);
  theme(true);
  assert.ok(body.material.color.r < color.r);
  setDim('CNV-02', false);
  assert.ok(body.material.color.equals(color));
  assert.equal(body.material.clearcoat, 0.6);
  assert.equal(body.material.metalness, 0.12);
  assert.equal(body.material.roughness, 0.31);
  assert.equal(body.material.vertexColors, true);
  assert.equal(body.material.normalMap, normalMap);
  assert.equal(body.material.bumpMap, null, 'do not override artist-authored normals');
  assert.equal(disposed, false);
});

test('movable tines and cargo groups expose centered pivots and start hidden', async () => {
  const scene = new THREE.Scene();
  const {assets} = warehouse(scene, await loadModels());
  scene.updateMatrixWorld(true);
  for (const id of ['STC-01','STC-02','STC-03','STC-04']) {
    const item = assets.get(id);
    assert.ok(item.extension, `${id}: extension exposed`);
    assert.equal(item.extension.parent, item.fork, `${id}: tines pivot under fork`);
    assert.equal(item.extension.position.z, 0, `${id}: tines start retracted`);
    assert.ok(item.load, `${id}: load exposed`);
    assert.equal(item.load.parent, item.extension, `${id}: load rides tines`);
    assert.equal(item.load.visible, false, `${id}: load starts hidden`);
    const box = new THREE.Box3().setFromObject(item.load);
    const center = box.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(center.x - item.group.position.x) < .05, `${id}: load centered across forks`);
    assert.ok(Math.abs(center.z - (item.group.position.z + 12.9)) < .05, `${id}: load centered along forks`);
    assert.ok(Math.abs(box.min.y - (item.fork.position.y + 4.9)) < .05, `${id}: load rests on forks`);
  }
  for (const id of ['RGV-01','RGV-02']) {
    const item = assets.get(id);
    assert.ok(item.load, `${id}: load exposed`);
    assert.equal(item.load.parent, item.group, `${id}: load parented to shuttle`);
    assert.equal(item.load.visible, false, `${id}: load starts hidden`);
    const box = new THREE.Box3().setFromObject(item.load);
    const center = box.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(center.x - item.group.position.x) < .05 && Math.abs(center.z - item.group.position.z) < .05,
      `${id}: load centered on rollers`);
    assert.ok(Math.abs(box.min.y - 16.85) < .05, `${id}: load rests on rollers`);
  }
  for (const id of ['CNV-01','CNV-02','CNV-03','CNV-04']) {
    const item = assets.get(id);
    assert.ok(item.load, `${id}: load exposed`);
    assert.equal(item.load.parent, item.group, `${id}: load parented to conveyor`);
    assert.equal(item.load.visible, false, `${id}: load starts hidden`);
    assert.equal(item.load.position.x, 0, `${id}: load centered for runtime travel`);
    const box = new THREE.Box3().setFromObject(item.load);
    const center = box.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(center.x - item.group.position.x) < .05 && Math.abs(center.z - item.group.position.z) < .05,
      `${id}: load centered on deck`);
    assert.ok(Math.abs(box.min.y - 18.85) < .05, `${id}: load rests on rollers`);
  }
  for (const id of ['PLC-01','PLC-02','GTR-01','BAR-01']) {
    assert.equal(assets.get(id).load, undefined);
    assert.equal(assets.get(id).extension, undefined);
  }
});

test('demo conveyor lengths match exported conveyor bodies', async () => {
  const models = await loadModels();
  const belts = MACHINE_SPECS.filter(spec => spec.belt);
  assert.equal(belts.length, 4);
  for (const spec of belts) {
    assert.ok(Number.isFinite(spec.length) && spec.length > 0, `${spec.id}: numeric length`);
    const body = models.getObjectByName(`${spec.id}-painted-blue-steel`);
    assert.ok(body && body.isMesh, `${spec.id}: body mesh`);
    body.geometry.computeBoundingBox();
    const box = body.geometry.boundingBox;
    assert.ok(Math.abs((box.max.x - box.min.x) - spec.length) < .05,
      `${spec.id}: layout length matches exported frame`);
  }
});

test('extended tines carry cargo and outline separately while cargo stays unoutlined', async () => {
  const scene = new THREE.Scene();
  const {assets} = warehouse(scene, await loadModels());
  scene.updateMatrixWorld(true);
  const crane = assets.get('STC-01');
  const before = new THREE.Box3().setFromObject(crane.load).getCenter(new THREE.Vector3()).z;
  crane.extension.position.z = 11;
  scene.updateMatrixWorld(true);
  const after = new THREE.Box3().setFromObject(crane.load).getCenter(new THREE.Vector3()).z;
  assert.ok(Math.abs(after - before - 11) < .01, 'cargo follows extended tines');
  crane.extension.position.z = 0;
  scene.updateMatrixWorld(true);

  const outline = twinOutline(scene, assets);
  outline.update(new Map([
    ['STC-01', {status: 'fault'}],
    ['CNV-02', {status: 'fault'}],
    ['RGV-01', {status: 'fault'}],
  ]), null, '', false, false);
  const main = crane.group.children.find(node => node.name === 'STC-01-outline');
  const fork = crane.fork.children.find(node => node.name === 'STC-01-fork-outline');
  const extension = crane.extension.children.find(node => node.name === 'STC-01-extension-outline');
  assert.ok(main?.visible && fork?.visible && extension?.visible, 'static, carriage and tine outlines');
  assert.equal(extension.parent, crane.extension);
  const mainBox = new THREE.Box3().setFromObject(main);
  const forkBox = new THREE.Box3().setFromObject(fork);
  const tineBox = new THREE.Box3().setFromObject(extension);
  assert.ok(mainBox.max.z < crane.group.position.z + 17, 'static outline excludes fork and tines');
  assert.ok(forkBox.max.z < crane.group.position.z + 17, 'fork outline excludes cargo');
  assert.ok(tineBox.max.z > crane.group.position.z + 20, 'extension outline covers moving tines');
  const conveyorOutline = assets.get('CNV-02').group.children.find(node => node.name === 'CNV-02-outline');
  assert.ok(conveyorOutline?.visible);
  assert.ok(new THREE.Box3().setFromObject(conveyorOutline).max.y < 24, 'conveyor outline excludes deck cargo');
  for (const id of ['STC-01','CNV-02','RGV-01']) {
    assets.get(id).load.traverse(node =>
      assert.notEqual(node.userData.twinOutline, true, `${id}: cargo is not outlined`));
  }
  outline.dispose();
});
