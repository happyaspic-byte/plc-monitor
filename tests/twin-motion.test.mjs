import test from 'node:test';
import assert from 'node:assert/strict';
import {currentJob, motionTracks} from '../internal/web/static/twin-motion.js';
import {MACHINE_SPECS} from '../internal/web/static/machine-layout.js';

const stamp = ms => new Date(1700000000000 + ms).toISOString();
const sample = (id, ms, signals, status='normal') => ({id,lastSuccess:stamp(ms),status,signals});
const frame = (ms,extra) => ({mode:'file',at:stamp(ms),staleSeconds:60,...extra});
const point = () => ({position:{x:0,y:0,z:0}});
function rig(id) {
  const spec = MACHINE_SPECS.find(s=>s.id===id);
  const item = {group:point(), load:point()};
  if (spec.fork) Object.assign(item,{fork:point(), extension:point()});
  if (spec.belt) item.belt = point();
  const motion = motionTracks(new Map([[id,item]]));
  const update = (ms, signals, options={}) => {
    const d = sample(id,options.sample ?? ms,signals,options.state);
    motion.update(new Map([[id,d]]),frame(ms,options.frame),ms,options.animate ?? true);
  };
  return {item, motion, update};
}

test('crane interpolates only reported movement, and missing values never drive a sweep', () => {
  const {item, motion, update} = rig('STC-01');
  update(0,{'위치':'01 베이 · 1단','포크 인출':'0 %'});
  assert.equal(item.group.position.z,9);
  update(2000,{'위치':'01 베이 · 1단','포크 인출':'100 %','적재':'있음'});
  assert.equal(motion.tick(2300),true);
  assert.equal(item.extension.position.z,5.5);
  assert.ok(item.load.visible);
  motion.tick(2600);
  assert.equal(item.extension.position.z,11);
  update(4000,{'위치':'30 베이 · 5단'});
  assert.equal(item.extension.position.z,0);
  motion.tick(4300);
  assert.equal(item.group.position.z,-79.5);
  assert.equal(item.fork.position.y,43);
  motion.settle();
  assert.equal(item.group.position.z,-168);
  assert.equal(item.fork.position.y,72);
  assert.equal(motion.tick(4600),false);
  update(6000,{'위치':'01 베이 · 6단','포크 인출':'110 %','적재':'있음'});
  assert.equal(item.position,null);
  assert.equal(item.load.visible,false);
  assert.equal(motion.tick(6200),false);
});

test('RGV accelerates, decelerates, lands exactly on each rail and holds on a dwell', () => {
  for (const id of ['RGV-01','RGV-02']) {
    const {item,motion,update} = rig(id);
    const center = MACHINE_SPECS.find(s=>s.id===id).x;
    update(0,{'레일 위치':'0 m'});
    update(2000,{'레일 위치':'84 m'},{state:'warning'});
    const points = [0,150,300,450,600].map(t=>{motion.tick(2000+t);return item.group.position.x});
    assert.equal(points[0],center-65);
    assert.equal(points[4],center+65);
    assert.ok(points[1]-points[0]<points[2]-points[1]);
    assert.ok(points[4]-points[3]<points[3]-points[2]);
    update(4000,{'레일 위치':'84 m'});
    assert.equal(motion.tick(4300),false);
  }
});

const belt = pos => ({'이송 속도':'0.8 m/s','적재':'있음','화물 위치':`${pos} %`,'작업 ID':'A'});
test('cargo needs explicit presence and position; speed alone never advances it', () => {
  const {item, motion, update} = rig('CNV-01');
  update(0,{'이송 속도':'1 m/s'});
  assert.equal(item.load.visible,false);
  update(2000,belt(0));
  assert.equal(item.load.position.x,-38.5);
  update(4000,belt(100));
  motion.tick(4300);
  assert.equal(item.load.position.x,0);
  motion.tick(4600);
  assert.equal(item.load.position.x,38.5);
  update(6000,{...belt(0),'작업 ID':'B'});
  assert.equal(motion.tick(6300),false);
  assert.equal(item.load.position.x,-38.5);
  update(8000,{...belt(100),'작업 ID':'B','이송 속도':'0.0 m/s'});
  assert.equal(motion.tick(8200),false);
  update(10000,belt(101));
  assert.equal(item.load.visible,false);
  for (const pos of [5,45]) {
    update(12000+pos*50,{...belt(pos),'작업 ID':''});
    assert.equal(motion.tick(12000+pos*50+100),false,'never join unidentified loads');
  }
});

test('gaps, invalid samples, downtime, source changes and reduced motion cancel travel', () => {
  for (const stop of [{state:'offline'},{state:'stale'},{state:'unknown'},{state:'fault'},
    {frame:{sourceError:'오류'}},{frame:{mode:'idle'}},{frame:{mode:'demo'}},{sample:0},
    {sample:5000},{animate:false},{sample:2010,frame:{staleSeconds:2,at:stamp(4010)}}]) {
    const {item, motion, update} = rig('CNV-03');
    update(0,belt(0)); update(2000,belt(50));
    assert.equal(motion.tick(2100),true);
    update(2300,belt(75),stop);
    assert.equal(motion.tick(2440),false,JSON.stringify(stop));
    assert.equal(item.belt.visible,false);
  }
  const {motion,update} = rig('RGV-02');
  update(0,{'레일 위치':'1 m'}); update(8000,{'레일 위치':'80 m'});
  assert.equal(motion.tick(8150),false);
  update(10000,{'레일 위치':'25 m'});
  assert.equal(motion.tick(10100),true);
  motion.settle();
  update(12000,{'레일 위치':'30 m'});
  assert.equal(motion.tick(12100),false,'reconnect establishes a new baseline');
});

test('route cursor respects repeated stations and rejects stale or ambiguous ownership', () => {
  const job = {...belt(25),'작업 순번':'3','작업 경로':'CNV-01>RGV-01>CNV-01'};
  const a = sample('CNV-01',0,job), b = sample('RGV-01',0,{});
  const select = (x,y=b) => currentJob(new Map([[a.id,x],[b.id,y]]),frame(1000));
  assert.equal(select(a).index,2);
  assert.equal(select({...a,status:'offline'}),undefined);
  assert.equal(select({...a,lastSuccess:stamp(-60000)}),undefined);
  const conflict = {...b,signals:{...job,'작업 순번':'2','레일 위치':'14 m'}};
  assert.equal(select(a,conflict),undefined);
  const {item,motion} = rig(a.id);
  motion.update(new Map([[a.id,a],[b.id,conflict]]),frame(1000),0,false);
  assert.equal(item.load.visible,false,'no duplicate pallet on a disputed handoff');
  for (const change of [{'작업 순번':'2'},{'작업 경로':'CNV-01>X>CNV-01'},{'적재':'없음'}]) {
    assert.equal(select({...a,signals:{...job,...change}}),undefined);
  }
});
