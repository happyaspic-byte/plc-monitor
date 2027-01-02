// The illustrative floor uses the same plan coordinates as the rack and
// machine builders. Paint the atlas only on mount or theme change.
import * as THREE from './three.min.js';

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Approximate the ambient light blocked by nearby equipment footprints. A
// single floor-space texel per model unit is enough for these soft contacts.
// Unlike a color decal, an AO map only attenuates indirect illumination.
export function floorContacts(width, depth, assets, rear, west) {
  const pixels = new Uint8Array(width * depth);
  const texture = new THREE.DataTexture(pixels, width, depth, THREE.RedFormat);
  texture.name = 'equipment-occlusion';
  texture.magFilter = texture.minFilter = THREE.LinearFilter;

  // Plan coordinates start at the rear left; texture row 0 faces the front.
  function block(x, z, w, d, reach, strength) {
    const left = Math.max(0, Math.floor(x - reach));
    const right = Math.min(width, Math.ceil(x + w + reach));
    const near = Math.min(depth, Math.ceil(z + d + reach));
    for (let j = Math.max(0, Math.floor(z - reach)); j < near; ++j) {
      const dz = Math.max(0, z - j - .5, j + .5 - z - d);
      const row = (depth - 1 - j) * width;
      for (let i = left; i < right; ++i) {
        const dx = Math.max(0, x - i - .5, i + .5 - x - w);
        const falloff = Math.max(0, 1 - Math.sqrt(dx*dx + dz*dz) / reach);
        pixels[row + i] *= 1 - strength * falloff * falloff;
      }
    }
  }

  // Cache the fixed floor mask. Animated travel only changes six footprints.
  function fixedMask() {
    pixels.fill(255);
    for (let i = 0; i < 5; ++i) block(12 + i*76, 12, 24, 202, 26, .72);
    for (const z of [58, 123]) block(371, z - 14, 38, 28, 16, .79);
    block(375, 174, 40, 40, 9, .76);
    for (const x of [11, 188]) block(x, 242, 166, 18, 7, .34);
    block(11, 322, 396, 27, 15, .59);
    for (const x of [149, 274]) block(x - 5, 280, 10, 22, 12, .74);
  }
  fixedMask();
  const fixed = pixels.slice();
  function update() {
    pixels.set(fixed);
    if (rear?.visible) block(0, 0, width, 4, 29, .59);
    if (west?.visible) block(0, 8, 4, 267, 27, .52);
    for (const [id, item] of assets) {
      const {x, z} = item.group.position;
      if (item.fork) block(x + width/2 - 13, z + depth/2 - 13, 26, 26, 16, .78);
      if (id.startsWith('RGV-')) block(x + width/2 - 17, z + depth/2 - 12, 34, 24, 10, .78);
    }
    texture.needsUpdate = true;
  }
  return {texture, update};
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
  const lane = dark ? '#215457' : '#286565';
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

export function paintFloor(canvas, dark, width, depth, grain) {
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / depth, 0, 0);
  concrete(ctx, dark, width, depth);
  if (grain) {
    // Same UV scale as the normal/roughness tiles. Do not weather the safety paint.
    ctx.globalCompositeOperation = 'multiply';
    for (let z = 0; z < 4; z++) {
      for (let x = 0; x < 4; x++) ctx.drawImage(grain, x*width/4, z*depth/4, width/4, depth/4);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  markings(ctx, dark);
  ctx.restore();
}
