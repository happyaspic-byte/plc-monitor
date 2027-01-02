import test from 'node:test';
import assert from 'node:assert/strict';
import {newFault} from '../internal/web/static/fault-focus.js';

const at = ms => new Date(1700000000000 + ms).toISOString();
const normal = {id:'STC-01',status:'normal'};
const fault = {...normal,status:'fault',since:at(1500)};
const event = {at:fault.since,id:fault.id,from:'normal',to:'fault'};
const before = {mode:'file',at:at(0),devices:[normal],history:[]};
const after = {mode:'file',at:at(2000),devices:[fault],history:[event]};

test('only a newly confirmed alarm in a continuous stream may take the camera', () => {
  assert.equal(newFault(before,after),fault.id);
  assert.equal(newFault({...before,devices:[{...normal,status:'unknown'}]},
    {...after,history:[{...event,from:'unknown'}]}),fault.id);
  for (const prev of [undefined, after, {...before,at:at(-4000)}, {...before,mode:'demo'},
    {...before,sourceError:'파일 오류'}, {...before,at:at(1500)}, {...before,devices:[fault]}]) {
    assert.equal(newFault(prev,after),null);
  }
  for (const next of [{...after,history:[]}, {...after,sourceError:'파일 오류'},
    {...after,at:at(1000)}, {...after,history:[{...event,at:at(500)}]}]) {
    assert.equal(newFault(before,next),null);
  }
  for (const status of ['stale','offline']) {
    const prev = {...before,devices:[{...normal,status,lastStatus:'fault'}]};
    assert.equal(newFault(prev,after),null);
    assert.equal(newFault(before,{...after,devices:[{...fault,status}]}),null);
  }
});

test('newest device transition wins, not the first machine in inventory', () => {
  const other = {id:'CNV-03',status:'warning'};
  const newest = {...event,from:'warning',id:other.id,at:at(1950)};
  const a = {...before,devices:[normal,other]};
  const b = {...after,devices:[fault,{...other,status:'fault',since:newest.at}],history:[newest,event]};
  assert.equal(newFault(a,b),other.id);
  assert.equal(newFault(a,{...b,history:[{...newest,to:'normal'},newest,event]}),fault.id);
});
