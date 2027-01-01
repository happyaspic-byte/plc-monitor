import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GLTFLoader, Scene} from '../internal/web/static/three.min.js';
import {warehouse} from '../internal/web/static/warehouse.js';

test('embedded models retain independent alarms and movable parts after loading', async () => {
  const glb = await readFile(new URL('../internal/web/static/machines.glb',import.meta.url));
  const {scene:models} = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
  const scene = new Scene();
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
  const oldZ = crane.group.position.z;
  crane.group.position.z -= 5;
  scene.updateMatrixWorld();
  assert.equal(crane.anchor.matrixWorld.elements[14],oldZ-5);
  assert.equal(crane.fork.matrixWorld.elements[14],oldZ-5);
});

test('per-asset dimming isolates materials and restores without touching shared surfaces', async () => {
  const glb = await readFile(new URL('../internal/web/static/machines.glb',import.meta.url));
  const {scene:models} = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
  const scene = new Scene();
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
