import {labels} from './format.js';

// One navigation row, no duplicate visualizations of the same totals.
const states = ['all','normal','fault','offline','warning','stale','unknown'];
const root = document.getElementById('summary');
const counters = new Map();
root.hidden = true;
for (const state of states) {
  const button = document.createElement('button');
  button.className = 'metric';
  button.dataset.filter = state;
  button.dataset.state = state;
  button.setAttribute('aria-controls','drawing inventory');
  button.innerHTML = `<span class="caption">${state === 'all' ? '전체 설비' : labels[state]}</span><b></b>`;
  root.append(button);
  counters.set(state,button.querySelector('b'));
}

export function summary(devices) {
  const counts = {all:devices.length};
  for (const {status} of devices) counts[status] = (counts[status] || 0) + 1;
  for (const [state,el] of counters) {
    const count = String(counts[state] || 0);
    if (el.textContent === count) continue;
    el.textContent = count;
    el.parentElement.classList.toggle('zero',count === '0');
  }
  return counts.unknown || 0;
}
