import {currentJob} from './twin-motion.js';
import {icon} from './icons.js';

// The feed supplies station order, not a geometric path across the floor.
// Never draw motion through an unobserved gap between two machines.
export function routeDisplay(root) {
  const title = root.querySelector('.job-title');
  const name = root.querySelector('.job-name');
  const steps = root.querySelector('ol');
  const progress = root.querySelector('.job-progress');
  const toggle = root.querySelector('#routeToggle');
  let path, active;
  function revealCurrent() {
    if (steps.contains(document.activeElement) || steps.scrollWidth <= steps.clientWidth) return;
    const step = steps.children[active];
    steps.scrollLeft = step.offsetLeft - (steps.clientWidth-step.offsetWidth)/2;
  }
  toggle.onclick = () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded',open);
    if (open) revealCurrent();
  };

  return (devices, snapshot, paused) => {
    const job = !paused && currentJob(devices, snapshot);
    root.hidden = !job;
    if (!job) {
      active = null;
      return null;
    }
    const key = job.route.join('>');
    if (key !== path) {
      path = key;
      active = null;
      steps.replaceChildren(...job.route.map((id, i) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.locate = id;
        btn.textContent = id;
        btn.setAttribute('aria-label',`${i+1}단계 ${id} 위치 보기`);
        if (i) li.innerHTML = icon('right');
        li.append(btn);
        return li;
      }));
    }
    const text = `작업 ${job.id}`;
    if (title.textContent !== text) name.textContent = name.title = title.textContent = title.title = text;
    if (active !== job.index) {
      active = job.index;
      const stage = `${active+1}/${job.route.length}`;
      progress.textContent = `${stage} · ${job.owner}`;
      const current = steps.children[active];
      steps.querySelector('[aria-current]')?.removeAttribute('aria-current');
      current.querySelector('button').setAttribute('aria-current','step');
      revealCurrent();
    }
    return job;
  };
}
