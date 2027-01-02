// Decorative pallet loads for the warehouse. Deterministic static geometry:
// slatted pallets, kraft/neutral cartons, stackable totes, opaque matte shrink
// wrap, straps, labels and tape. No new materials, textures, motion or random.

const RUNNER_H = 1.8;
const DECK_H = 0.45;
const RIM_H = 0.32;
const WRAP_T = 0.12;
const STRAP_T = 0.12;
const TAPE_T = 0.06;
const LABEL_T = 0.09;

function addSlattedPallet(B, mats, px, y, pz, w, d) {
  const runnerW = Math.min(2.2, w * 0.16);
  const runnerInset = Math.min(0.6, w * 0.05);
  const runnerOffset = w / 2 - runnerW / 2 - runnerInset;
  for (const rx of [-runnerOffset, 0, runnerOffset]) {
    B.box(mats.wood, runnerW, RUNNER_H, d, px + rx, y + RUNNER_H / 2, pz);
  }
  const slats = 5;
  const gap = Math.min(0.55, d * 0.04);
  const slatD = (d - gap * (slats - 1)) / slats;
  for (let i = 0; i < slats; i++) {
    const bz = pz - d / 2 + slatD / 2 + i * (slatD + gap);
    B.box(mats.wood, w, DECK_H, slatD, px, y + RUNNER_H + DECK_H / 2, bz);
  }
  return y + RUNNER_H + DECK_H;
}

function cartonPalette(mats) {
  return [mats.carton, mats.kraft, mats.kraftLight];
}

function labelFor(mats, surface) {
  return surface === mats.carton ? mats.kraftLight : mats.carton;
}

function addFrontLabel(B, material, width, height, x, y, zFace) {
  B.box(material, width, height, LABEL_T, x, y, zFace + LABEL_T / 2);
}

function addTape(B, mats, x, yTop, z, width, depth, surface) {
  const material = surface === mats.kraft ? mats.kraftLight : mats.kraft;
  B.box(material, width, TAPE_T, depth, x, yTop + TAPE_T / 2, z);
}

function addStrapZ(B, mats, x, y0, y1, z0, z1, width) {
  const material = mats.rubber;
  const height = y1 - y0;
  const cy = (y0 + y1) / 2;
  B.box(material, width, height, STRAP_T, x, cy, z1 + STRAP_T / 2);
  B.box(material, width, height, STRAP_T, x, cy, z0 - STRAP_T / 2);
  B.box(material, width, STRAP_T, (z1 - z0) + 2 * STRAP_T, x, y1 + STRAP_T / 2, (z0 + z1) / 2);
  return y1 + STRAP_T;
}

function addToteTier(B, mats, cx, y0, cz, w, d, bodyH) {
  B.box(mats.tote, w, bodyH, d, cx, y0 + bodyH / 2, cz);
  B.box(mats.steelLight, w * 1.02, RIM_H, d * 1.02, cx, y0 + bodyH + RIM_H / 2, cz);
  return y0 + bodyH + RIM_H;
}

// Variant 0: shrink-wrapped carton tray with a low, medium or tall top stack.
function addCartonTrayLoad(B, mats, px, baseY, pz, gw, gd, seed, profile) {
  const baseH = profile === 0 ? 3.3 : profile === 1 ? 3.8 : 3.4;
  // The matte wrap is opaque: batch just the outer volume, not hidden boxes.
  const baseD = gd * 0.92;
  const wrappedTop = baseY + baseH + WRAP_T;
  B.box(mats.carton, gw + 2 * WRAP_T, baseH + WRAP_T, baseD + 2 * WRAP_T,
    px, (baseY + wrappedTop) / 2, pz);
  const wrapLabelW = Math.min(2.4, gw * 0.26);
  const wrapLabelH = Math.min(1.35, baseH * 0.38);
  const wrapLabelX = px + ((seed % 3) - 1) * gw * 0.12;
  addFrontLabel(B, mats.kraftLight, wrapLabelW, wrapLabelH,
    wrapLabelX, baseY + baseH * 0.52, pz + baseD / 2 + WRAP_T);

  if (profile === 0) return;

  const palette = cartonPalette(mats);
  const tall = profile === 2;
  if (tall) B.box(palette[seed % 3], gw * 0.82, 2.7, gd * 0.86, px, wrappedTop + 1.35, pz);
  const topBase = wrappedTop + (tall ? 2.7 : 0);
  const topW = gw * (tall ? 0.64 : 0.78);
  const topD = gd * (tall ? 0.68 : 0.78);
  const topH = tall ? 2.8 : 3.2;
  const topCx = px + ((seed % 5) - 2) * 0.12;
  const topCz = pz + ((Math.floor(seed / 5) % 5) - 2) * 0.08;
  const topMat = palette[Math.floor(seed / 3) % 3];
  B.box(topMat, topW, topH, topD, topCx, topBase + topH / 2, topCz);
  const top = topBase + topH;
  const bandW = Math.min(0.55, topW * 0.12);
  const bandX = topCx - topW * 0.26;
  addStrapZ(B, mats, bandX, topBase, top, topCz - topD / 2, topCz + topD / 2, bandW);
  const labelW = Math.min(1.8, topW * 0.3);
  const labelH = Math.min(1.25, topH * 0.42);
  addFrontLabel(B, labelFor(mats, topMat), labelW, labelH,
    topCx + topW * 0.16, topBase + topH * 0.55, topCz + topD / 2);
}

