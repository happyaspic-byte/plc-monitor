import test from 'node:test';
import assert from 'node:assert/strict';
import {trendDetails, trendStrip} from '../internal/web/static/trends.js';

function metric(status, readings) {
  const points = readings.map(([second, value, breakBefore]) => ({
    at:new Date(1700000000000+second*1000).toISOString(), value, breakBefore,
  }));
  return {id:'STC-01', status, lastSuccess:points.at(-1).at,
    trends:[{name:'온도 <img>', unit:'°C', points}]};
}

test('collection gap never becomes a connecting segment or live reading', () => {
  const d=metric('offline', [[0,22],[1,25],[10,32,true],[12,31]]);
  const card = trendStrip({devices:[d]});
  assert.match(card,/수집 공백/);
  assert.doesNotMatch(card,/12초 구간/);
  for (const html of [trendStrip({devices:[d]}),trendDetails(d)]) {
    assert.equal(html.match(/class="trend-spark-line"/g).length,2);
    assert.match(html,/이전 값/);
    assert.doesNotMatch(html,/현재 값|<img>/);
    assert.match(html,/온도 &lt;img&gt;/);
  }
});

test('sub-minute window labels the actual series and only its reported state', () => {
  const d = metric('warning', [[1,71],[3,72],[5,73]]);
  const card = trendStrip({devices:[d]});
  assert.match(card,/4초 구간/);
  assert.match(card,/표본 3개/);
  assert.match(card,/>경고</);
  assert.doesNotMatch(trendStrip({devices:[{...d,status:'normal'}]}),/경고/);
  assert.doesNotMatch(trendStrip({devices:[metric('normal',[[1,2]])]}),/초 구간|초 미만/);
});

test('single and constant readings do not produce fake slopes', () => {
  const lone = trendDetails(metric('normal',[[1,4]]));
  assert.match(lone,/단일 표본/);
  assert.doesNotMatch(lone,/trend-spark-line/);
  const flat = trendDetails(metric('normal',[[1,4],[2,4],[5,4]]));
  assert.match(flat,/값 변동 없음/);
  assert.doesNotMatch(flat,/NaN|Infinity/);
  assert.equal(trendStrip({devices:[{status:'unknown'}]}),'');
});
