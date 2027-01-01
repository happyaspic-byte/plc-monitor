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
