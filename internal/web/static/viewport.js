// The viewport scrolls the actual SVG. Keyboard focus and native touch scrolling
// remain usable, even when a small screen cannot fit the plan at reading size.
export function viewport(drawing, zoomIn, zoomOut, reset, onTarget) {
  let zoom = 100;
  let target;
  let twin;
  let drag;
  let suppressClick = false;

  function resize(value) {
    zoom = value;
    drawing.dataset.zoom = zoom;
    reset.textContent = `${zoom}%`;
    zoomIn.disabled = zoom === 200;
    zoomOut.disabled = zoom === 75;
  }

  function step(delta) {
    if (twin) return twin.step(Math.sign(delta));
    const map = drawing.querySelector('.map');
    const x = drawing.clientWidth / 2;
    const y = drawing.clientHeight / 2;
    const u = (drawing.scrollLeft + x - map.offsetLeft) / map.clientWidth;
    const v = (drawing.scrollTop + y - map.offsetTop) / map.clientHeight;
    resize(zoom + delta);
    drawing.scrollTo(map.offsetLeft + u * map.clientWidth - x, map.offsetTop + v * map.clientHeight - y);
  }

  function home() {
    target = null;
    drawing.querySelector('.is-target')?.classList.remove('is-target');
    if (twin) twin.home();
    else resize(100);
    drawing.scrollTo(0, 0);
    onTarget(null);
  }

  function show(id) {
    if (twin) {
      target = id;
      onTarget(id);
      drawing.scrollIntoView({block:'nearest'});
      twin.focus(id);
      return;
    }
    const pin = drawing.querySelector(`.pin[data-id="${CSS.escape(id)}"]`);
    if (!pin) return;
    target = id;
    drawing.querySelector('.is-target')?.classList.remove('is-target');
    pin.classList.add('is-target');
    resize(drawing.clientWidth < 600 && drawing.querySelector('.iso') ? 200 : 150);
    onTarget(id);
    drawing.scrollIntoView({block:'nearest'});
    // Frame the machine and its tag, or just the logical node in topology.
    const tag = pin.querySelector('.pin-body').getBoundingClientRect();
    const part = drawing.querySelector(`[data-machine="${CSS.escape(id)}"]`)?.getBoundingClientRect() || tag;
    const view = drawing.getBoundingClientRect();
    drawing.scrollBy((tag.left + tag.right + part.left + part.right) / 4 - view.left - drawing.clientWidth / 2,
      (tag.top + tag.bottom + part.top + part.bottom) / 4 - view.top - drawing.clientHeight / 2);
    pin.focus({preventScroll:true});
  }

  zoomIn.onclick = () => step(25);
  zoomOut.onclick = () => step(-25);
  reset.onclick = home;

  drawing.addEventListener('pointerdown', e => {
    suppressClick = false;
    if (twin || !e.isPrimary || e.button !== 0 || e.pointerType === 'touch') return;
    if (drawing.scrollWidth <= drawing.clientWidth && drawing.scrollHeight <= drawing.clientHeight) return;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, left:drawing.scrollLeft, top:drawing.scrollTop};
  });
  drawing.addEventListener('pointermove', e => {
    if (e.pointerId !== drag?.id || !(e.buttons & 1)) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!suppressClick) {
      if (Math.abs(dx) + Math.abs(dy) < 6) return;
      drawing.setPointerCapture(e.pointerId);
      drawing.classList.add('panning');
      suppressClick = true;
    }
    drawing.scrollTo(drag.left - dx, drag.top - dy);
  });
  function end(e) {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    drawing.classList.remove('panning');
    if (suppressClick) onTarget(target);
  }
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  drawing.addEventListener('click', e => {
    if (suppressClick && e.detail) e.stopPropagation();
  }, true);
  drawing.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const delta = {'+':25,'=':25,'-':-25}[e.key];
    if (e.key === '0') home();
    else if (delta && zoom + delta >= 75 && zoom + delta <= 200) step(delta);
    else return;
    e.preventDefault();
  });
  function setTwin(viewer) {
    twin = viewer;
    if (twin) {
      drawing.dataset.zoom = '100';
      reset.textContent = '초기화';
      zoomIn.disabled = zoomOut.disabled = false;
    }
    home();
  }
  return {home, show, setTwin, get target() { return target; }};
}