// Variant 1: two stepped columns of blue totes with steel lids and labels.
function addToteLoad(B, mats, px, baseY, pz, gw, gd, seed, profile) {
  const gap = 0.45;
  const cw = (gw - gap) / 2;
  const cd = gd * 0.88;
  const centers = [px - (cw + gap) / 2, px + (cw + gap) / 2];
  const plans = [];
  if (profile === 0) {
    plans.push([3.05 + (seed % 2) * 0.2]);
    plans.push([3.35 + ((seed + 1) % 2) * 0.2]);
  } else if (profile === 1) {
    const tall = seed % 2;
    const twoTiers = [2.72 + (seed % 2) * 0.1, 2.78 + ((seed + 1) % 2) * 0.1];
    const oneTier = [3.68 + ((seed + 1) % 2) * 0.15];
    plans.push(tall === 0 ? twoTiers : oneTier);
    plans.push(tall === 1 ? twoTiers : oneTier);
  } else {
    plans.push([3.95 + (seed % 2) * 0.08, 4.0 + ((seed + 1) % 2) * 0.08]);
    plans.push([4.2 + (seed % 2) * 0.06, 4.24 + ((seed + 1) % 2) * 0.06]);
  }
  for (let c = 0; c < 2; c++) {
    let y = baseY;
    let lastBase = y;
    let lastBodyH = 0;
    for (const bodyH of plans[c]) {
      lastBase = y;
      lastBodyH = bodyH;
      y = addToteTier(B, mats, centers[c], y, pz, cw, cd, bodyH);
    }
    const labelW = Math.min(1.85, cw * 0.34);
    const labelH = Math.min(1.25, lastBodyH * 0.38);
    const shift = (((seed + c) % 3) - 1) * cw * 0.14;
    addFrontLabel(B, mats.carton, labelW, labelH,
      centers[c] + shift, lastBase + lastBodyH * 0.52, pz + cd / 2);
  }
}

// Variant 2: mixed carton grid with stepped tiers, tape, labels and a strap.
function addCartonGridLoad(B, mats, px, baseY, pz, gw, gd, seed, profile) {
  const gap = 0.42;
  const cellW = (gw - gap) / 2;
  const cellD = (gd - gap) / 2;
  const upW = cellW * 0.86;
  const upD = cellD * 0.86;
  const xs = [px - (cellW + gap) / 2, px + (cellW + gap) / 2];
  const zs = [pz - (cellD + gap) / 2, pz + (cellD + gap) / 2];
  const palette = cartonPalette(mats);

  let tallCols = [];
  let extraCols = [];
  if (profile === 0) {
    extraCols = seed % 2 ? [1, 2] : [0, 3];
  } else if (profile === 1) {
    const excluded = seed % 4;
    extraCols = [0, 1, 2, 3].filter(index => index !== excluded);
  } else {
    tallCols = seed % 2 ? [0, 3] : [1, 2];
    extraCols = tallCols;
  }
  const strapCol = profile === 0
    ? -1
    : profile === 1
      ? extraCols[seed % extraCols.length]
      : tallCols[(seed + 1) % tallCols.length];
  const tapeCols = extraCols.filter(index => index !== strapCol);
  const tops = [];

  for (let idx = 0; idx < 4; idx++) {
    const cx = xs[idx % 2];
    const cz = zs[Math.floor(idx / 2)];
    let h;
    if (profile === 0) h = 2.55 + ((seed + idx * 2) % 3) * 0.1;
    else if (profile === 1) h = 3.45 + ((seed + idx) % 3) * 0.05;
    else h = 3.05 + ((seed + idx) % 3) * 0.05;
    let material = palette[(seed + idx) % 3];
    B.box(material, cellW, h, cellD, cx, baseY + h / 2, cz);
    let topBase = baseY;
    let topY = baseY + h;
    let topW = cellW;
    let topD = cellD;
    let topH = h;
    let topMat = material;

    if (extraCols.includes(idx)) {
      const tiers = profile === 2 && tallCols.includes(idx) ? 2 : 1;
      for (let tier = 0; tier < tiers; tier++) {
        let tierH;
        if (profile === 0) {
          tierH = 1.95 + ((seed + idx * 2 + 1) % 3) * 0.1;
        } else if (profile === 1) {
          tierH = 3.05 + ((seed + idx * 2) % 3) * 0.05;
        } else {
          tierH = tier === 0
            ? 2.85 + ((seed + idx) % 2) * 0.1
            : 2.95 + ((seed + idx * 2) % 2) * 0.05;
        }
        const tierMat = palette[(seed + idx + tier + 1) % 3];
        B.box(tierMat, upW, tierH, upD, cx, topY + tierH / 2, cz);
        topBase = topY;
        topY += tierH;
        topW = upW;
        topD = upD;
        topH = tierH;
        topMat = tierMat;
      }
    }
    tops.push({cx, cz, topBase, topY, topW, topD, topH, topMat});
  }

  for (const idx of tapeCols) {
    const top = tops[idx];
    const width = Math.min(0.65, top.topW * 0.16);
    addTape(B, mats, top.cx, top.topY, top.cz, width, top.topD, top.topMat);
  }
  if (strapCol >= 0) {
    const top = tops[strapCol];
    const width = Math.min(0.55, top.topW * 0.14);
    addStrapZ(B, mats, top.cx - top.topW * 0.24,
      top.topBase, top.topY, top.cz - top.topD / 2, top.cz + top.topD / 2, width);
  }
  for (const idx of [2, 3]) {
    const top = tops[idx];
    const labelW = Math.min(1.75, top.topW * 0.3);
    const labelH = Math.min(1.2, top.topH * 0.42);
    addFrontLabel(B, labelFor(mats, top.topMat), labelW, labelH,
      top.cx + top.topW * 0.16, top.topBase + top.topH * 0.55, top.cz + top.topD / 2);
  }
}

