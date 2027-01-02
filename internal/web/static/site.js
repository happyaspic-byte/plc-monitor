import {pin} from './drawing.js';

// Match the SVG coordinate system. Keep a separate staging area below the
// drawing so unmapped devices remain reachable, never at invented positions.
const width = 900, height = 420, floorHeight = 322;
const clamp = (n, min, max) => Math.max(min,Math.min(max,n));
const $ = id => document.getElementById(id);

function paint(canvas, bitmap) {
  canvas.width = width * 2;
  canvas.height = (canvas.id === 'planPreview' ? floorHeight : height) * 2;
  const ctx = canvas.getContext('2d');
  // Transparent regions use the same neutral sheet in both themes.
  ctx.fillStyle = '#f4f6f8';
  ctx.scale(2,2);
  const scale = Math.min(width / bitmap.width, floorHeight / bitmap.height);
  const w = bitmap.width * scale, h = bitmap.height * scale;
  ctx.fillRect((width-w)/2,(floorHeight-h)/2,w,h);
  ctx.drawImage(bitmap,(width-w)/2,(floorHeight-h)/2,w,h);
  return ctx;
}

export function siteEditor(devices, changed) {
  const dialog = $('siteEditor'), preview = $('planPreview'), file = $('planFile');
  const select = $('planID'), message = $('planMessage');
  let applied, bitmap, points, pending = false;
  let x = width/2, y = floorHeight/2;

  function refresh() {
    $('applySite').disabled = pending || !points.size;
    $('unplace').disabled = !points.has(select.value);
    $('planArea').hidden = !bitmap;
    for (const option of select.options) {
      option.textContent = `${option.value}${points.has(option.value) ? ' · 배치됨' : ''}`;
    }
    message.textContent = bitmap ? `${points.size} / ${select.length}대 배치 · 나머지는 미배치 영역에 표시됩니다.` : 'PNG, JPEG, WebP 이미지 · 최대 8 MB';
    if (!bitmap) return;
    const ctx = paint(preview,bitmap);
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    for (const [id, point] of points) {
      ctx.fillStyle = id === select.value ? '#165fbe' : '#172b41';
      ctx.fillRect(point.x-42,point.y-11,84,22);
      ctx.fillStyle = '#fff';
      ctx.fillText(id,point.x,point.y+5);
    }
    ctx.strokeStyle = '#f77a22';
    ctx.lineWidth = 2;
    ctx.strokeRect(x-44,y-13,88,26);
    ctx.fillStyle = '#f77a22';
    ctx.fillRect(x-7,y-1,14,2);
    ctx.fillRect(x-1,y-7,2,14);
  }

  function place() {
    for (const [id, point] of points) {
      if (id !== select.value && Math.abs(x-point.x) < 90 && Math.abs(y-point.y) < 40) {
        message.textContent = `${id} 라벨과 겹칩니다. 다른 위치를 선택하세요.`;
        return;
      }
    }
    points.set(select.value,{x,y});
    const next = [...devices().keys()].find(id => !points.has(id));
    if (next) select.value = next;
    refresh();
  }
  preview.onclick = event => {
    const rect = preview.getBoundingClientRect();
    x = clamp((event.clientX-rect.left)*width/rect.width,46,width-46);
    y = clamp((event.clientY-rect.top)*floorHeight/rect.height,20,floorHeight-20);
    place();
  };
  preview.onkeydown = event => {
    const step = event.shiftKey ? 1 : 10;
    switch (event.key) {
      case 'ArrowLeft': x = Math.max(46,x-step); break;
      case 'ArrowRight': x = Math.min(width-46,x+step); break;
      case 'ArrowUp': y = Math.max(20,y-step); break;
      case 'ArrowDown': y = Math.min(floorHeight-20,y+step); break;
      case 'Enter': event.preventDefault(); place(); return;
      default: return;
    }
    event.preventDefault();
    refresh();
  };
  select.onchange = () => {
    const point = points.get(select.value);
    if (point) ({x,y} = point);
    refresh();
  };
  $('unplace').onclick = () => { points.delete(select.value); refresh(); };
  file.onchange = async () => {
    const image = file.files[0];
    if (!image) return;
    if (!['image/png','image/jpeg','image/webp'].includes(image.type) || image.size > 8*1024*1024) {
      message.textContent = '8 MB 이하 PNG, JPEG 또는 WebP를 선택하세요.';
      return;
    }
    pending = true;
    $('applySite').disabled = true;
    try {
      const decoded = await createImageBitmap(image);
      if (file.files[0] !== image || !dialog.open) { decoded.close(); return; }
      if (decoded.width * decoded.height > 24000000) {
        decoded.close();
        message.textContent = '도면 해상도를 2,400만 화소 이하로 줄이세요.';
        return;
      }
      if (bitmap !== applied?.bitmap) bitmap?.close();
      bitmap = decoded;
      points.clear();
      select.selectedIndex = 0;
      x = width/2; y = floorHeight/2;
    } catch {
      if (file.files[0] === image) message.textContent = '도면 이미지를 읽을 수 없습니다.';
      return;
    } finally {
      if (file.files[0] === image) {
        pending = false;
        $('applySite').disabled = !points.size;
      }
    }
    refresh();
  };
  $('siteSetup').onclick = () => {
    if (!select.length) for (const id of devices().keys()) select.add(new Option(id,id));
    file.value = '';
    pending = false;
    bitmap = applied?.bitmap;
    points = new Map(applied?.points);
    $('clearSite').disabled = !applied;
    refresh();
    dialog.showModal();
  };
  dialog.addEventListener('close',() => {
    file.value = '';
    if (bitmap !== applied?.bitmap) bitmap?.close();
    preview.width = 0;
    $('optionsToggle').focus({preventScroll:true});
  });
  $('applySite').onclick = () => {
    if (applied?.bitmap !== bitmap) applied?.bitmap.close();
    applied = {bitmap, points};
    dialog.close();
    changed();
  };
  $('clearSite').onclick = () => {
    if (bitmap !== applied.bitmap) bitmap?.close();
    applied.bitmap.close();
    applied = bitmap = null;
    dialog.close();
    changed();
  };

  function draw(drawing) {
    const layer = document.createElement('div');
    layer.className = 'map site-layer';
    const unplaced = [];
    let tags = '';
    for (const id of devices().keys()) {
      const point = applied.points.get(id);
      if (point) tags += pin(id,point.x,point.y);
      else unplaced.push(id);
    }
    if (unplaced.length) {
      tags += `<text x="16" y="342" class="site-note">미배치 ${unplaced.length}대</text>`;
      unplaced.forEach((id,i) => { tags += pin(id,64+(i%7)*128,362+Math.floor(i/7)*40); });
    }
    layer.innerHTML = `<canvas aria-hidden="true"></canvas><svg viewBox="0 0 ${width} ${height}" role="group" aria-label="사용자 지정 설비 위치">${tags}</svg>`;
    paint(layer.querySelector('canvas'),applied.bitmap);
    drawing.replaceChildren(layer);
  }
  return {draw, get active() { return !!applied; }, placed: id => applied?.points.has(id)};
}
