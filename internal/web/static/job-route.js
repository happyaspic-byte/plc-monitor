import {currentJob} from './twin-motion.js';
import {icon} from './icons.js';

// Only mark the measured step. A route describes order, not proof of passage.
export function routeDisplay(root) {
  const title = root.querySelector('.job-title');
  const progress = root.querySelector('.job-progress');
  const steps = root.querySelector('ol');
  const toggle = root.querySelector('#routeToggle');
  let path, active;
  return (devices, snapshot, paused) => {
    const job = !paused && currentJob(devices, snapshot);
    root.hidden = !job;
    if (!job) {
      toggle.setAttribute('aria-expanded','false');
      active = null;
      return null;
    }
    const key = job.route.join('>');
    if (path !== key) {
      path = key;
      active = null;
      steps.replaceChildren(...job.route.map((id, i) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.locate = id;
        btn.innerHTML = `<span class="stop-number">${i+1}</span><span></span><b></b>${icon('target')}`;
        btn.children[1].textContent = devices.get(id).zone;
        btn.querySelector('b').textContent = id;
        btn.setAttribute('aria-label',`${i+1}단계 ${id} 위치 보기`);
        li.append(btn);
        return li;
      }));
    }
    const text = `작업 ${job.id}`;
    if (title.textContent !== text) title.textContent = title.title = text;
    if (active !== job.index) {
      active = job.index;
      progress.textContent = `${job.owner} · ${active+1}/${job.route.length}단계`;
      steps.querySelector('[aria-current]')?.removeAttribute('aria-current');
      const current = steps.children[active];
      current.querySelector('button').setAttribute('aria-current','step');
      if (toggle.getAttribute('aria-expanded') === 'true' && !steps.contains(document.activeElement)) {
        current.scrollIntoView({block:'nearest'});
      }
    }
    return job;
  };
}
