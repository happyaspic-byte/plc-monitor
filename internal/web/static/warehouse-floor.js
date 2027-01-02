// The illustrative floor uses the same plan coordinates as the rack and
// machine builders. Paint the atlas only on mount or theme change.
import * as THREE from './three.min.js';

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// The aggregate only modulates surface normals and roughness. It must not
// emboss paint, cast false shadows, or require external texture downloads.
export function concreteFinish() {
  const size = 256;
  const pixels = new Uint8Array(size * size * 4);
  const random = seededRandom(0x715a);
  for (let i = 0; i < pixels.length; i += 4) {
    const grain = random();
    pixels[i] = grain * 255;
    pixels[i + 1] = 164 + grain * 86;
    pixels[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.name = 'epoxy-aggregate';
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(5, 5);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function line(ctx, color, width, x1, y1, x2, y2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function concrete(ctx, dark, width, depth) {
  const random = seededRandom(0x51a7c0de);
  ctx.fillStyle = dark ? '#354352' : '#868f90';
  ctx.fillRect(0, 0, width, depth);
  // Large poured bays, not a grid of identical white tiles.
  const pitch = 70;
  for (let y = 0; y < depth; y += pitch) {
    for (let x = 0; x < width; x += pitch) {
      ctx.fillStyle = `rgba(15,27,36,${random() * .075})`;
      ctx.fillRect(x, y, pitch, pitch);
    }
    line(ctx, '#14222f70', .48, 0, y, width, y);
    line(ctx, '#f0fbff38', .22, 0, y + .36, width, y + .36);
  }
  for (let x = pitch; x < width; x += pitch) {
    line(ctx, '#14222f70', .48, x, 0, x, depth);
    line(ctx, '#f0fbff38', .22, x + .36, 0, x + .36, depth);
  }
  for (let i = 0; i < 460; i++) {
    const radius = 1 + random() * 10;
    ctx.fillStyle = random() < .5 ? '#f6ffff06' : '#09162109';
    ctx.beginPath();
    ctx.ellipse(random() * width, random() * depth, radius, radius * .45, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
}

function hatch(ctx, paint, x, y, w, h) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = paint;
  ctx.fillRect(x, y, w, h);
  for (let i = x - h; i < x + w; i += 4.8) line(ctx, '#26323a', 1.7, i, y + h, i + h, y);
  ctx.restore();
}

// Separate routes in front of the conveyor and alongside the cabinets.
// Turn east before the shuttle rails, beyond the last staged pallet.
function walkway(ctx, dark, safety, paint) {
  const lane = dark ? '#215457' : '#397979';
  ctx.fillStyle = lane;
  ctx.fillRect(0, 365, 420, 18);
  for (const y of [365, 383]) line(ctx, safety, 1.65, 0, y, 420, y);
  ctx.beginPath();
  ctx.moveTo(355.5, 12);
  ctx.lineTo(355.5, 211);
  ctx.quadraticCurveTo(355.5, 228, 372.5, 228);
  ctx.lineTo(420, 228);
  ctx.strokeStyle = safety;
  ctx.lineWidth = 16;
  ctx.stroke();
  ctx.strokeStyle = lane;
  ctx.lineWidth = 13.4;
  ctx.stroke();
  for (const x of [12, 390]) {
    ctx.fillStyle = paint;
    for (let i = 0; i < 5; i++) ctx.fillRect(x + i * 3.8, 367, 2.25, 14);
  }
  // Painted walking figure, sized for the plan and the oblique view.
  function pedestrian(x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = paint;
    ctx.beginPath();
    ctx.arc(1.5, -5.4, 1.38, 0, 2 * Math.PI);
    ctx.fill();
    ctx.lineCap = 'round';
    line(ctx, paint, 2.35, 1, -2.8, -.6, 1.1);
    line(ctx, paint, 1.4, 1, -3, -2.6, -1.8);
    line(ctx, paint, 1.4, -2.6, -1.8, -3.4, .2);
    line(ctx, paint, 1.4, 1, -2.8, 3.3, -.1);
    line(ctx, paint, 1.7, -.6, 1, -3.4, 5.4);
    line(ctx, paint, 1.7, -.6, 1, 2, 2.7);
    line(ctx, paint, 1.7, 2, 2.7, 2.8, 5.4);
    ctx.restore();
  }
  for (const x of [50, 211, 370]) pedestrian(x, 374, 0);
  for (const y of [90, 188]) pedestrian(355.5, y, Math.PI / 2);
}

function markings(ctx, dark) {
  const safety = dark ? '#d6a937' : '#ffcb39';
  const paint = dark ? '#c4d7df' : '#f8f8e9';
  const ink = dark ? '#eef5f6' : '#101921';
  // Machine work cells. No active-state colors or live inventory values.
  ctx.fillStyle = dark ? '#243343' : '#75838a';
  ctx.fillRect(9, 236, 349, 35);
  ctx.fillRect(8, 311, 402, 47);
  ctx.strokeStyle = safety;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(9, 236, 349, 35);
  ctx.strokeRect(8, 311, 402, 47);
  ctx.strokeRect(137, 274.5, 149, 32);
  for (const y of [40, 105]) {
    ctx.strokeRect(366, y, 48, 45);
    hatch(ctx, safety, 367, y + 36, 46, 8);
  }
  hatch(ctx, safety, 104, 312, 17, 4);
  hatch(ctx, safety, 104, 353, 17, 4);
  for (let i = 0; i < 5; i++) hatch(ctx, safety, 11 + i * 76, 219.5, 26, 5.5);
  ctx.fillStyle = ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = 'bold 15px sans-serif';
  for (let i = 0; i < 4; i++) ctx.fillText(`A${i + 1}`, 62 + i * 76, 226);
  // Large stencil pairs in the uncovered inbound/outbound staging bays.
  ctx.font = 'bold 26px sans-serif';
  for (const [x, code] of [[69, '01'], [316, '02']]) {
    ctx.fillText(code, x, 292);
    for (const sign of [-1, 1]) line(ctx, paint, 1.6, x + 20 * sign, 284, x + 20 * sign, 299);
  }
  ctx.strokeStyle = paint;
  ctx.lineWidth = 1;
  ctx.strokeRect(372, 170, 45, 47);
  walkway(ctx, dark, safety, paint);
}

function shading(ctx, dark) {
  // Broad pools below overhead strips, then short ambient contact at fixed
  // supports. Moving cranes and shuttles use the live directional shadow map.
  ctx.save();
  for (const x of [61, 137, 213, 289, 387]) {
    const strip = ctx.createLinearGradient(x - 38, 0, x + 38, 0);
    strip.addColorStop(0, '#e4f4ff00');
    strip.addColorStop(.5, dark ? '#badcff16' : '#e4f4ff24');
    strip.addColorStop(1, '#e4f4ff00');
    ctx.fillStyle = strip;
    ctx.fillRect(x - 38, 0, 76, 388);
  }
  ctx.fillStyle = dark ? '#05091052' : '#0e192850';
  ctx.shadowColor = '#0e1928cf';
  ctx.shadowBlur = ctx.canvas.width / 92;
  for (let i = 0; i < 5; i++) ctx.fillRect(12 + i * 76, 12, 24, 202);
  for (const y of [58, 123]) ctx.fillRect(371, y - 14, 38, 28);
  ctx.fillRect(375, 174, 40, 40);
  for (const x of [11, 188]) ctx.fillRect(x, 242, 166, 18);
  ctx.fillRect(11, 322, 396, 27);
  for (const x of [149, 274]) ctx.fillRect(x - 5, 280, 10, 22);
  ctx.shadowBlur = ctx.canvas.width / 155;
  for (const x of [19,62,105,124,164,204,225,265,305,325,362.5,400]) {
    for (const y of [323,348]) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  }
  ctx.restore();
}

export function paintFloor(canvas, dark, width, depth) {
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / depth, 0, 0);
  concrete(ctx, dark, width, depth);
  markings(ctx, dark);
  shading(ctx, dark);
  ctx.restore();
}