// Variant 3: tote + carton columns capped by a flat carton with strap and labels.
function addMixedCapLoad(B, mats, px, baseY, pz, gw, gd, seed, profile) {
  const gap = 0.42;
  const colSpan = gw - gap;
  const leftW = colSpan * 0.54;
  const rightW = colSpan * 0.46;
  const colLeft = px - gw / 2;
  const leftCx = colLeft + leftW / 2;
  const rightLeft = colLeft + leftW + gap;
  const rightCx = rightLeft + rightW / 2;
  const cd = gd * 0.88;

  const baseColumns = [4.0, 6.2, 7.75];
  const capHeights = [1.55, 1.85, 1.45];
  const columnH = baseColumns[profile] + (seed % 3) * 0.04;
  const capH = capHeights[profile];
  const toteTiers = profile === 0 ? 1 : 2;
  const tierH = columnH / toteTiers;
  const toteBodyH = tierH - RIM_H;

  let y = baseY;
  let topToteBase = y;
  let topToteH = 0;
  for (let t = 0; t < toteTiers; t++) {
    topToteBase = y;
    topToteH = toteBodyH;
    y = addToteTier(B, mats, leftCx, y, pz, leftW, cd, toteBodyH);
  }

  const palette = cartonPalette(mats);
  const split = 0.47 + (seed % 3) * 0.025;
  const lowerH = columnH * split;
  const upperH = columnH - lowerH;
  const lowerMat = palette[seed % 3];
  const upperMat = palette[(seed + 2) % 3];
  B.box(lowerMat, rightW, lowerH, cd, rightCx, baseY + lowerH / 2, pz);
  B.box(upperMat, rightW, upperH, cd, rightCx, baseY + lowerH + upperH / 2, pz);

  const topY = baseY + columnH;
  const capMat = palette[(seed + 1) % 3];
  const capW = gw * 0.96;
  const capD = cd;
  B.box(capMat, capW, capH, capD, px, topY + capH / 2, pz);

  const bandW = Math.min(0.6, capW * 0.06);
  const bandSign = seed % 2 ? -1 : 1;
  const bandX = px + bandSign * capW * 0.24;
  addStrapZ(B, mats, bandX, topY, topY + capH, pz - capD / 2, pz + capD / 2, bandW);

  const capLabelW = Math.min(2.1, capW * 0.22);
  const capLabelH = Math.min(1.05, capH * 0.6);
  addFrontLabel(B, labelFor(mats, capMat), capLabelW, capLabelH,
    px - bandSign * capW * 0.14, topY + capH * 0.5, pz + capD / 2);

  const toteLabelW = Math.min(1.85, leftW * 0.3);
  const toteLabelH = Math.min(1.25, topToteH * 0.38);
  const toteShift = (((seed + 1) % 3) - 1) * leftW * 0.12;
  addFrontLabel(B, mats.carton, toteLabelW, toteLabelH,
    leftCx + toteShift, topToteBase + topToteH * 0.52, pz + cd / 2);
}

export function addPalletLoad(B, mats, {x = 0, y = 0, z = 0, w = 16.4, d = 15.2, variant = 0, seed = 0, offsetX = 0, offsetZ = 0}) {
  const px = x + offsetX;
  const pz = z + offsetZ;
  const baseY = addSlattedPallet(B, mats, px, y, pz, w, d);
  const margin = Math.min(1, Math.min(w, d) * 0.08);
  const gw = w - 2 * margin;
  const gd = d - 2 * margin;
  const profile = seed % 3;

  if (variant === 0) {
    addCartonTrayLoad(B, mats, px, baseY, pz, gw, gd, seed, profile);
  } else if (variant === 1) {
    addToteLoad(B, mats, px, baseY, pz, gw, gd, seed, profile);
  } else if (variant === 2) {
    addCartonGridLoad(B, mats, px, baseY, pz, gw, gd, seed, profile);
  } else {
    addMixedCapLoad(B, mats, px, baseY, pz, gw, gd, seed, profile);
  }
}
