import test from 'node:test';
import assert from 'node:assert/strict';
import {readPosition, beltMoving} from '../internal/web/static/drawing.js';

const fresh = {status:'normal', lastSuccess:'2026-06-08T12:00:00Z'};
const frame = {at:'2026-06-08T12:00:01Z',staleSeconds:60};

test('zero position differs from missing or out-of-range telemetry', () => {
  const rail = raw => readPosition('rgv',{...fresh,signals:{'레일 위치':raw}},frame);
  assert.equal(rail('0 m').ratio,0);
  assert.equal(rail('84 m').ratio,1);
  for (const invalid of [undefined,'85 m','-2 m','2 mm','12']) assert.equal(rail(invalid),null);
  const crane = raw => readPosition('crane',{...fresh,signals:{'위치':raw}},frame);
  assert.equal(crane('01 베이 · 1단').ratio,0);
  assert.equal(crane('30 베이 · 5단').height,58);
  assert.equal(crane('31 베이 · 5단'),null);
});

test('last successful positions stay historical and cannot start belt motion', () => {
  const device = {...fresh,signals:{'이송 속도':'1.2 m/s','위치':'08 베이 · 3단'}};
  assert.equal(beltMoving(device,frame),true);
  assert.equal(beltMoving({...device,status:'fault'},frame),false);
  for (const [d,f] of [[{...device,status:'offline'},frame],[{...device,status:'stale'},frame],
    [device,{...frame,sourceError:'입력 오류'}],[device,{...frame,staleSeconds:1}]]) {
    const pos = readPosition('crane',d,f);
    assert.equal(pos.state,'previous');
    assert.equal(pos.height,29);
    assert.equal(beltMoving(d,f),false);
  }
});
